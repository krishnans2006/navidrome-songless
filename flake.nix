{
  description = "Navidrome Songless development shell";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs = inputs:
  let
    inherit (inputs.nixpkgs) lib;

    supportedSystems = [
      "x86_64-linux"
      "aarch64-linux"
      "x86_64-darwin"
      "aarch64-darwin"
    ];
    forEachSupportedSystem = f: lib.genAttrs supportedSystems (
      system: f {
        pkgs = import inputs.nixpkgs { inherit system; };
      }
    );
  in
  {
    devShells = forEachSupportedSystem (
      { pkgs }: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_24
            pnpm
            #
          ];
        };
      }
    );
  };
}
