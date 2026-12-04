# Flatpak Packaging

This directory contains the Flatpak manifest, AppStream metadata, desktop entry,
and screenshots for `io.github.OrangeDrangon.android-messages-desktop`.

`flatpak/generated-sources.json` is intentionally gitignored and generated on
demand (locally and in CI/release workflows) so Renovate dependency PRs stay
conflict-free.

## Prerequisites (Local Builds)

Install the Freedesktop 26.08 runtime, SDK, Electron BaseApp, and Node.js 24 SDK
extension:

```bash
flatpak install --user flathub \
  org.freedesktop.Platform//26.08 \
  org.freedesktop.Sdk//26.08 \
  org.electronjs.Electron2.BaseApp//26.08 \
  org.freedesktop.Sdk.Extension.node24//26.08
```

## Generating Sources & Building Locally

Generate `flatpak/generated-sources.json` from `pnpm-lock.yaml` (requires
[`uv`](https://docs.astral.sh/uv/)):

```bash
pnpm run flatpak:sources
```

Build and install locally:

```bash
cd flatpak
flatpak-builder --force-clean --user --install-deps-from=flathub --install \
  --repo=repo build-dir io.github.OrangeDrangon.android-messages-desktop.yml
```

Run the installed Flatpak:

```bash
flatpak run io.github.OrangeDrangon.android-messages-desktop
```

## Validation

Validate the AppStream metainfo and desktop entry:

```bash
desktop-file-validate flatpak/io.github.OrangeDrangon.android-messages-desktop.desktop
appstreamcli validate --pedantic --explain --no-net \
  flatpak/io.github.OrangeDrangon.android-messages-desktop.metainfo.xml
```

Run Flathub's linter on the manifest and built repo:

```bash
flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest \
  flatpak/io.github.OrangeDrangon.android-messages-desktop.yml
flatpak run --command=flatpak-builder-lint org.flatpak.Builder repo flatpak/repo
```

## Automated Release Workflow (This Repository)

Releases are driven by [Release Please](https://github.com/googleapis/release-please)
in `.github/workflows/release.yml`:

1. As Conventional Commits land on `master`, `release-please` maintains a single
   rolling Release PR updating `package.json`, `.release-please-manifest.json`,
   and `CHANGELOG.md`.
2. Whenever `release-please` creates or updates that PR—or whenever you manually
   edit `CHANGELOG.md` on a `release-please--*` PR branch—the `sync-metainfo`
   workflow (`.github/workflows/sync-metainfo.yml`) converts the latest 20
   releases from `CHANGELOG.md` into
   `flatpak/io.github.OrangeDrangon.android-messages-desktop.metainfo.xml`
   using `appstreamcli news-to-metainfo --limit=20` and commits it to the
   Release PR branch.
3. Merging the Release PR creates the immutable `vX.Y.Z` tag and a **Draft**
   GitHub Release.
4. `publish` builds and uploads all macOS, Windows, and Linux assets into the
   draft release.
5. Once all builds succeed, `finalize-release` publishes the GitHub Release
   (Flatpak distribution is handled by Flathub rather than standalone release
   bundles; `ci.yml` still verifies the Flatpak build on PRs and pushes to
   `master`).

> **Optional secret `RELEASE_TOKEN`:** If `master` requires `ci.yml` status
> checks on Release PRs, provide a PAT or GitHub App token in `RELEASE_TOKEN`
> so `release-please` and `sync-metainfo` pushes trigger `ci.yml`.

## Flathub Repository Update Workflow (Zero Extra Tokens)

Once `flathub/io.github.OrangeDrangon.android-messages-desktop` is created on
Flathub, keep `disable-external-data-checker: true` in `flathub.json` and add
the workflow below to `.github/workflows/update.yml` **in the Flathub repo**.

It uses only Flathub-allowlisted actions and the Flathub repo's built-in
`GITHUB_TOKEN` (no cross-repo PAT needed): it runs `flatpak-external-data-checker`
to update the upstream release archive and pnpm hashes, regenerates
`generated-sources.json` from that tag's `pnpm-lock.yaml`, and opens a PR.

```yaml
name: Check for updates

on:
  schedule:
    - cron: "0 14 * * 1" # Weekly (Mondays at 14:00 UTC)
  workflow_dispatch:

permissions:
  contents: read

jobs:
  update:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    if: github.repository_owner == 'flathub'
    permissions:
      contents: write
      pull-requests: write

    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1

      - name: Update manifest sources
        uses: docker://ghcr.io/flathub-infra/flatpak-external-data-checker:latest
        with:
          args: --update --edit-only io.github.OrangeDrangon.android-messages-desktop.yml

      - name: Regenerate Node sources when manifest changed
        run: |
          if git diff --quiet io.github.OrangeDrangon.android-messages-desktop.yml; then
            exit 0
          fi

          TAG="$(yq -r '.modules[0].sources[0].url' io.github.OrangeDrangon.android-messages-desktop.yml | sed -E 's|.*/tags/([^/]+)\.tar\.gz$|\1|')"
          curl -fsSL "https://raw.githubusercontent.com/OrangeDrangon/android-messages-desktop/${TAG}/pnpm-lock.yaml" -o /tmp/pnpm-lock.yaml
          pipx run --spec git+https://github.com/flatpak/flatpak-builder-tools.git#subdirectory=node \
            flatpak-node-generator pnpm /tmp/pnpm-lock.yaml \
            --pnpm-store-version v11 \
            --node-sdk-extension org.freedesktop.Sdk.Extension.node24//26.08 \
            -o generated-sources.json

      - name: Create pull request
        uses: peter-evans/create-pull-request@3ffccacd46053766916f087ce41d627c0b8cf2d1 # v8.1.3
        with:
          branch-suffix: random
          commit-message: Update application and Node sources
          title: Update application and Node sources
          body: Automated update from upstream GitHub release.
          delete-branch: true
          committer: github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>
          author: github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>
```
