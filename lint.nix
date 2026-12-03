{ ... }:
{
  perSystem =
    { pkgs, ... }:
    {
      apps.lint =
        let
          lintScript = pkgs.writeShellApplication {
            name = "dotfiles-lint";
            runtimeInputs = [
              pkgs.biome
              pkgs.git
              pkgs.shellcheck
              pkgs.stylua
            ];
            text = ''
              root="$(git rev-parse --show-toplevel)"
              cd "$root" || exit 1

              mapfile -t shell_files < <(git ls-files -- '*.sh')
              if [ "''${#shell_files[@]}" -gt 0 ]; then
                shellcheck --shell=bash --severity=warning "''${shell_files[@]}"
              fi

              stylua --check --config-path nvim/stylua.toml nvim
              biome check llm/dsh/plugins/voicevox_notify/src llm/dsh/plugins/voicevox_notify/test vicinae/brave-search/src
            '';
          };
        in
        {
          type = "app";
          program = "${lintScript}/bin/dotfiles-lint";
        };
    };
}
