#!/bin/bash
# Builds the menu bar app Aretuza.Code for macOS into dist/Aretuza.Code.app, from macos/ (docs/macos-app.md).
#
#   scripts/build-macos-app.sh
#       Signs the app ad hoc, for this Mac only. Nothing leaves the Mac.
#
#   ARETUZA_SIGN_IDENTITY="Developer ID Application: Widal, Inc. (TEAMID)" \
#   ARETUZA_NOTARY_PROFILE=aretuza-notary scripts/build-macos-app.sh
#       Signs with that Developer ID and the hardened runtime, sends the app to Apple to be notarized, staples
#       the ticket to it, and writes dist/Aretuza.Code.zip to hand out. Instead of a keychain profile made with
#       `xcrun notarytool store-credentials`, an App Store Connect API key works too: ARETUZA_NOTARY_KEY (the
#       .p8 file), ARETUZA_NOTARY_KEY_ID and ARETUZA_NOTARY_ISSUER. Without either, the app is signed but not
#       notarized.
#
#   ARETUZA_UNIVERSAL=1 builds for Apple silicon and Intel Macs in one app. Without it, for this Mac's kind.
#
# Needs macOS, Swift 6 (Xcode or its command line tools) and Node 22, which makes the icon from src/ui/logo.js.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/Aretuza.Code.app"
IDENTITY="${ARETUZA_SIGN_IDENTITY:-}"

[ "$(uname)" = Darwin ] || { echo "The app is for macOS: build it on a Mac." >&2; exit 1; }
command -v swift >/dev/null || { echo "Swift is missing: install Xcode or its command line tools (xcode-select --install)." >&2; exit 1; }
command -v node >/dev/null || { echo "Node is missing: it makes the app's icon. Install Node 22 or newer." >&2; exit 1; }

VERSION="$(node -p "require('$ROOT/package.json').version")"
ARCHS=()
[ "${ARETUZA_UNIVERSAL:-}" = 1 ] && ARCHS=(--arch arm64 --arch x86_64)

echo "Building Aretuza.Code $VERSION"
swift build -c release --package-path "$ROOT/macos" ${ARCHS[@]+"${ARCHS[@]}"}
BIN="$(swift build -c release --package-path "$ROOT/macos" ${ARCHS[@]+"${ARCHS[@]}"} --show-bin-path)/AretuzaCode"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/AretuzaCode"

PLIST="$APP/Contents/Info.plist"
cp "$ROOT/macos/Info.plist" "$PLIST"
plutil -replace CFBundleShortVersionString -string "$VERSION" "$PLIST"
plutil -replace CFBundleVersion -string "$VERSION" "$PLIST"
if [ -z "$IDENTITY" ]; then
  # A build for this Mac knows its checkout, so it can start the board from it when no aretuza command is installed.
  plutil -replace AretuzaCheckout -string "$ROOT" "$PLIST"
else
  # A build to hand out names no folder of the Mac it was built on.
  plutil -remove AretuzaCheckout "$PLIST"
fi
plutil -lint -s "$PLIST"

# The app icon, from the same pixel mark as the board's logo.
ICONS="$(mktemp -d)"
trap 'rm -rf "$ICONS"' EXIT
node "$ROOT/scripts/macos-assets.mjs" --iconset "$ICONS/AppIcon.iconset" >/dev/null
iconutil -c icns -o "$APP/Contents/Resources/AppIcon.icns" "$ICONS/AppIcon.iconset"

if [ -z "$IDENTITY" ]; then
  codesign --force --sign - --timestamp=none "$APP"
  codesign --verify --strict "$APP"
  echo "Built $APP, signed ad hoc for this Mac."
  echo "Open it with: open \"$APP\""
  exit 0
fi

codesign --force --options runtime --timestamp --entitlements "$ROOT/macos/AretuzaCode.entitlements" --sign "$IDENTITY" "$APP"
codesign --verify --strict --verbose=2 "$APP"
echo "Signed $APP with $IDENTITY."

ZIP="$ROOT/dist/Aretuza.Code.zip"
NOTARY=()
if [ -n "${ARETUZA_NOTARY_PROFILE:-}" ]; then
  NOTARY=(--keychain-profile "$ARETUZA_NOTARY_PROFILE")
elif [ -n "${ARETUZA_NOTARY_KEY:-}" ] && [ -n "${ARETUZA_NOTARY_KEY_ID:-}" ] && [ -n "${ARETUZA_NOTARY_ISSUER:-}" ]; then
  NOTARY=(--key "$ARETUZA_NOTARY_KEY" --key-id "$ARETUZA_NOTARY_KEY_ID" --issuer "$ARETUZA_NOTARY_ISSUER")
fi
if [ ${#NOTARY[@]} -eq 0 ]; then
  ditto -c -k --keepParent "$APP" "$ZIP"
  echo "Not notarized: set ARETUZA_NOTARY_PROFILE, or the three ARETUZA_NOTARY_KEY settings. Without it, macOS warns before it opens the app on another Mac."
  exit 0
fi

# Apple checks the app and gives a ticket; the ticket is stapled to the app, so it opens without a connection.
ditto -c -k --keepParent "$APP" "$ZIP"
xcrun notarytool submit "$ZIP" "${NOTARY[@]}" --wait
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
spctl --assess --type execute --verbose=2 "$APP"
rm -f "$ZIP"
ditto -c -k --keepParent "$APP" "$ZIP"
echo "Notarized and stapled. To hand out: $ZIP"
