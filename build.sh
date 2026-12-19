#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
OUTPUT_DIR="${ENCORE_OUTPUT_DIR:-$ROOT_DIR}"
mkdir -p "$OUTPUT_DIR"
STAGING="$(mktemp -d "$OUTPUT_DIR/.encore-build.XXXXXXXX")"
APP_DIR="$STAGING/Encore.app"
FINAL="$OUTPUT_DIR/Encore.app"

# Keep the previous signed app available until the new one verifies. If the
# final rename fails, put the old bundle back before removing our scratch data.
cleanup() {
  if [[ -d "$STAGING/previous.app" && ! -e "$FINAL" ]]; then
    mv "$STAGING/previous.app" "$FINAL" || return
  fi
  if [[ ! -d "$STAGING/previous.app" ]]; then
    rm -r "$STAGING"
  fi
}
trap cleanup EXIT
WEB_OUT="$APP_DIR/Contents/Resources/web"

echo "==> 1. Bundling Three.js & Encore web frontend..."
mkdir -p "$ROOT_DIR/web/dist"
"$ROOT_DIR/node_modules/.bin/esbuild" \
  "$ROOT_DIR/web/src/main.js" \
  --bundle \
  --format=esm \
  --outfile="$ROOT_DIR/web/dist/app.js" \
  --target=safari17 \
  --minify

echo "==> 2. Compiling native macOS Swift engine (release)..."
(cd "$ROOT_DIR/native" && swift build -c release)
BIN_PATH="$(cd "$ROOT_DIR/native" && swift build -c release --show-bin-path)/Encore"

echo "==> 3. Assembling Encore.app bundle..."
mkdir -p "$APP_DIR/Contents/MacOS" "$WEB_OUT/assets"

cp "$BIN_PATH" "$APP_DIR/Contents/MacOS/Encore"
chmod +x "$APP_DIR/Contents/MacOS/Encore"
cp "$ROOT_DIR/LICENSE" "$ROOT_DIR/ASSETS.md" "$APP_DIR/Contents/Resources/"
cp "$ROOT_DIR/node_modules/three/LICENSE" "$APP_DIR/Contents/Resources/Three-LICENSE.txt"

cp "$ROOT_DIR/web/index.html" "$WEB_OUT/index.html"
cp "$ROOT_DIR"/web/src/*.css "$WEB_OUT/"
cp "$ROOT_DIR/web/dist/app.js" "$WEB_OUT/app.js"
# Garage and Club use clean wall plates. Their source art stays out of the bundle.
for asset in "$ROOT_DIR"/web/public/assets/*; do
  case "${asset##*/}" in
    venue-garage.png|venue-club.png) continue ;;
  esac
  cp "$asset" "$WEB_OUT/assets/"
done

# Generate macOS .icns app icon from Codex emblem
ICONSET_DIR="$STAGING/Encore.iconset"
if command -v sips >/dev/null && command -v iconutil >/dev/null && [ -f "$ROOT_DIR/web/public/assets/star-emblem.png" ]; then
  mkdir -p "$ICONSET_DIR"
  SRC_ICON="$ROOT_DIR/web/public/assets/star-emblem.png"
  for sz in 16 32 128 256 512; do
    sips -z $sz $sz "$SRC_ICON" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
    dbl=$((sz * 2))
    sips -z $dbl $dbl "$SRC_ICON" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET_DIR" -o "$APP_DIR/Contents/Resources/AppIcon.icns" >/dev/null
fi

