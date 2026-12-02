{ lib }:
let
  pluginRoot = ./plugins;

  pluginNames = builtins.attrNames (
    lib.filterAttrs (
      name: type:
      type == "directory"
      && !(lib.hasPrefix "_" name)
      && !(lib.hasPrefix "." name)
      && builtins.pathExists (pluginRoot + "/${name}/package.json")
    ) (builtins.readDir pluginRoot)
  );

  sourceFor =
    name:
    let
      dir = pluginRoot + "/${name}";
      ignored = lib.filter builtins.pathExists [
        (dir + "/node_modules")
        (dir + "/dist")
      ];
    in
    if ignored == [ ] then
      dir
    else
      lib.fileset.toSource {
        root = dir;
        fileset = lib.fileset.difference dir (lib.fileset.unions ignored);
      };

  nodeModulesFor =
    pkgs:
    {
      pname,
      version,
      src,
      omitDev,
    }:
    (pkgs.importNpmLock.buildNodeModules {
      npmRoot = src;
      nodejs = pkgs.nodejs;
      derivationArgs = {
        inherit pname version;
        # omitDev では二重記載の依存が npm により dev 扱いで落ちる。現行プラグインに重なりは無いため正規化しない。
        npmInstallFlags = lib.optionals omitDev [ "--omit=dev" ];
      };
    }).overrideAttrs
      (_: {
        installPhase = ''
          runHook preInstall
          mkdir -p $out
          if [ -d node_modules ]; then mv node_modules $out/; fi
          runHook postInstall
        '';
      });

  # ローカルプラグインは package.json / cordis.patch.yml / dist を出力する前提。
  buildPluginTree =
    pkgs:
    {
      pname,
      version,
      src,
    }:
    let
      buildDeps = nodeModulesFor pkgs {
        pname = "${pname}-build-deps";
        inherit version src;
        omitDev = false;
      };
    in
    pkgs.stdenv.mkDerivation {
      inherit pname version src;
      nativeBuildInputs = [ pkgs.nodejs ];
      buildPhase = ''
        runHook preBuild
        ln -s ${buildDeps}/node_modules node_modules
        npm run build
        runHook postBuild
      '';
      installPhase = ''
        runHook preInstall
        mkdir -p $out
        cp -a package.json cordis.patch.yml dist $out/
        runHook postInstall
      '';
    };

  mkPlugin =
    pkgs:
    {
      pname,
      version,
      src,
      build,
      description ? "DSH plugin ${pname}",
    }:
    let
      tree = if build then buildPluginTree pkgs { inherit pname version src; } else src;
      nodeModules = nodeModulesFor pkgs {
        pname = "${pname}-node-modules";
        inherit version src;
        omitDev = true;
      };
    in
    pkgs.symlinkJoin {
      name = "dsh-plugin-${pname}-${version}";
      paths = [
        tree
        nodeModules
      ];
      # Node は realpath で解決するため、symlink のままだと source 側から依存を探して失敗する。
      postBuild = ''
        chmod -R u+w $out
        if [ -e ${tree}/node_modules ]; then
          echo "dsh plugin tree must not contain node_modules" >&2
          exit 1
        fi
        cp -a --remove-destination ${tree}/. $out/
      '';
      meta.description = description;
    };

  localPlugins = map (
    name:
    let
      manifest = builtins.fromJSON (builtins.readFile (pluginRoot + "/${name}/package.json"));
    in
    {
      pname = name;
      version = manifest.version or "0.0.0";
      src = sourceFor name;
      description = manifest.description or "DSH plugin ${name}";
      build = manifest.scripts ? build;
    }
  ) pluginNames;

  remotePluginsFor =
    pkgs:
    let
      # callPackage は override / overrideDerivation をトップレベルに混ぜてプラグイン一覧として走査できないため callPackages を使う。
      sources = pkgs.callPackages ./_sources/generated.nix { };
    in
    lib.mapAttrsToList (name: source: {
      pname = name;
      version = lib.removePrefix "v" source.version;
      inherit (source) src;
      description = "DSH plugin ${name}";
      build = false;
    }) sources;

  pluginSpecs = pkgs: localPlugins ++ remotePluginsFor pkgs;
in
{
  packagesFor =
    pkgs:
    lib.listToAttrs (
      map (spec: lib.nameValuePair "dsh-plugin-${spec.pname}" (mkPlugin pkgs spec)) (pluginSpecs pkgs)
    );

  listFor = pkgs: map (mkPlugin pkgs) (pluginSpecs pkgs);

  updateScript =
    pkgs:
    pkgs.writeShellApplication {
      name = "dsh-plugins-update";
      runtimeInputs = [
        pkgs.git
        pkgs.nix
        pkgs.nvfetcher
      ];
      text = ''
        base=""
        for candidate in "$PWD" "$(git rev-parse --show-toplevel 2>/dev/null || true)"; do
          if [ -n "$candidate" ] && [ -f "$candidate/llm/dsh/nvfetcher.toml" ]; then
            base="$candidate"
            break
          fi
        done
        if [ -z "$base" ]; then
          echo "dsh-plugins-update: llm/dsh/nvfetcher.toml が見つかりません。dotfiles の flake 内で実行してください。" >&2
          exit 1
        fi
        exec nvfetcher --config "$base/llm/dsh/nvfetcher.toml" -o "$base/llm/dsh/_sources" "$@"
      '';
    };
}
