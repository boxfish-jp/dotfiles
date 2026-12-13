{ self, ... }:
{
  flake.homeModules.alacritty =
    {
      config,
      pkgs,
      lib,
      hostname,
      ...
    }:
    {
      home.packages = [
        pkgs.alacritty
      ];

      xdg.configFile."alacritty/alacritty.toml".source = ./alacritty.toml;
      xdg.configFile."alacritty/alacritty.desktop".source = ./alacritty.desktop;
      xdg.configFile."alacritty/alacritty.png".source = ./alacritty.png;
      xdg.configFile."alacritty/themes/cyberdream.toml".source = ./themes/cyberdream.toml;
    }

  ;
}
