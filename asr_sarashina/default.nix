{ inputs, ... }:
{
  flake.homeModules.asr-sarashina =
    { config, lib, ... }:
    {
      imports = [ inputs.sarashina-tool.homeModules.default ];

      config = lib.mkIf config.services.asr-sarashina.enable {
        services.asr-sarashina.workingDirectory = lib.mkDefault "${config.xdg.configHome}/asr-sarashina";

        xdg.configFile."asr-sarashina/.keep".text = "";

        home.activation.asrSarashinaConfigDir = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
          run install -d -m 700 "${config.xdg.configHome}/asr-sarashina"
        '';
      };
    };
}
