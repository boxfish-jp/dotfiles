{ self, ... }:
{
  flake.homeModules."boxfish/boxfish" = _: {
    imports = [
      self.homeModules.containers
      self.homeModules.voicevox_container
      self.homeModules.kanata
      self.homeModules.flatpak
      self.homeModules.qpwgraph
      self.homeModules.obs
      self.homeModules.streaming
      self.homeModules.vicinae
      self.homeModules.nvim
      self.homeModules.noctalia
      self.homeModules.fcitx5
      self.homeModules.alacritty
      self.homeModules.ghostty
      self.homeModules.pipewire
      self.homeModules.zellij
      self.homeModules.git
      self.homeModules.bash
      self.homeModules.llm
      self.homeModules.paint
      self.homeModules.btop
      self.homeModules.spotify
      self.homeModules.discord
      self.homeModules.other_cli
      self.homeModules.tuicr
      self.homeModules.other_gui
      self.homeModules.asr-sarashina
    ];

    home.stateVersion = "26.11";

    services.asr-sarashina = {
      enable = true;
      vicinaeExtension.enable = true;
      extraArgs = [
        "--threshold-rms"
        "0.01"
      ];
    };

    services.voicevox_container = {
      enable = true;
      gpu = "nvidia";
    };

    programs.home-manager.enable = true;
  };
}
