{
  description = "EU AI Stack procurement explorer";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { self, nixpkgs }:
    let
      systems = [ "aarch64-darwin" "aarch64-linux" "x86_64-linux" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system:
        f (import nixpkgs { inherit system; }));
    in {
      devShells = forAll (pkgs: {
        default = pkgs.mkShellNoCC { packages = [ pkgs.nodejs_24 pkgs.python3 ]; };
      });
      packages = forAll (pkgs: {
        default = pkgs.writeShellApplication {
          name = "eu-ai-stack";
          runtimeInputs = [ pkgs.nodejs_24 ];
          text = ''
            if [[ -f procurement/serve.mjs ]]; then
              cd procurement
            elif [[ ! -f serve.mjs || ! -f web/data.json ]]; then
              echo "Run from the repository root or procurement/." >&2
              exit 1
            fi
            exec node serve.mjs
          '';
        };
      });
      apps = forAll (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/eu-ai-stack";
          meta.description = "Start the EU AI Stack procurement explorer";
        };
      });
    };
}
