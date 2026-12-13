{ ... }:
{
  perSystem =
    { pkgs, ... }:
    {
      packages.zellij = pkgs.zellij;
    };

  flake.homeModules.zellij =
    { pkgs, ... }:
    {
      home.packages = [ pkgs.zellij ];
      xdg.configFile."zellij/config.kdl".source = ./config.kdl;
      xdg.configFile."zellij/themes/cyberdream.kdl".source = ./themes/cyberdream.kdl;
    };
}
