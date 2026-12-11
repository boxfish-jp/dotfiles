{ self, ... }:
{
  flake.nixosModules.tailscale =
    { lib, config, ... }:

    let
      cfg = config.tailscale;
    in
    {
      options.tailscale = {
        enable = lib.mkEnableOption "Tailscale (Mesh VPN) with nftables firewall integration";

        operatorUser = lib.mkOption {
          type = lib.types.nullOr (lib.types.strMatching "[A-Za-z0-9_][A-Za-z0-9_-]*");
          default = null;
          description = "User granted the Tailscale operator role, required for `tailscale serve` and similar commands.";
        };
      };

      config = lib.mkIf cfg.enable {
        services.tailscale.enable = true;
        networking.nftables.enable = true;
        networking.firewall.trustedInterfaces = [ config.services.tailscale.interfaceName ];
        networking.firewall.allowedUDPPorts = [ config.services.tailscale.port ];
        systemd.services.tailscaled.serviceConfig.Environment = [
          "TS_DEBUG_FIREWALL_MODE=nftables"
        ];

        systemd.services.tailscale-operator = lib.mkIf (cfg.operatorUser != null) {
          description = "Set the Tailscale operator user";
          after = [ "tailscaled.service" ];
          wantedBy = [ "multi-user.target" ];
          unitConfig.StartLimitIntervalSec = "10min";
          unitConfig.StartLimitBurst = 20;
          serviceConfig = {
            Type = "oneshot";
            RemainAfterExit = true;
            Restart = "on-failure";
            RestartSec = "5s";
            ExecStart = "${lib.getExe config.services.tailscale.package} set --operator=${cfg.operatorUser}";
          };
        };
      };
    }

  ;
}
