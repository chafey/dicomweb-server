# save this as default.nix
{ pkgs ? import <nixpkgs> {}}:

pkgs.mkShell {
  packages = [
    pkgs.nodejs_24
    pkgs.http-server
    pkgs.zip
    pkgs.tree
  ];
}