cat <<'PLIST' > "$APP_DIR/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>Encore</string>
    <key>CFBundleDocumentTypes</key>
    <array>
        <dict>
            <key>CFBundleTypeName</key><string>Audio Track</string>
            <key>CFBundleTypeRole</key><string>Viewer</string>
            <key>LSHandlerRank</key><string>Alternate</string>
            <key>LSItemContentTypes</key>
            <array>
                <string>public.mp3</string>
                <string>public.mpeg-4-audio</string>
                <string>com.apple.m4a-audio</string>
                <string>com.microsoft.waveform-audio</string>
                <string>public.aiff-audio</string>
                <string>org.xiph.flac</string>
                <string>public.aac-audio</string>
                <string>com.apple.coreaudio-format</string>
            </array>
        </dict>
    </array>
    <key>CFBundleExecutable</key>
    <string>Encore</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>com.hmndstudios.encore</string>
    <key>CFBundleURLTypes</key>
    <array>
        <dict>
            <key>CFBundleURLName</key>
            <string>com.hmndstudios.encore.challenge</string>
            <key>CFBundleURLSchemes</key>
            <array><string>encore</string></array>
        </dict>
    </array>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>Encore</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>2.1.0</string>
    <key>CFBundleVersion</key>
    <string>4</string>
    <key>LSMinimumSystemVersion</key>
    <string>15.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSLocalNetworkUsageDescription</key>
    <string>Connect a nearby iPhone to play Encore with Stage Link.</string>
    <key>NSBonjourServices</key>
    <array><string>_encore-stage._tcp</string></array>
    <key>NSAudioCaptureUsageDescription</key>
    <string>Encore captures audio from your selected app or all Mac audio to generate notes and play synchronized sound.</string>
    <key>NSMicrophoneUsageDescription</key>
    <string>Encore uses macOS audio capture to sync guitar notes with live music playing on your Mac.</string>
    <key>NSAppleEventsUsageDescription</key>
    <string>Encore reads song titles, album artwork and playlists and controls playback for your selected Music or Spotify session.</string>
    <key>NSAppleMusicUsageDescription</key>
    <string>Encore connects to your Apple Music playlists and Now Playing track to build a personalized World Tour Campaign.</string>
    <key>NSSupportsAutomaticGraphicsSwitching</key>
    <false/>
</dict>
</plist>
PLIST

ENTITLEMENTS_PATH="$ROOT_DIR/native/Encore.entitlements"
SIGN_ID="${ENCORE_SIGN_ID:-}"
SIGN_OPTIONS=(--force --entitlements "$ENTITLEMENTS_PATH")
case "${ENCORE_SIGN_MODE:-development}" in
  development) ;;
  check) SIGN_ID="-"; SIGN_OPTIONS+=(--options runtime --timestamp=none) ;;
  distribution)
    if [[ -z "$SIGN_ID" || "$SIGN_ID" == "-" ]]; then
      echo "Distribution requires a Developer ID Application identity. Use ./release.sh." >&2
      exit 1
    fi
    SIGN_OPTIONS+=(--options runtime --timestamp)
    ;;
  *) echo "Unknown signing mode" >&2; exit 1 ;;
esac
if [[ -z "$SIGN_ID" ]]; then
  SIGN_ID="$(security find-identity -v -p codesigning | awk -F'"' '/Apple Development:/ && !id {id=$2} END {print id}')"
fi
if [[ -z "$SIGN_ID" || "$SIGN_ID" == "-" ]]; then
  echo "==> 4. Signing locally without a development identity..."
  SIGN_ID="-"
else
  echo "==> 4. Signing with the configured identity..."
fi
codesign "${SIGN_OPTIONS[@]}" --sign "$SIGN_ID" "$APP_DIR"
codesign --verify --deep --strict "$APP_DIR"
if [[ "${ENCORE_SIGN_MODE:-}" == distribution ]]; then
  DETAILS="$(codesign -dv --verbose=4 "$APP_DIR" 2>&1)"
  grep -q '^Authority=Developer ID Application:' <<< "$DETAILS" &&
    grep -q '^Timestamp=' <<< "$DETAILS" &&
    grep -q 'flags=.*runtime' <<< "$DETAILS" || {
      echo "Expected a timestamped, hardened Developer ID Application signature." >&2
      exit 1
    }
fi

if [[ -e "$FINAL" ]]; then
  [[ -d "$FINAL" && ! -L "$FINAL" && -x "$FINAL/Contents/MacOS/Encore" ]] || {
    echo "Unexpected output at $FINAL. Choose another ENCORE_OUTPUT_DIR." >&2
    exit 1
  }
  mv "$FINAL" "$STAGING/previous.app"
fi
mv "$APP_DIR" "$FINAL"
if [[ -d "$STAGING/previous.app" ]]; then
  rm -r "$STAGING/previous.app"
fi
echo "==> Done! Ready to launch: open \"$FINAL\""
