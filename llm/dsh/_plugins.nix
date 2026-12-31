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

  depsHashFor =
    name:
    depsHashes.${name} or (throw ''
      dsh plugin "${name}" has no depsHash in llm/dsh/deps.lock.json.
      Run `nix run .#dsh-plugins-deps-update` to compute it, then `git add llm/dsh/deps.lock.json`
      (git flakes do not evaluate untracked files).
    '');

  entry =
    name: src:
    let
      manifest = builtins.fromJSON (builtins.readFile (toString src + "/package.json"));
      scripts = manifest.scripts or { };
    in
    {
      pname = "dsh-plugin-${name}";
      version = manifest.version or "0.0.0";
      inherit src;
      buildScript =
        if scripts ? build then
          "build"
        else if scripts ? compile then
          "compile"
        else
          null;
      depsHash = depsHashFor name;
      pruneDev = true;
      meta.description = manifest.description or "DSH plugin ${name}";
    };

  nodePackages =
    lib.mapAttrs entry dshPluginSources
    // lib.genAttrs pluginNames (name: entry name (pluginRoot + "/${name}"));

  packagesFor =
    pkgs:
    lib.mapAttrs' (name: package: lib.nameValuePair "dsh-plugin-${name}" package) (
      inputs.nix-node-build.lib.mkNodeApps {
        inherit pkgs;
        defaults = {
          nodejs = pkgs.nodejs_24;
        };
        packages = nodePackages;
      }
    );
in
{
  inherit packagesFor;

  # mkDsh へは従来どおりローカル (pluginNames) → リモート (flake input) の順で渡す。
  # except: そのプロファイルに入れないプラグイン名のリスト
  listFor =
    pkgs: except: _:
    let
      packages = packagesFor pkgs;
      localNames = lib.filter (name: !lib.elem name except) pluginNames;
    in
    map (name: packages.${"dsh-plugin-${name}"}) (localNames ++ builtins.attrNames dshPluginSources);

  depsUpdateScript =
    pkgs:
    inputs.nix-node-build.lib.mkNodeAppsDepsUpdateScript {
      inherit pkgs;
      packages = nodePackages;
      name = "dsh-plugins-deps-update";
      output = "llm/dsh/deps.lock.json";
    };
}
