{
  inputs,
  lib,
  dshPluginSources,
  dshSkillSources,
  ...
}:
let
  plugins = import ./_plugins.nix { inherit inputs lib dshPluginSources; };
in
{
  perSystem =
    { pkgs, ... }:
    let
      mcpBundle = pkgs.runCommand "dsh-config-mcp" { } ''
        mkdir -p "$out"
        cp ${./config/mcp/package.json} "$out/package.json"
        cp ${./config/mcp/cordis.patch.yml} "$out/cordis.patch.yml"
      '';

      browserMcpBundle = pkgs.runCommand "dsh-config-mcp-browser" { } ''
        mkdir -p "$out"
        cp ${./config/mcp-browser/package.json} "$out/package.json"
        cp ${./config/mcp-browser/cordis.patch.yml} "$out/cordis.patch.yml"
      '';

      animeLogMcpBundle = pkgs.runCommand "dsh-config-mcp-anime-log" { } ''
        mkdir -p "$out"
        cp ${./config/mcp-anime-log/package.json} "$out/package.json"
        cp ${./config/mcp-anime-log/cordis.patch.yml} "$out/cordis.patch.yml"
      '';

      agentsAnywhereBridge = import ./_agents-anywhere.nix { inherit inputs pkgs; };

      skillSources = lib.mapAttrsToList (
        name: source:
        pkgs.runCommand "dsh-skill-${name}" { } ''
          cp -r ${source} "$out"
        ''
      ) dshSkillSources;

      mkDsh =
        profiles:
        inputs.dsh-profile-nix.lib.mkDsh {
          inherit pkgs;
          dsh = inputs.llm-agents.packages.${pkgs.system}.dsh;
          # mkDsh の既定は 8080 だが、dsh の web 既定は 3080 なので合わせる。
          webPort = 3080;
          skills = [ ../skills ] ++ skillSources;
          plugins = plugins.listFor pkgs ++ [ mcpBundle ];
          inherit profiles;
        };

      # Agents Anywhere は sandbox をスマホから操作するためだけに入れる。
      # ブリッジは `sandbox` プロファイルにだけ載せ、他のホストの閉包には含めない。
      dsh = mkDsh { web = { }; };

      dshAgentsAnywhere = mkDsh {
        web = { };
        sandbox = {
          from = "web";
          plugins = [
            agentsAnywhereBridge
            browserMcpBundle
            animeLogMcpBundle
          ];
        };
      };
    in
    {
      packages = plugins.packagesFor pkgs // {
        inherit dsh;
        dsh-agents-anywhere = dshAgentsAnywhere;
      };

      apps.dsh-plugins-deps-update = {
        type = "app";
        program = lib.getExe (plugins.depsUpdateScript pkgs);
      };
    };

  flake.homeModules.dsh =
    {
      config,
      lib,
      pkgs,
      self,
      ...
    }:
    let
      cfg = config.llm.dsh;
    in
    {
      options.llm.dsh.agentsAnywhere.enable =
        lib.mkEnableOption "the Agents Anywhere bridge for phone remote control";

      config = {
        home.packages = [
          (
            if cfg.agentsAnywhere.enable then
              self.packages.${pkgs.system}.dsh-agents-anywhere
            else
              self.packages.${pkgs.system}.dsh
          )
        ];

        # dsh は $DSH_HOME/AGENTS.md を全セッション共通の指示として読む。
        home.file.".dsh/AGENTS.md".source = ./AGENTS.md;
      };
    };
}
