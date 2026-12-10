{ self, ... }:
{
  flake.homeModules.tuicr =
    {
      pkgs,
      ...
    }:
    {
      home.packages = with pkgs; [
        tuicr
      ];

      xdg.configFile."tuicr/config.toml".source = ./config.toml;
    }

  ;
}
