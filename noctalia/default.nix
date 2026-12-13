{ inputs, ... }:
{
  # Noctalia v5(ネイティブ実装)の設定。
  #
  # 設定は store の実体(読み取り専用)で ~/.config/noctalia/config.toml に
  # 配置される。GUI からの変更は ~/.local/state/noctalia/settings.toml
  # (state 側)に分離されるので、GUI 操作もそのまま効く。
  #
  # プラグインは community source(既定の git source)の clone に任せる。
  # ここは `[plugins].enabled` の宣言だけ
  flake.homeModules.noctalia =
    {
      pkgs,
      config,
      lib,
      ...
    }:
    {
      imports = [ inputs.noctalia.homeModules.default ];

      programs.noctalia = {
        enable = true;

        package = pkgs.noctalia;

        settings = {
          bar.default = {
            background_opacity = 0.93;
            padding = 2.0;
            radius = 12.0;
            margin_edge = 4;
            margin_ends = 4;
            margin_opposite_edge = 4;
            widget_spacing = 6;
            reserve_space = true;
            show_on_workspace_switch = true;

            start = [
              "launcher"
              "clock"
              "sysmon_cpu"
              "sysmon_cpu_temp"
              "sysmon_ram"
              "active_window"
              "media"
            ];
            center = [ "workspaces" ];
            end = [
              "tray"
              "notifications"
              "battery"
              "volume"
              "brightness"
              "control-center"
              "niri_displays"
            ];
          };

          widget = {
            clock = {
              type = "clock";
              format = "{:%H:%M %a, %b %d}";
            };

            sysmon_cpu = {
              type = "sysmon";
              stat = "cpu_usage";
            };
            sysmon_cpu_temp = {
              type = "sysmon";
              stat = "cpu_temp";
            };
            sysmon_ram = {
              type = "sysmon";
              stat = "ram_used";
            };

            active_window = {
              type = "active_window";
              max_length = 145.0;
            };

            media = {
              type = "media";
              max_length = 145.0;
            };

            workspaces = {
              type = "workspaces";
              show_icons = false;
              labels_only_when_occupied = true;
            };

            niri_displays = {
              type = "raycursive/niri-displays:bar";
            };
          };

          plugins = {
            enabled = [ "raycursive/niri-displays" ];
            auto_update = "none";
          };

          theme = {
            mode = "dark";
            source = "builtin";
            builtin = "Noctalia";
            templates = {
              enable_builtin_templates = true;
              # 上流 qt6ct は KColorScheme 非対応のため qt テンプレートで QPalette 側も供給する。外すと KDE アプリで色混在が再発する (#46)
              builtin_ids = [
                "kcolorscheme"
                "qt"
                "niri"
                "ghostty"
                "alacritty"
                "gtk3"
                "gtk4"
                "btop"
              ];
              enable_community_templates = true;
              community_ids = [
                "vicinae"
                "neovim"
                "zellij"
                "fcitx5"
                "obs"
                "vscode"
                "lazygit"
                "fzf"
              ];
            };
          };

          wallpaper = {
            directory = "${config.home.homeDirectory}/Pictures/Wallpapers";
            fill_color = "#000000";
            fill_mode = "crop";
            transition = [
              "fade"
              "wipe"
              "disc"
              "stripes"
              "honeycomb"
            ];
            transition_duration = 1500.0;
            automation = {
              enabled = false;
              interval_seconds = 300;
            };
          };

          dock = {
            enabled = true;
            auto_hide = true;
            reserve_space = false;
            position = "bottom";
            launcher_position = "none";
            background_opacity = 1.0;
            active_monitor_only = true;
          };

          desktop_widgets.enabled = false;

          notification = {
            position = "bottom_right";
            background_opacity = 1.0;
            keep_dismissed_in_history = true;
            history_retention_hours = 0;
          };

          osd = {
            position = "top_right";
            background_opacity = 1.0;
            kinds = {
              keyboard_layout = false;
            };
          };

          brightness = {
            enable_ddcutil = true;
            minimum_brightness = 0.0;
          };

          battery.warning_threshold = 20;

          idle.behavior = {
            battery-screen-off = {
              timeout = 300;
              command = "test \"$(cat /sys/class/power_supply/AC/online)\" = 0 && niri msg action power-off-monitors";
            };
            battery-suspend = {
              timeout = 1200;
              command = "test \"$(cat /sys/class/power_supply/AC/online)\" = 0 && noctalia msg session lock-and-suspend";
            };
          };

          system.monitor = {
            cpu_usage_activity_threshold = 80.0;
            cpu_usage_critical_threshold = 90.0;
            ram_pct_activity_threshold = 80.0;
            ram_pct_critical_threshold = 90.0;
            cpu_temp_activity_threshold = 80.0;
            cpu_temp_critical_threshold = 90.0;
            disk_used_activity_threshold = 80.0;
            disk_used_critical_threshold = 90.0;
            disk_free_activity_threshold = 20.0;
            disk_free_critical_threshold = 10.0;
          };

          calendar.enabled = true;
          control_center.calendar = {
            show_events_card = true;
            show_week_numbers = false;
          };

          location = {
            custom_schedule = true;
            sunrise = "06:30";
            sunset = "18:30";
          };

          nightlight = {
            enabled = true;
            force = true;
          };

          backdrop = {
            enabled = true;
            blur_intensity = 0.5;
          };

          shell = {
            avatar_path = "${config.home.homeDirectory}/.face";
            setup_wizard_enabled = false;
            telemetry_enabled = false;
            clipboard_auto_paste = "off";
            launcher = {
              auto_paste = "off";
              categories = true;
              sort_by_usage = true;
            };
            session = {
              show_shortcuts = true;
              actions = [
                {
                  action = "lock";
                  command = "";
                  countdown_seconds = 10.0;
                  enabled = true;
                  glyph = "";
                  label = "";
                  shortcut = "1";
                  variant = "default";
                }
                {
                  action = "logout";
                  command = "";
                  countdown_seconds = 10.0;
                  enabled = true;
                  glyph = "";
                  label = "";
                  shortcut = "2";
                  variant = "default";
                }
                {
                  action = "lock_and_suspend";
                  command = "";
                  countdown_seconds = 10.0;
                  enabled = true;
                  glyph = "";
                  label = "";
                  shortcut = "3";
                  variant = "default";
                }
                {
                  action = "reboot";
                  command = "";
                  countdown_seconds = 10.0;
                  enabled = true;
                  glyph = "";
                  label = "";
                  shortcut = "4";
                  variant = "default";
                }
                {
                  action = "shutdown";
                  command = "";
                  countdown_seconds = 10.0;
                  enabled = true;
                  glyph = "";
                  label = "";
                  shortcut = "5";
                  variant = "destructive";
                }
              ];
            };
          };
        };
      };

      home.backupFileExtension = "hm-backup";

      systemd.user.sessionVariables.QT_QPA_PLATFORMTHEME = "qt6ct";

      home.packages = [
        pkgs.ddcutil
        pkgs.adw-gtk3
      ];

      xdg.configFile."zellij/config.kdl" = lib.mkForce {
        source = pkgs.writeText "zellij-config.kdl" (
          lib.replaceStrings [ ''theme "cyberdream"'' ] [ ''theme "noctalia"'' ] (
            builtins.readFile ../zellij/config.kdl
          )
        );
      };

      xdg.configFile."alacritty/alacritty.toml" = lib.mkForce {
        source = pkgs.writeText "alacritty.toml" (
          lib.replaceStrings [ "themes/cyberdream.toml" ] [ "themes/noctalia.toml" ] (
            builtins.readFile ../alacritty/alacritty.toml
          )
        );
      };

      gtk = {
        enable = true;
        colorScheme = "dark";
        theme.name = "adw-gtk3-dark";
        iconTheme = {
          name = "breeze-dark";
          package = pkgs.kdePackages.breeze-icons;
        };
        font = {
          name = "Noto Sans";
          size = 10;
        };
        gtk3.extraConfig = {
          gtk-decoration-layout = "icon:minimize,maximize,close";
          gtk-modules = "colorreload-gtk-module";
          gtk-xft-dpi = 98304;
        };
      };
    };
}
