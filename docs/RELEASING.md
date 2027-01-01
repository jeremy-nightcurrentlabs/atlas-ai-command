# How a version of Atlas comes out

One button, or one line. GitHub does the rest, and publishes nothing unless every check passes.

- **On GitHub:** open [New version](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/actions/workflows/new-version.yml), press "Run workflow" and choose the kind.
- **In a terminal:** `npm run release -- beta --push`, or `pnpm release beta --push`. It gives the version its number, commits and pushes to `main`. Without `--push` it only changes the files, so you can look first.

## The number

Atlas follows [semver.org](https://semver.org):

| Kind | When | From 0.1.0-beta.4 | From 0.1.0 |
| --- | --- | --- | --- |
| `beta` | To be tried by testers | 0.1.0-beta.5 | 0.1.1-beta.1 |
| `patch` | Only repairs | 0.1.0 | 0.1.1 |
| `minor` | New things, and everything old still works | 0.1.0 | 0.2.0 |
| `major` | Something old no longer works | 1.0.0 | 1.0.0 |

A number that was published is never used again. Someone on a finished version is not offered betas.

## The changelog

Everything under "Next" in [CHANGELOG.md](../CHANGELOG.md) becomes the notes of the version. When nothing is written there, the first line of every change since the last version is used instead. The page of the version also links to the full comparison.

## What GitHub does

The workflow is [installers.yml](../.github/workflows/installers.yml).

1. It checks that the number is new, and the same everywhere.
2. It runs all checks of [ci.yml](../.github/workflows/ci.yml) and all tests on Windows.
3. It builds Atlas for Windows, macOS and Linux, each on Intel or AMD (x64) and on arm64, then the `.rpm`, the files to unpack, the snap, the Flatpak and the npm package.
4. It installs each file on a clean computer of that kind. There it opens the window, checks every engine, asks a small model for an answer, tries a page in the closed room and presses the update button.
5. Only if all of that passed, it puts the files on a page that nobody sees yet, with their fingerprints and a signed note about where they were built. It publishes to npm, and then shows the page. Everything for computers is out now, about 45 minutes after the start. It renews the list for apt, and sends the snap to the store.
6. Then it builds and tries the phone apps, adds them to the same page and its fingerprints, and renews the list for F-Droid. That takes about 45 minutes more. The Android app goes on the page only when it is signed. An iPhone app without Apple's signature has `unsigned` in its name. When this step fails, the files for computers stay out, and "Re-run failed jobs" on the page of the run is enough.

When GitHub has no Mac free, [wait-for-computer.yml](../.github/workflows/wait-for-computer.yml) starts the waiting jobs again by itself, up to 7 times. A check that really failed stops the release.

The engines are pinned to exact files in [manifest.ts](../src/core/engines/manifest.ts). Those that nobody else publishes come from [engines.yml](../.github/workflows/engines.yml).

## What needs an account

Atlas comes out without any of these. Each one adds a part. The values go in the settings of the repository on GitHub, under [Secrets and variables, Actions](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/settings/secrets/actions). Never put them in a file, a chat or an issue.

### npm

`npx atlas-ai-command` works once the package is on npm.

1. Make an account on [npmjs.com](https://www.npmjs.com/signup), with two-factor sign-in.
2. For the first version: make a [granular access token](https://docs.npmjs.com/creating-and-viewing-access-tokens) for all packages, with "Read and write" and "Bypass two-factor authentication", that ends after 7 days. Save it as the secret `NPM_TOKEN`.
3. npm keeps the first version back. Approve it on npmjs.com, under Staged Packages in your account settings.
4. After the first version, GitHub can publish without any token. Do this shortly before the next version, because npm forgets it when it is not used within 2 days. On npm, open the settings of `atlas-ai-command` and add a "Trusted publisher" for GitHub Actions: user `jeremy-nightcurrentlabs`, repository `atlas-ai-command`, workflow `installers.yml`, and allow `npm publish`. Then delete the secret `NPM_TOKEN` on GitHub: it is not needed any more.

npm plans to stop direct publishing with such tokens in January 2027, so do step 4 before then.

### Mac

Without this, a Mac warns before it opens Atlas. It needs a paid membership of the [Apple Developer Program](https://developer.apple.com/programs/).

| Secret | What it holds |
| --- | --- |
| `MAC_CERTIFICATE_BASE64` | a "Developer ID Application" certificate with its key, saved as a `.p12` file: `base64 -i certificate.p12` |
| `MAC_CERTIFICATE_PASSWORD` | the password of that file |
| `APPLE_API_PRIVATE_KEY` | an App Store Connect key: everything in the `.p8` file. The iPhone app uses the same one |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` | the two numbers that belong to that key |

### Linux

[RELEASES-LINUX.md](RELEASES-LINUX.md) says how to make the key for apt (`APT_GPG_KEY`), and what the Snap Store asks for (`SNAPCRAFT_STORE_CREDENTIALS`, and the variable `PUBLISH_SNAP_STORE` with the value `true`).

### Phones

[mobile/README.md](../mobile/README.md) says it for TestFlight, Google Play and F-Droid.

### Windows

Windows warns about a Setup file that nobody signed. A certificate for that costs money each year. There is no part for it yet.
