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
    dsh-profile-nix = {
      url = "github:boxfish-jp/dsh-profile-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nix-node-build = {
      url = "github:boxfish-jp/nix-node-build";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    # DSH プラグインはここに input として追加する。ソースだけ取り込むので flake = false を使う。
    # 追加したら outputs の dshPluginSources にも名前を足す（nix は inputs を式で生成できない）。
    # キーがプラグイン名・llm/dsh/deps.lock.json のキー・パッケージ名 `dsh-plugin-<キー>` になる。
    # ビルド済みの `lib/` を同梱している前提で build script は実行しない。
    # `nix flake update` で既定ブランチの先頭に進む。タグ固定は URL に `?ref=v0.5.3` のように付ける。
    # pin を進めた後は `nix run .#dsh-plugins-deps-update` で depsHash を更新し、差分をコミットする。
    dsh-opencode-go = {
      url = "github:Duskriver/dsh-opencode-go";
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
    };

    noctalia = {
      url = "github:noctalia-dev/noctalia";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    bootvine = {
      url = "git+https://codeberg.org/wvhulle/bootvine";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    inputs:
    let
      inherit (inputs.nixpkgs.lib) hasPrefix;
      inherit (inputs.nixpkgs.lib.fileset) fileFilter toList;

      isFlakeModule = file: file.hasExt "nix" && file.name != "flake.nix" && !hasPrefix "_" file.name;

      # nix は flake.nix の inputs を式で生成できないため、プラグイン名は明示的に列挙する。
      dshPluginSources = {
        inherit (inputs) dsh-opencode-go;
      };
    in
    inputs.flake-parts.lib.mkFlake
      {
        inherit inputs;
        specialArgs.dshPluginSources = dshPluginSources;
      }
      {
        imports = toList (fileFilter isFlakeModule ./.);
      };
}
