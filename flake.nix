{


  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # Stable release tag, not a rev: reproducible, matches the release the cache
    # holds, and `nix flake update` cannot jump onto the rolling main branch.
    # Bump the tag by hand when a new release is wanted.
    noctalia = {
      url = "github:noctalia-dev/noctalia/v5.6.0";
    };
    # Must follow the root nixpkgs: that is what keeps Hyprland's graphics stack
    # (aquamarine/libgbm/mesa) on the same revision as the system's Mesa driver,
    # so aquamarine cannot fail to create a gbm device. The price is a local
    # Hyprland + aquamarine build on every nixpkgs bump.
    hyprland = {
      url = "github:hyprwm/Hyprland";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    nix-gaming = {
      url = "github:fufexan/nix-gaming";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # GDB plugin for binary exploitation.
    pwndbg = {
      url = "github:pwndbg/pwndbg";
    };
  };

  outputs =
    inputs@{ nixpkgs, home-manager, nix-gaming, ... }:
    let
      userName = "laughablehammer";
      mkHost =
        hostName:
        let
          hostPath = ./hosts + "/${hostName}";
        in
        nixpkgs.lib.nixosSystem {
          specialArgs = { inherit inputs hostName userName; };
          modules = [
            ./configuration.nix
            hostPath
            { networking.hostName = hostName; }
            home-manager.nixosModules.home-manager
            {
              home-manager.useGlobalPkgs = true;
              home-manager.useUserPackages = true;
              home-manager.extraSpecialArgs = { inherit inputs hostName userName; };
              home-manager.users.${userName} = {
                imports = [
                  ./home.nix
                  (hostPath + "/home.nix")
                ];
              };
            }
          ];
        };
    in
    {
      packages.x86_64-linux = {
        inherit (nix-gaming.packages.x86_64-linux) rocket-league;
      };

      nixosConfigurations = {
        hammernix = mkHost "hammernix";
      };
    };
}
