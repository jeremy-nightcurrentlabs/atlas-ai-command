#!/usr/bin/env bash
# The exact tools the Android app is given out with, on a computer of GitHub. F-Droid builds the app again from the source, and
# takes over our signature only when its file is the same to the last byte. So these numbers and paths are the same as in
# ../fdroid/com.atlasaicommand.mobile.yml (test/mobile.test.ts looks), and .github/workflows/fdroid.yml compares the two files.
set -euo pipefail
rust=1.97.1 ndk=27.0.12077973 java=${JAVA_HOME_21_X64:?}
here=$(cd "$(dirname "$0")/.." && pwd)
rustup toolchain install "$rust" --profile minimal --target aarch64-linux-android,armv7-linux-androideabi,x86_64-linux-android
rustup default "$rust"
manager=$(ls -d "$ANDROID_HOME"/cmdline-tools/*/bin/sdkmanager | sort -V | tail -1)
[ -d "$ANDROID_HOME/ndk/$ndk" ] || { yes || true; } | "$manager" "ndk;$ndk" > /dev/null
[ -f "$ANDROID_HOME/ndk/$ndk/source.properties" ]
{
  echo "JAVA_HOME=$java"
  echo "NDK_HOME=$ANDROID_HOME/ndk/$ndk"
  echo "RUSTFLAGS=--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$here=/build"
} >> "$GITHUB_ENV"
