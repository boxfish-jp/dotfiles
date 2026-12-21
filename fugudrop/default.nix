{ inputs, ... }:
{
  flake.nixosModules.fugudrop = _: {
    imports = [ inputs.fugudrop.nixosModules.default ];
  };
}
