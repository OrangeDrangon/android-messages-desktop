{ pkgs, lib, config, inputs, ... }:

{
  packages = [
    pkgs.git
    pkgs.nixd
    pkgs.electron_45
    pkgs.p7zip
  ];

  languages.nix.enable = true;

  languages.javascript.enable = true;
  languages.javascript.pnpm.enable = true;
  languages.javascript.pnpm.install.enable = true;

  git-hooks.hooks = {
    oxlint = {
      enable = true;
      settings.binPath = "./node_modules/.bin/oxlint";
      files = "\\.(ts|tsx|js|mjs|cjs)$";
      types_or = lib.mkForce [ ];
    };
    oxfmt = {
      enable = true;
      settings = {
        binPath = "./node_modules/.bin/oxfmt";
        mode = "check";
      };
      files = "\\.(ts|tsx|js|mjs|cjs|json|md|ya?ml)$";
      excludes = [
        "CHANGELOG\\.md"
        "pnpm-lock\\.yaml"
        "devenv\\.lock"
        "flatpak/generated-sources\\.json"
      ];
      types_or = lib.mkForce [ ];
    };
  };

  env.ELECTRON_OVERRIDE_DIST_PATH = "${pkgs.electron_45}/bin/";
  env.ELECTRON_BUILDER_7ZIP_PATH = "${pkgs.p7zip}/bin/7za";
}
