#!/usr/bin/env bash
# "tauri android build", tried again only when a download server was busy: Maven Central now and then answers GitHub's
# machines with "too many requests". Any other mistake stops at once.
set -u
for wait in 60 180 0; do
  npx tauri android build --ci --config numbers.json "$@" 2>&1 | tee build.log
  code=${PIPESTATUS[0]}
  [ "$code" = 0 ] && exit 0
  if [ "$wait" = 0 ] || ! grep -qE 'status code (429|50[0-9])|Too Many Requests' build.log; then exit "$code"; fi
  echo "::warning::A download server was busy. Trying again in $wait seconds."
  sleep "$wait"
done
