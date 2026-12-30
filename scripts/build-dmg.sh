#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Discount Boise Scrubber"
BUILD_SCRIPT="$ROOT/scripts/build-mac-app.sh"
APP="$ROOT/build/mac/$APP_NAME.app"
DIST_DIR="$ROOT/dist"
DMG="$DIST_DIR/$APP_NAME.dmg"
STAGE="$DIST_DIR/dmg-stage"

"$BUILD_SCRIPT"

echo "[dmg] Staging drag-to-Applications layout..."
rm -rf "$STAGE" "$DMG"
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/$APP_NAME.app"
ln -s /Applications "$STAGE/Applications"

cat > "$STAGE/Read Me.txt" <<'TXT'
Discount Boise Scrubber

1. Drag "Discount Boise Scrubber.app" into the Applications folder.
2. Open it from Applications. Right-click -> Open the first time if macOS asks
   (the app is ad-hoc signed, not notarized).
3. Click Sign In and sign in to the warehouse Facebook account; close the
   browser window when done.
4. Turn on Night Mode in Control Room -> Control. Approve "Discount Boise
   Scrubber" once as a Mac in the Companion's Admin -> Devices.
5. Keep the Mac plugged in, awake and logged in.

Updates: the app keeps its live source in
~/Library/Application Support/Discount Boise Scrubber/project and a background
updater checks github.com/Dayzix/discount-boise-scrubber every few minutes.
Pushing a tested change to main updates the Scraper logic automatically; Swift
UI changes need a newer DMG.
TXT

echo "[dmg] Creating DMG..."
hdiutil create -volname "$APP_NAME" -srcfolder "$STAGE" -ov -fs HFS+ -format UDZO "$DMG" >/dev/null
rm -rf "$STAGE"

if [[ -d "$HOME/Desktop" ]]; then
  cp "$DMG" "$HOME/Desktop/$APP_NAME.dmg"
fi

echo ""
echo "DMG: $DMG"
if [[ -f "$HOME/Desktop/$APP_NAME.dmg" ]]; then
  echo "Desktop copy: $HOME/Desktop/$APP_NAME.dmg"
fi
du -sh "$DMG"
