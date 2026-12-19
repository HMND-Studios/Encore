#!/bin/bash
# Package a direct-download build without changing the personal Encore.app.
set -euo pipefail
cd "$(dirname "$0")"
root="$PWD"
profile="${ENCORE_NOTARY_PROFILE:-Encore-Notary}"
mode="${1:---release}"
fail() { printf '%s\n' "$*" >&2; exit 1; }

case "$mode" in
  --setup) exec xcrun notarytool store-credentials "$profile" ;;
  --check|--preflight|--release) ;;
  *) fail "Usage: ./release.sh [--check | --preflight | --setup | --release]" ;;
esac
[[ $# -le 1 ]] || fail "Use one option at a time."
[[ "$(uname -m)" == arm64 ]] || fail "Build on an Apple silicon Mac outside Rosetta."
[[ -x node_modules/.bin/esbuild ]] || fail "Run npm ci first."
for tool in notarytool stapler; do
  xcrun --find "$tool" >/dev/null || fail "Select a current Xcode with $tool."
done

if [[ "$mode" != --check ]]; then
  # Accept only valid signing identities with a private key. Avoid choosing a
  # different team silently. Never inherit ENCORE_SIGN_ID from development.
  identities="$(security find-identity -v -p codesigning | awk '/"Developer ID Application:/ {print $2}')"
  [[ -n "$identities" ]] || fail "No Developer ID Application identity. Create or import it in Xcode → Settings → Accounts → Manage Certificates. See docs/releasing.md."
  sign_id="${ENCORE_DEVELOPER_ID:-$identities}"
  [[ "$sign_id" =~ ^[[:xdigit:]]{40}$ ]] && grep -Fxq "$sign_id" <<< "$identities" ||
    fail "Set ENCORE_DEVELOPER_ID to one valid Developer ID Application SHA-1 from security find-identity -v -p codesigning."
  xcrun notarytool history --keychain-profile "$profile" >/dev/null ||
    fail "Cannot validate the notary profile. Check connectivity or run ./release.sh --setup."
  echo "Developer ID Application and notarization access verified."
  if [[ "$mode" == --preflight ]]; then exit 0; fi
  sign_mode=distribution
else
  echo "Local packaging test only. No upload or distributable output."
  sign_mode=check
  sign_id=-
fi

work="$(mktemp -d "$root/.encore-release.XXXXXXXX")"
mount="$work/mount"
mounted=false
cleanup() {
  if [[ "$mounted" == true ]] || mount | grep -Fq " on $mount ("; then
    hdiutil detach "$mount" -quiet || {
      echo "Disk still mounted. Preserved $work for safe cleanup." >&2
      return 1
    }
  fi
  rm -r "$work"
}
trap cleanup EXIT
payload="$work/contents"
app="$payload/Encore.app"
image="$work/Encore.dmg"
mkdir "$payload" "$mount"
ENCORE_SIGN_MODE="$sign_mode" ENCORE_SIGN_ID="$sign_id" ENCORE_OUTPUT_DIR="$payload" ./build.sh
info="$app/Contents/Info.plist"
version="$(plutil -extract CFBundleShortVersionString raw "$info")"
build="$(plutil -extract CFBundleVersion raw "$info")"
name="Encore-$version-$build-arm64.dmg"
if [[ "$mode" != --check && -e "$root/dist/$name" ]]; then
  fail "dist/$name already exists. Archive it or increment the build before submitting again."
fi
ln -s /Applications "$payload/Applications"
cp docs/Play-Encore.txt "$payload/Start Here.txt"
hdiutil create -quiet -volname Encore -srcfolder "$payload" -fs HFS+ -format UDZO "$image"

if [[ "$mode" != --check ]]; then
  codesign --sign "$sign_id" --timestamp --identifier com.hmndstudios.encore.dmg "$image"
  codesign --verify --strict "$image"
  echo "Submitting the signed disk image to Apple for notarization."
  result="$work/notary.plist"
  xcrun notarytool submit "$image" --keychain-profile "$profile" --wait --output-format plist > "$result" ||
    fail "Notary request failed. Check xcrun notarytool history --keychain-profile '$profile'."
  submission="$(plutil -extract id raw "$result")"
  status="$(plutil -extract status raw "$result")"
  echo "Notarization $submission · $status"
  [[ "$status" == Accepted ]] ||
    fail "Review xcrun notarytool log $submission --keychain-profile '$profile'."
  xcrun stapler staple "$image"
  xcrun stapler validate "$image"
  codesign --verify --strict "$image"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$image"
fi

hdiutil verify -quiet "$image"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$mount" "$image"
mounted=true
installed="$mount/Encore.app"
[[ "$(readlink "$mount/Applications")" == /Applications && -f "$mount/Start Here.txt" ]] ||
  fail "Missing installation shortcut or instructions."
[[ "$(plutil -extract CFBundleIdentifier raw "$installed/Contents/Info.plist")" == com.hmndstudios.encore ]] ||
  fail "Unexpected bundle ID."
resources="$installed/Contents/Resources"
for notice in LICENSE ASSETS.md; do
  cmp -s "$notice" "$resources/$notice" || fail "Missing or changed $notice."
done
cmp -s node_modules/three/LICENSE "$resources/Three-LICENSE.txt" ||
  fail "Missing or changed Three.js license."
lipo "$installed/Contents/MacOS/Encore" -verify_arch arm64
codesign --verify --deep --strict "$installed"
details="$(codesign -dv --verbose=4 "$installed" 2>&1)"
grep -q 'flags=.*runtime' <<< "$details" || fail "Missing Hardened Runtime."
if [[ "$mode" != --check ]]; then
  spctl --assess --type execute --verbose=2 "$installed"
fi
hdiutil detach -quiet "$mount"
mounted=false
if [[ "$mode" == --check ]]; then
  echo "Local DMG passed integrity, mount, app identity, architecture and hardened signing checks."
  exit 0
fi
mkdir -p "$root/dist"
# Publish only a verified artifact and never replace a previous release.
ln "$image" "$root/dist/$name"
(cd "$root/dist" && shasum -a 256 "$name" > "$name.sha256")
echo "Ready to share: $root/dist/$name"
