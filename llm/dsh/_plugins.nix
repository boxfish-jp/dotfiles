{
  inputs,
  lib,
}:
let
  pluginRoot = ./plugins;
  depsFile = ./deps.lock.json;
  depsHashes =
    if builtins.pathExists depsFile then builtins.fromJSON (builtins.readFile depsFile) else { };

  pluginNames = builtins.attrNames (
    lib.filterAttrs (
      name: type:
      type == "directory"
      && !(lib.hasPrefix "_" name)
      && !(lib.hasPrefix "." name)
      && builtins.pathExists (pluginRoot + "/${name}/package.json")
    ) (builtins.readDir pluginRoot)
  );

  # DSH プラグインは input として flake.nix に宣言する（ソースのみ取り込むものは flake = false）。
  # package.json に dsh フィールドを持つ input を拾い、ビルドはローカルプラグインと同じ経路に載せる。
  # 入力の更新は `nix flake update`、depsHash は deps.lock.json（`nix run .#dsh-plugins-deps-update`）。
  sourcePathOf =
    input:
    if lib.isAttrs input then
      (if input ? outPath then toString input.outPath else null)
    else
      toString input;

  isDshPlugin =
    input:
    let
      dir = sourcePathOf input;
    in
    dir != null
    && builtins.pathExists (dir + "/package.json")
    && (builtins.fromJSON (builtins.readFile (dir + "/package.json"))) ? dsh;

  remotePlugins = lib.filterAttrs (_: isDshPlugin) inputs;

  sourceFor =
    name:
    let
      dir = pluginRoot + "/${name}";
      ignored = lib.filter builtins.pathExists [
        (dir + "/node_modules")
        (dir + "/dist")
      ];
    in
    if ignored == [ ] then dir else lib.fileset.difference dir (lib.fileset.unions ignored);

  # npm は「dependencies と devDependencies の両方に書かれたパッケージ」を dev 扱いするため、
  # `--omit=dev` や `npm prune --omit=dev` で実行時依存が落ちる。dsh プラグインでは
  # それが import 失敗（entry が active にならない）として現れる。
  # 例: dsh-opencode-go は @deepseek-ai/dsh-brand を両方に記載しており、
  #     nix ビルドでこれが消えて `ERR_MODULE_NOT_FOUND` になっていた。
  # 依存を入れる前に package.json と lock を揃える（実体は共有スクリプト）。
  normalizeScript = builtins.readFile ./normalize-dual-dependencies.sh;

  # 正規化後の src。`npm ci` は src の lock と deps キャッシュの lock の一致を検査するので、
  # 依存キャッシュ（mkNodeApp が src から導出する）と同じ内容を渡す必要がある。
  normalizedSource =
    pkgs: name: src:
    pkgs.runCommand "dsh-plugin-${name}-src" { nativeBuildInputs = [ pkgs.jq ]; } ''
      ${normalizeScript}
      cp -a ${src}/. $out
      chmod -R u+w $out
      normalize_dual_dependencies $out
    '';

  # src は正規化のため導出値になるので、mkNodeApp は評価時にソースを読めない。
  # 元のソース（パス）からパッケージマネージャを判定して明示的に渡す。
  detectPackageManager =
    dir:
    if builtins.pathExists (dir + "/pnpm-lock.yaml") then
      "pnpm"
    else if builtins.pathExists (dir + "/yarn.lock") then
      (if builtins.pathExists (dir + "/.yarnrc.yml") then "yarn-berry" else "yarn")
    else
      "npm";

  # deps は全エントリの depsHash を deps.lock.json に集約して管理するため、
  # mkNodeApp の `deps` 引数方式は使わない。
  depsHashFor =
    name:
    depsHashes.${name} or (throw ''
      dsh plugin "${name}" has no depsHash in llm/dsh/deps.lock.json.
      Run `nix run .#dsh-plugins-deps-update` to compute it, then `git add llm/dsh/deps.lock.json`
      (git flakes do not evaluate untracked files).
    '');

  localEntry =
    pkgs: name:
    let
      dir = pluginRoot + "/${name}";
      manifest = builtins.fromJSON (builtins.readFile (dir + "/package.json"));
      scripts = manifest.scripts or { };
    in
    {
      pname = "dsh-plugin-${name}";
      version = manifest.version or "0.0.0";
      src = normalizedSource pkgs name (sourceFor name);
      packageManager = detectPackageManager dir;
      # ビルド済みの lib/ を同梱するプラグインはビルド工程を持たない。
      buildScript = if scripts ? build then "build" else null;
      depsHash = depsHashFor name;
      pruneDev = true;
      meta.description = manifest.description or "DSH plugin ${name}";
    };

  remoteEntry =
    pkgs: name: source:
    let
      dir = sourcePathOf source;
      manifest = builtins.fromJSON (builtins.readFile (dir + "/package.json"));
    in
    {
      pname = "dsh-plugin-${name}";
      version = manifest.version or "0.0.0";
      src = normalizedSource pkgs name source;
      packageManager = detectPackageManager dir;
      depsHash = depsHashFor name;
      # lib/ を同梱済みで、リポジトリに build script が無い。
      buildScript =
        if (manifest.scripts or { }) ? build then
          lib.warn "dsh plugin ${name}: build script is ignored (the input must ship a prebuilt lib/)" null
        else
          null;
      # ビルド工程が無いので、dev 依存はインストールしない。
      # 上流 lock（開発依存を含む）をそのまま使うため、packument も取得する v2 を使う。
      extraAttrs = {
        npmDepsFetcherVersion = 2;
        npmInstallFlags = [ "--omit=dev" ];
      };
      meta.description = manifest.description or "DSH plugin ${name}";
    };

  duplicateNames = lib.intersectLists pluginNames (builtins.attrNames remotePlugins);

  nodePackages =
    pkgs:
    if duplicateNames != [ ] then
      throw "dsh plugins: ${lib.concatStringsSep ", " duplicateNames} がローカルとリモートの両方にあります。名前を変えてください。"
    else
      lib.mapAttrs (name: source: remoteEntry pkgs name source) remotePlugins
      // lib.genAttrs pluginNames (localEntry pkgs);

  packagesFor =
    pkgs:
    lib.mapAttrs' (name: package: lib.nameValuePair "dsh-plugin-${name}" package) (
      inputs.nix-node-build.lib.mkNodeApps {
        inherit pkgs;
        packages = nodePackages pkgs;
      }
    );
in
{
  inherit packagesFor;

  # mkDsh へは従来どおりローカル (pluginNames) → リモート (flake input) の順で渡す。
  listFor =
    pkgs:
    let
      packages = packagesFor pkgs;
    in
    map (name: packages.${"dsh-plugin-${name}"}) (pluginNames ++ builtins.attrNames remotePlugins);

  depsUpdateScript =
    pkgs:
    inputs.nix-node-build.lib.mkNodeAppsDepsUpdateScript {
      inherit pkgs;
      packages = nodePackages pkgs;
      name = "dsh-plugins-deps-update";
      output = "llm/dsh/deps.lock.json";
    };
}
