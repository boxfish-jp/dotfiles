{ self, ... }:
{
  flake.homeModules.dsh-web =
    {
      config,
      lib,
      pkgs,
      ...
    }:
    let
      cfg = config.llm.dsh.web;

      dsh =
        if config.llm.dsh.sandboxProfile.enable then
          self.packages.${pkgs.system}.dsh-sandbox
        else
          self.packages.${pkgs.system}.dsh;

      stateDir = "${config.home.homeDirectory}/.local/state/dsh";
      urlFile = "${stateDir}/web-url";

      extraTrustedHosts = lib.concatMapStringsSep "\n" (
        authority: "trusted+=(--trusted-host ${lib.escapeShellArg authority})"
      ) cfg.trustedHosts;

      resolveHost =
        if cfg.host == null then
          ''
            host=""
            for ((attempt = 0; attempt < 30; attempt++)); do
              host=$(tailscale ip -4 2>/dev/null | head -n 1 || true)
              if [ -n "$host" ]; then
                break
              fi
              sleep 1
            done
          ''
        else
          "host=${lib.escapeShellArg cfg.host}";

      dsh-web = pkgs.writeShellApplication {
        name = "dsh-web";
        runtimeInputs = with pkgs; [
          coreutils
          curl
          jq
          tailscale
        ];
        text = ''
          ${resolveHost}

          if [ -z "$host" ]; then
            printf 'dsh-web: no Tailscale IPv4 address; refusing to start\n' >&2
            exit 1
          fi

          ${
            if cfg.serve.enable then
              ''
                dns_name=""
                for ((attempt = 0; attempt < 30; attempt++)); do
                  dns_name=$(tailscale status --json 2>/dev/null | jq -r '.Self.DNSName // empty' || true)
                  dns_name=''${dns_name%.}
                  if [ -n "$dns_name" ]; then
                    break
                  fi
                  sleep 1
                done
              ''
            else
              ""
          }

          state_dir=${lib.escapeShellArg stateDir}
          url_file=${lib.escapeShellArg urlFile}
          mkdir -p "$state_dir"
          ${
            if cfg.serve.enable then
              ''
                if [ -z "$dns_name" ]; then
                  rm -f "$url_file.https"
                fi
              ''
            else
              ''
                rm -f "$url_file.https"
              ''
          }

          notify_discord() {
            local url=$1
            local webhook=''${DISCORD_WEBHOOK_URL:-}
            if [ -z "$webhook" ]; then
              printf 'dsh-web: DISCORD_WEBHOOK_URL is unset; skipping the startup notification\n' >&2
              return 0
            fi
            local payload
            payload=$(jq --compact-output --null-input \
              --arg content "$(hostname): dsh web 起動"$'\n'"<$url>" \
              '{content: $content}')
            curl --fail-with-body --silent --show-error --max-time 15 \
              --header 'Content-Type: application/json' \
              --data "$payload" \
              "$webhook" >/dev/null \
              || printf 'dsh-web: Discord notification failed\n' >&2
          }

          trusted=(--trusted-host "$host")
          ${lib.optionalString cfg.serve.enable ''
            if [ -n "$dns_name" ]; then
              trusted+=(--trusted-host "$dns_name")
            fi
          ''}
          ${extraTrustedHosts}

          exec ${lib.getExe' dsh "dsh"} ${lib.escapeShellArg cfg.profile} \
            --no-open \
            --host "$host" \
            --port ${toString cfg.port} \
            "''${trusted[@]}" \
            > >(
              while IFS= read -r line; do
                printf '%s\n' "$line"
                if url=$(printf '%s\n' "$line" | ${lib.getExe' dsh "dsh-web-url"} --host "$host" --output "$url_file"); then
                  notify_discord "$url" || true
                  ${lib.optionalString cfg.serve.enable ''
                    if [ -n "$dns_name" ]; then
                      token=''${url#*token=}
                      token=''${token%%&*}
                      if [ -n "$token" ] && [ "$token" != "$url" ]; then
                        https_tmp=$(mktemp "$url_file.https.tmp.XXXXXX" 2>/dev/null || true)
                        if [ -n "$https_tmp" ] && printf '%s\n' "https://$dns_name:${toString cfg.serve.port}/?token=$token" > "$https_tmp" && mv "$https_tmp" "$url_file.https"; then
                          :
                        else
                          if [ -n "$https_tmp" ]; then
                            rm -f "$https_tmp"
                          fi
                          rm -f "$url_file.https"
                          printf 'dsh-web: failed to publish the HTTPS URL\n' >&2
                        fi
                      else
                        rm -f "$url_file.https"
                      fi
                    fi
                  ''}
                fi
              done
            )
        '';
      };
    in
    {
      imports = [
        (lib.mkRenamedOptionModule [ "llm" "dsh" "web" "servePort" ] [ "llm" "dsh" "web" "serve" "port" ])
      ];

      options.llm.dsh.web = {
        enable = lib.mkEnableOption "the dsh web GUI served on the Tailscale network";

        profile = lib.mkOption {
          type = lib.types.str;
          default = if config.llm.dsh.sandboxProfile.enable then "sandbox" else "web";
          description = ''
            DSH profile the web server boots. `sandbox` is the profile that
            carries the sandbox host's local MCP servers.
          '';
        };

        host = lib.mkOption {
          type = lib.types.nullOr lib.types.str;
          default = null;
          description = "Address to bind. When null, the host's Tailscale IPv4 address is used.";
        };

        trustedHosts = lib.mkOption {
          type = lib.types.listOf lib.types.str;
          default = [ ];
          description = "Extra host[:port] authorities the browser-trust fence accepts, such as a MagicDNS name.";
        };

        port = lib.mkOption {
          type = lib.types.addCheck lib.types.port (p: p > 0);
          default = 3080;
          description = ''
            Port the DSH web listener binds and the backend port
            `tailscale serve` forwards to when `serve.enable` is set. The
            launcher's `--port` wins over mkDsh's profile-side `webPort`,
            which is currently unset (null). The 3080 default matches the
            DSH body's own default.
          '';
        };

        serve = {
          enable = lib.mkEnableOption "expose the DSH Web GUI over HTTPS with `tailscale serve`";

          port = lib.mkOption {
            type = lib.types.addCheck lib.types.port (p: p > 0);
            default = 8443;
            description = ''
              HTTPS port exposed by `tailscale serve` in front of the DSH Web
              GUI when `serve.enable` is set, forwarding to `port`.
            '';
          };
        };

        environmentFile = lib.mkOption {
          type = lib.types.str;
          default = "%h/.config/dsh/web.env";
          description = ''
            systemd EnvironmentFile read by the service. It carries
            DISCORD_WEBHOOK_URL for the startup notification and any model
            credentials such as DEEPSEEK_API_KEY.
          '';
        };
      };

      config = lib.mkIf cfg.enable {
        home.packages = [ dsh ];

        systemd.user.services.dsh-web = {
          Unit = {
            Description = "DeepSeek Harness Web GUI on the Tailscale network";
            After = [ "network-online.target" ];
            Wants = [ "network-online.target" ];
          };
          Service = {
            Type = "simple";
            ExecStart = lib.getExe' dsh-web "dsh-web";
            Environment = [
              "PATH=${config.home.profileDirectory}/bin:/run/current-system/sw/bin"
            ];
            EnvironmentFile = "-${cfg.environmentFile}";
            Restart = "always";
            RestartSec = "5s";
            WorkingDirectory = "%h";
          };
          Install.WantedBy = [ "default.target" ];
        };

        systemd.user.services.dsh-web-tailscale-serve = lib.mkIf cfg.serve.enable {
          Unit = {
            Description = "Expose the DSH Web GUI over HTTPS with Tailscale Serve";
            After = [
              "dsh-web.service"
              "network-online.target"
            ];
            Wants = [ "network-online.target" ];
          };
          Service = {
            Type = "oneshot";
            RemainAfterExit = true;
            Restart = "on-failure";
            RestartSec = "5s";
            ExecStart = lib.getExe (
              pkgs.writeShellApplication {
                name = "dsh-web-tailscale-serve";
                runtimeInputs = [ pkgs.coreutils ];
                text = ''
                  tailscale_bin=${lib.getExe pkgs.tailscale}
                  ${
                    if cfg.host == null then
                      ''
                        host=""
                        for ((attempt = 0; attempt < 30; attempt++)); do
                          host=$("$tailscale_bin" ip -4 2>/dev/null | head -n 1 || true)
                          if [ -n "$host" ]; then
                            break
                          fi
                          sleep 1
                        done
                        if [ -z "$host" ]; then
                          printf 'dsh-web-tailscale-serve: no Tailscale IPv4 address; refusing to start\n' >&2
                          exit 1
                        fi
                      ''
                    else
                      ''
                        host=${lib.escapeShellArg cfg.host}
                      ''
                  }
                  exec "$tailscale_bin" serve --bg \
                    --https=${toString cfg.serve.port} \
                    "http://$host:${toString cfg.port}"
                '';
              }
            );
            ExecStop = "-${lib.getExe pkgs.tailscale} serve --https=${toString cfg.serve.port} off";
          };
          Install.WantedBy = [ "default.target" ];
        };
      };
    };
}
