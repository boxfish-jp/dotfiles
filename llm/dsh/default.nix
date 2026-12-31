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
      skillSources = lib.mapAttrsToList (
        name: source:
        pkgs.runCommand "dsh-skill-${name}" { } ''
          cp -r ${source} "$out"
        ''
      ) dshSkillSources;

      opencodeGoConfig = pkgs.runCommand "dsh-opencode-go-config" { } ''
        cp -r ${./config/opencode-go} "$out"
      '';

      sarashinaConfig = pkgs.runCommand "dsh-sarashina-config" { } ''
        cp -r ${./config/sarashina} "$out"
      '';

      subagentModelSelectionConfig = pkgs.runCommand "dsh-subagent-model-selection-config" { } ''
        cp -r ${./config/subagent-model-selection} "$out"
      '';

      mkDsh =
        profiles: exceptPlugins:
        inputs.mkdsh-nix.lib.mkDsh {
          inherit pkgs;
          dsh = inputs.llm-agents.packages.${pkgs.system}.dsh;
          agentsMd = ./AGENTS.md;
          mcpServers = {
            exa = {
              url = "https://mcp.exa.ai/mcp";
            };
          };
          skills = [ ../skills ] ++ skillSources;
          plugins = plugins.listFor pkgs exceptPlugins [ ] ++ [
            opencodeGoConfig
            sarashinaConfig
            subagentModelSelectionConfig
          ];
          inherit profiles;
        };

      # sandbox はスマホ操作用ではなく、sandbox ホスト内のローカル MCP
      # (browser-chan / anime-log-mcp) を使うためのプロファイル。
      # ブリッジプラグインは載せない。
      #
      # dsh-pwa は push 購読・VAPID キーを持つスマホ向けプラグインなので、
      # 通常プロファイル (dsh) からは外し、sandbox プロファイルのみに入れる。
      dsh = mkDsh { web = { }; } [ "dsh_pwa" ];

      dshSandbox = mkDsh {
        web = { };
        sandbox = {
          from = "web";
          mcpServers = {
            browser = {
              url = "http://127.0.0.1:3000/mcp";
            };
            anime-log = {
              url = "http://127.0.0.1:8000/mcp";
            };
          };
        };
      } [ ];
    in
    {
      packages = plugins.packagesFor pkgs // {
        inherit dsh;
        dsh-sandbox = dshSandbox;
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
      options.llm.dsh.sandboxProfile.enable =
        lib.mkEnableOption "the sandbox DSH profile with the local MCP servers";

      config = {
        home.packages = [
          (
            if cfg.sandboxProfile.enable then
              self.packages.${pkgs.system}.dsh-sandbox
            else
              self.packages.${pkgs.system}.dsh
          )
        ];
      };
    };
}
