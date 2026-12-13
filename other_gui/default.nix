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
        kdePackages.breeze-icons
        qt6Packages.qt6ct
        vlc
        vscode
        google-chrome
      ];

      # color_scheme_path は Noctalia テンプレートが生成する noctalia.conf を指す (#46)
      xdg.configFile."qt6ct/qt6ct.conf" = {
        force = true;
        text = ''
          [Appearance]
          style=Fusion
          custom_palette=true
          color_scheme_path=~/.config/qt6ct/colors/noctalia.conf
          icon_theme=breeze-dark
        '';
      };
    }

  ;
}
