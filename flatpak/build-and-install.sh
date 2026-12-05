#!/usr/bin/env bash

set -euo pipefail

pnpm install --offline --frozen-lockfile --trust-lockfile
pnpm run build
unzip -q flatpak-node/cache/electron/electron-*.zip -d electron-dist

. flatpak-node/electron-builder-arch-args.sh
pnpm exec electron-builder --linux dir $ELECTRON_BUILDER_ARCH_ARGS \
  --config electron-builder.config.js \
  -c.electronDist=electron-dist \
  -c.extraMetadata.desktopName="${FLATPAK_ID}.desktop" \
  --publish never

cp -r dist/linux*-unpacked "${FLATPAK_DEST}/main"
rm -f "${FLATPAK_DEST}/main/resources/app-update.yml"
install -Dm755 run.sh "${FLATPAK_DEST}/bin/android-messages-desktop"
install -Dm644 "flatpak/${FLATPAK_ID}.desktop" "${FLATPAK_DEST}/share/applications/${FLATPAK_ID}.desktop"
install -Dm644 "flatpak/${FLATPAK_ID}.metainfo.xml" "${FLATPAK_DEST}/share/metainfo/${FLATPAK_ID}.metainfo.xml"
install -Dm644 resources/blue_icon.svg "${FLATPAK_DEST}/share/icons/hicolor/scalable/apps/${FLATPAK_ID}.svg"
