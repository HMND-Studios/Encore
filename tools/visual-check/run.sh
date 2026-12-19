#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
output="${1:-web/dist/screens}"
work="$(mktemp -d "${TMPDIR:-/tmp}/encore-check.XXXXXXXX")"
trap 'rm -r "$work"' EXIT
mkdir -p "$output" "$work/web"
cp web/index.html web/src/*.css "$work/web/"
cp -R web/public/assets "$work/web/"
node_modules/.bin/esbuild web/src/main.js --bundle --format=esm --target=safari17 \
  --footer:js='window.game=app;' --outfile="$work/web/app.js"
swiftc -swift-version 5 -target "$(uname -m)-apple-macos15" -O \
  native/Sources/Encore/{Frame,StageLinkProtocol,StageLinkServer,Models,AudioAnalyzer,HouseScore,HouseRenderer,LocalTrackEngine,PlaybackSession,TrackArtwork,EncoreSchemeHandler,ConcertTicket}.swift \
  native/Tests/EncoreTests/ArtworkFixture.swift tools/visual-check/{ReviewAudio,StageLinkProbe,main}.swift -o "$work/check"
"$work/check" "$work/web" "$output" "${2:-}"
