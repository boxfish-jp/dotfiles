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
      agentsAnywhereBridge = import ./_agents-anywhere.nix { inherit inputs pkgs; };

      skillSources = lib.mapAttrsToList (
        name: source:
        pkgs.runCommand "dsh-skill-${name}" { } ''
          cp -r ${source} "$out"
        ''
      ) dshSkillSources;

      opencodeGoConfig = pkgs.runCommand "dsh-opencode-go-config" { } ''
        cp -r ${./config/opencode-go} "$out"
      '';

      mkDsh =
        profiles:
        inputs.mkdsh-nix.lib.mkDsh {
          inherit pkgs;
          dsh = inputs.llm-agents.packages.${pkgs.system}.dsh;
          agentsMd = ./AGENTS.md;
          mcpServers = {
            exa = {
              url = "https://mcp.exa.ai/mcp";
              headers."x-api-key" = "\${credential:EXA_API_KEY}";
            };
          };
          skills = [ ../skills ] ++ skillSources;
          plugins = plugins.listFor pkgs ++ [ opencodeGoConfig ];
          inherit profiles;
        };

      # Agents Anywhere は sandbox をスマホから操作するためだけに入れる。
      # ブリッジは `sandbox` プロファイルにだけ載せ、他のホストの閉包には含めない。
      dsh = mkDsh { web = { }; };

      dshAgentsAnywhere = mkDsh {
        web = { };
        sandbox = {
          from = "web";
          plugins = [ agentsAnywhereBridge ];
          mcpServers = {
            browser = {
              url = "http://127.0.0.1:3000/mcp";
            };
            anime-log = {
              url = "http://127.0.0.1:8000/mcp";
            };
          };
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
      };
    };
}
