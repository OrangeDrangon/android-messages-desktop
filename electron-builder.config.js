export default {
  appId: "pw.kmr.amd",
  artifactName: "${productName}-v${version}-${os}-${arch}.${ext}",
  productName: "Android Messages",
  copyright: "Copyright 2026 OrangeDrangon",
  files: [
    "app/**/*.js",
    "resources/tray/**/*",
    "resources/icons/{64x64,128x128,512x512}.png",
  ],
  directories: {
    buildResources: "resources",
    output: "dist",
  },
  publish: [
    {
      provider: "github",
      releaseType: "draft",
    },
  ],
  linux: {
    target: ["AppImage", "deb", "pacman", "rpm", "freebsd", "zip"],
    executableName: "AndroidMessages",
    category: "Network",
    desktop: {
      entry: {
        Name: "Android Messages Desktop",
      },
    },
  },
  win: {
    target: ["nsis", "portable", "zip"],
  },
  mac: {
    category: "public.app-category.social-networking",
    target: { target: "default", arch: "universal" },
    // Ad-hoc sign macOS releases when no Apple Developer certificate is
    // configured so notifications work under Electron 42+'s UNNotification API.
    identity: "-",
    hardenedRuntime: false,
    timestamp: "none",
    notarize: false,
  },
  portable: {
    artifactName: "${productName}-v${version}-${os}-${arch}.portable.${ext}",
  },
  nsis: {
    allowToChangeInstallationDirectory: true,
    oneClick: false,
  },
};
