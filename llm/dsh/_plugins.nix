{
  inputs,
  lib,
  dshPluginSources,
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

  remotePlugins = dshPluginSources;

  depsHashFor =
    name:
    depsHashes.${name} or (throw ''
      dsh plugin "${name}" has no depsHash in llm/dsh/deps.lock.json.
      Run `nix run .#dsh-plugins-deps-update` to compute it, then `git add llm/dsh/deps.lock.json`
      (git flakes do not evaluate untracked files).
    '');

  localEntry =
    name:
    let
      dir = pluginRoot + "/${name}";
      manifest = builtins.fromJSON (builtins.readFile (dir + "/package.json"));
      scripts = manifest.scripts or { };
    in
    {
      pname = "dsh-plugin-${name}";
      version = manifest.version or "0.0.0";
      src = dir;
      buildScript = if scripts ? build then "build" else null;
      depsHash = depsHashFor name;
      pruneDev = true;
      meta.description = manifest.description or "DSH plugin ${name}";
    };

  remoteEntry =
    name: source:
    let
      manifest = builtins.fromJSON (builtins.readFile (toString source + "/package.json"));
    in
    {
      pname = "dsh-plugin-${name}";
      version = manifest.version or "0.0.0";
      src = source;
      # ビルド済みの lib/ を同梱している前提で、build script は実行しない。
      buildScript = null;
      extraAttrs = {
        npmDepsFetcherVersion = 2;
        npmInstallFlags = [ "--omit=dev" ];
      };
      depsHash = depsHashFor name;
      meta.description = manifest.description or "DSH plugin ${name}";
    };

  nodePackages =
    lib.mapAttrs (name: source: remoteEntry name source) remotePlugins
    // lib.genAttrs pluginNames localEntry;

  packagesFor =
    pkgs:
    lib.mapAttrs' (name: package: lib.nameValuePair "dsh-plugin-${name}" package) (
      inputs.nix-node-build.lib.mkNodeApps {
        inherit pkgs;
        packages = nodePackages;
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
      packages = nodePackages;
      name = "dsh-plugins-deps-update";
      output = "llm/dsh/deps.lock.json";
    };
}
