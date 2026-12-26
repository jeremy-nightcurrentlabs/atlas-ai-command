#!/usr/bin/env bash
# Makes the owner's own list for F-Droid: whoever adds its address to the F-Droid app gets Atlas and its updates from there.
# It holds the signed .apk files of the releases, and is signed with a key of its own. The website carries it.
#   FDROID_KEYSTORE_BASE64=… FDROID_KEYSTORE_PASSWORD=… make-list.sh <folder with .apk files> <new folder>
# Needs apksigner (sudo apt-get install apksigner) and fdroidserver: python3 -m venv fd && fd/bin/pip install --require-hashes -r requirements.txt
# The fdroidserver of Ubuntu 24.04 is too old for the app.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd) apks=$(cd "$1" && pwd) id=com.atlasaicommand.mobile
[ ! -e "$2" ] || { echo "$2 is there already. Name a new folder" >&2; exit 1; }
: "${FDROID_KEYSTORE_BASE64:?}" "${FDROID_KEYSTORE_PASSWORD:?}"
mkdir -p "$2"; to=$(cd "$2" && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; umask 077
mkdir -p "$work/repo" "$work/metadata"; cp "$apks"/*.apk "$work/repo/"
printf '%s' "$FDROID_KEYSTORE_BASE64" | base64 -d > "$work/keystore.p12"
cp "$here/../../src/ui/brand/app-icon-512.png" "$work/icon.png"
# What the app says about itself is the same as at F-Droid. How it is built is of no use here.
sed -e '/^#/d' -e '/^RepoType:/,$d' "$here/$id.yml" > "$work/metadata/$id.yml"
sed -n 's/^code=/CurrentVersionCode: /p' "$here/version.txt" >> "$work/metadata/$id.yml"
cp -R "$here/../fastlane/metadata/android" "$work/metadata/$id"
cat > "$work/config.yml" <<'END'
repo_url: https://atlasaicommand.com/fdroid/repo
repo_name: Atlas AI Command
repo_icon: icon.png
repo_description: The Android app of Atlas AI Command, from the people who make it. Nothing in it comes from Google.
archive_older: 0
keystore: keystore.p12
repo_keyalias: atlas-fdroid
keystorepass: {env: FDROID_KEYSTORE_PASSWORD}
keypass: {env: FDROID_KEYSTORE_PASSWORD}
END
cd "$work"; fdroid update
# Every version has to be signed by the same key, or a phone refuses the update.
for f in repo/*.apk; do apksigner verify --print-certs "$f" | sed -n 's/.*certificate SHA-256 digest: //p' | head -1; done | sort -u > keys
[ "$(wc -l < keys)" = 1 ] || { echo "These .apk files are not all signed with the same key" >&2; exit 1; }
for f in entry.jar entry.json index-v1.jar index-v2.json; do [ -s "repo/$f" ] || { echo "$f was not made" >&2; exit 1; }; done
grep -qF "$(cat "$here/../fastlane/metadata/android/en-US/short_description.txt")" repo/index-v2.json || { echo "The words about the app are not on the list" >&2; exit 1; }
for f in repo/*.apk; do grep -qF "${f#repo}" repo/index-v2.json || { echo "$f is not on the list" >&2; exit 1; }; done
keytool -list -v -keystore keystore.p12 -storepass:env FDROID_KEYSTORE_PASSWORD -alias atlas-fdroid 2> /dev/null | sed -n 's/.*SHA256: //p' | head -1 | tr -d ':' > repo/fingerprint.txt
grep -qE '^[0-9A-F]{64}$' repo/fingerprint.txt
rm -rf repo/status; cp -R repo "$to/"; chmod -R u=rwX,go=rX "$to"
echo "The list is in $to/repo: https://atlasaicommand.com/fdroid/repo?fingerprint=$(cat repo/fingerprint.txt)"
