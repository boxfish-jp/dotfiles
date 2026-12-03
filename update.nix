{ ... }:
{
  perSystem =
    { pkgs, ... }:
    {
      apps.update =
        let
          updateScript = pkgs.writeShellApplication {
            name = "dotfiles-update";
            runtimeInputs = [
              pkgs.coreutils
              pkgs.nix
            ];
            text = ''
              lock_backup="$(mktemp)"
              trap 'rm -f "$lock_backup"' EXIT
              cp flake.lock "$lock_backup"
              nix flake update
              if ! nix run .#dsh-plugins-deps-update; then
                cp "$lock_backup" flake.lock
                echo "deps の更新に失敗したため flake.lock を元に戻しました。再実行してください。" >&2
                exit 1
              fi
              nix run .#dsh-skills-update
              echo "flake.lock と llm/dsh/deps.lock.json の差分を確認してコミットしてください。" >&2
            '';
          };
        in
        {
          type = "app";
          program = "${updateScript}/bin/dotfiles-update";
        };
    };
}
