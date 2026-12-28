{
  inputs,
  pkgs,
  config,
  ...
}:
{
  imports = [
    inputs.noctalia.homeModules.default
    ./modules/home/hyprland
    ./modules/home/noctalia
  ];
  home.stateVersion = "26.05";

  # Assemble Hyprland config from fragments
  home.file.".config/hypr/hyprland.lua".text = builtins.concatStringsSep "\n" (
    map builtins.readFile (
      [
        ./hyprland/autostart.lua
        ./hyprland/appearance.lua
      ]
      ++ config.my.hyprland.hostConfigFiles
      ++ [
        ./hyprland/window-rules.lua
        ./hyprland/keybinds-noctalia.lua
        ./hyprland/keybinds-applications.lua
        ./hyprland/keybinds-windows.lua
        ./hyprland/keybinds-workspaces.lua
        ./hyprland/keybinds-media.lua
        ./hyprland/input.lua
        ./hyprland/cursor.lua
        ./hyprland/keybinds-screenshots.lua
      ]
    )
  );

  # Hyprcursor
  home.file.".local/share/icons/Future-Cyan-Hyprcursor_Theme".source =
    let
      hyprCursorRepo = pkgs.fetchgit {
        url = "https://gitlab.com/Pummelfisch/future-cyan-hyprcursor.git";
        rev = "cf4126d17f4520aceb688d8a60daca4a1f0b9e80";
        hash = "sha256-a7LdP2VH0UlMPwW9vbBolOuPQMJa0WNpmJfLLv3JZ4g=";
      };
    in
    pkgs.runCommand "hypr-cursor-cyan" { } ''
      ln -s ${hyprCursorRepo}/Future-Cyan-Hyprcursor_Theme $out
    '';

  # Noctalia Shell
  programs.noctalia =
    let
      baseSettings = builtins.fromTOML (builtins.readFile ./noctalia-base.toml);
    in
    {
      enable = true;
      settings = baseSettings // {
        shell = baseSettings.shell // {
          session = baseSettings.shell.session // {
            actions = baseSettings.shell.session.actions ++ config.my.noctalia.sessionActions;
          };
        };
      };
    };

  # Keep GUI-managed overrides writable and versioned in this repo
  home.file.".local/state/noctalia/settings.toml" = {
    source = config.lib.file.mkOutOfStoreSymlink "${config.home.homeDirectory}/nixos/noctalia-gui-overrides.toml";
    force = true;
  };

  gtk = {
    enable = true;
    theme = {
      name = "Adwaita-dark";
      package = pkgs.gnome-themes-extra;
    };
    iconTheme = {
      name = "Adwaita";
      package = pkgs.adwaita-icon-theme;
    };
    gtk3.extraConfig = {
      gtk-application-prefer-dark-theme = 1;
    };
    gtk4.extraConfig = {
      gtk-application-prefer-dark-theme = 1;
    };
  };

  dconf.enable = true;
  # GTK4/libadwaita apps (most modern GNOME apps) also check this portal setting
  dconf.settings = {
    "org/gnome/desktop/interface" = {
      color-scheme = "prefer-dark";
      gtk-theme = "Adwaita-dark";
    };
  };

  # Set Firefox as default for HTML links, nomacs for images.
  # The image defaults matter: Noctalia's annotator desktop entry claims every
  # image type, so without an explicit default xdg-open resolves images to it
  # (a single-image overlay editor with no browsing). nomacs browses the
  # folder with the arrow keys out of the box (F11 fullscreen, T thumbnails,
  # Space slideshow); SVG/QOI/TGA go to swayimg, which nomacs cannot decode.
  xdg.mimeApps = {
    enable = true;
    defaultApplications = {
      "text/html" = "firefox.desktop";
      "x-scheme-handler/http" = "firefox.desktop";
      "x-scheme-handler/https" = "firefox.desktop";
      "x-scheme-handler/about" = "firefox.desktop";
      "x-scheme-handler/unknown" = "firefox.desktop";
      "image/avif" = "org.nomacs.ImageLounge.desktop";
      "image/bmp" = "org.nomacs.ImageLounge.desktop";
      "image/gif" = "org.nomacs.ImageLounge.desktop";
      "image/heic" = "org.nomacs.ImageLounge.desktop";
      "image/heif" = "org.nomacs.ImageLounge.desktop";
      "image/jpeg" = "org.nomacs.ImageLounge.desktop";
      "image/jxl" = "org.nomacs.ImageLounge.desktop";
      "image/png" = "org.nomacs.ImageLounge.desktop";
      "image/tiff" = "org.nomacs.ImageLounge.desktop";
      "image/webp" = "org.nomacs.ImageLounge.desktop";
      "image/vnd.microsoft.icon" = "org.nomacs.ImageLounge.desktop";
      "image/x-ico" = "org.nomacs.ImageLounge.desktop";
      "image/x-portable-anymap" = "org.nomacs.ImageLounge.desktop";
      "image/x-portable-bitmap" = "org.nomacs.ImageLounge.desktop";
      "image/x-portable-graymap" = "org.nomacs.ImageLounge.desktop";
      "image/x-portable-pixmap" = "org.nomacs.ImageLounge.desktop";
      "image/qoi" = "swayimg.desktop";
      "image/svg+xml" = "swayimg.desktop";
      "image/x-tga" = "swayimg.desktop";
    };
  };
}
