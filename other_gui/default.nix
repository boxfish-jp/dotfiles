{ self, ... }:
{
  flake.homeModules.other_gui =
    {
      pkgs,
      ...
    }:
    {
      home.packages = with pkgs; [
        kdePackages.dolphin
        qt6Packages.qt6ct
        vlc
        vscode
        google-chrome
      ];

      xdg.configFile."qt6ct/qt6ct.conf".text = ''
        [Appearance]
        style=Fusion
        custom_palette=true
        color_scheme_path=~/.config/qt6ct/colors/noctalia.conf
      '';
    }

  ;
}
