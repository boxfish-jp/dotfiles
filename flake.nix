{
  description = "NixOS configuration with stable and unstable packages";

  nixConfig = {
    extra-substituters = [
      "https://vicinae.cachix.org"
      "https://cache.numtide.com"
    ];
    extra-trusted-public-keys = [
      "vicinae.cachix.org-1:1kDrfienkGHPYbkpNj1mWTr7Fm1+zcenzgTizIcI3oc="
      "niks3.numtide.com-1:DTx8wZduET09hRmMtKdQDxNNthLQETkc/yaX7M4qK0g="
    ];

  };

  inputs = {
    # Main channel (latest packages, unstable)
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-parts.url = "github:hercules-ci/flake-parts";
    nix-flatpak.url = "github:gmodena/nix-flatpak/?ref=latest";
    llm-agents.url = "github:numtide/llm-agents.nix";
    mkdsh-nix = {
      url = "github:boxfish-jp/mkdsh-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nix-node-build = {
      url = "github:boxfish-jp/nix-node-build";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    dsh-opencode-go = {
      url = "github:Duskriver/dsh-opencode-go";
      flake = false;
    };

    dsh-antigravity-acp = {
      url = "github:AlaIchhe/dsh-antigravity-acp/v2.7.1";
      flake = false;
    };

    imozuru-dsh = {
      url = "github:boxfish-jp/imozuru-dsh";
      flake = false;
    };

    anime-log-mcp = {
      url = "github:boxfish-jp/anime-log-mcp";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.nix-node-build.follows = "nix-node-build";
    };
    wrapper-modules = {
      url = "github:BirdeeHub/nix-wrapper-modules";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    vicinae = {
      url = "github:vicinaehq/vicinae";
      # inputs.nixpkgs.follows = "nixpkgs";
    };
    vicinae-extensions = {
      url = "github:vicinaehq/extensions";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    streaming-kit = {
      url = "github:boxfish-jp/streamingkit";
      # inputs.nixpkgs.follows = "nixpkgs";
    };
    browser-chan.url = "github:boxfish-jp/browser-chan";
    twitch-stream-recoder.url = "github:boxfish-jp/twitch-stream-recorder";
    fuguo-api = {
      url = "github:boxfish-jp/fuguo-api";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.nix-node-build.follows = "nix-node-build";
    };
    sarashina-tool = {
      url = "github:boxfish-jp/sarashina-tool";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    fugudrop = {
      url = "github:boxfish-jp/fugudrop";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    noctalia = {
      url = "github:noctalia-dev/noctalia";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # Upstream: https://codeberg.org/wvhulle/bootvine
    bootvine = {
      url = "github:boxfish-jp/bootvine?ref=main";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    inputs:
    let
      inherit (inputs.nixpkgs.lib) hasPrefix;
      inherit (inputs.nixpkgs.lib.fileset) fileFilter toList;

      isFlakeModule = file: file.hasExt "nix" && file.name != "flake.nix" && !hasPrefix "_" file.name;

      dshPluginSources = {
        inherit (inputs) dsh-opencode-go dsh-antigravity-acp;
      };

      dshSkillSources = {
        inherit (inputs) imozuru-dsh;
      };
    in
    inputs.flake-parts.lib.mkFlake
      {
        inherit inputs;
        specialArgs.dshPluginSources = dshPluginSources;
        specialArgs.dshSkillSources = dshSkillSources;
      }
      {
        imports = toList (fileFilter isFlakeModule ./.);
      };
}
