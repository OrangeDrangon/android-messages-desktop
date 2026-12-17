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
  // Use the static Type-2 AppImage runtime to avoid requiring legacy libfuse2.
  toolsets: {
    appimage: "1.0.3",
  },
  linux: {
    target: [
      { target: "AppImage", arch: ["x64", "arm64"] },
      { target: "deb", arch: ["x64", "arm64"] },
      { target: "pacman", arch: ["x64", "arm64"] },
      { target: "rpm", arch: ["x64", "arm64"] },
      { target: "freebsd", arch: ["x64"] },
      { target: "zip", arch: ["x64", "arm64"] },
    ],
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
