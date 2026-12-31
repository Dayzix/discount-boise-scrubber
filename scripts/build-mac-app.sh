#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Discount Boise Scrubber"
EXECUTABLE="DiscountBoiseScrubber"
BUNDLE_ID="com.discountboise.scrubber"
VERSION="1.3.0"
BUILD_DIR="$ROOT/build/mac"
APP="$BUILD_DIR/$APP_NAME.app"
DIST_DIR="$ROOT/dist"
NODE_BIN="$(command -v node)"
PLAYWRIGHT_ROOT="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}"
CHROMIUM_SRC="$(find "$PLAYWRIGHT_ROOT" -maxdepth 1 -type d -name 'chromium-*' 2>/dev/null | sort | tail -1)"

if [[ ! -x "$NODE_BIN" ]]; then
  echo "Node binary not found in PATH." >&2
  exit 1
fi
if [[ -z "${CHROMIUM_SRC:-}" || ! -d "$CHROMIUM_SRC" ]]; then
  echo "Playwright Chromium not found in $PLAYWRIGHT_ROOT. Run: npx playwright install chromium" >&2
  exit 1
fi

echo "[1/6] Creating app bundle structure..."
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" \
  "$APP/Contents/Resources/runtime" \
  "$APP/Contents/Resources/app" \
  "$APP/Contents/Resources/ms-playwright"

echo "[2/6] Compiling SwiftUI app..."
xcrun swiftc -O -swift-version 5 -parse-as-library \
  -target arm64-apple-macosx14.0 \
  -framework SwiftUI -framework AppKit \
  -o "$APP/Contents/MacOS/$EXECUTABLE" \
  "$ROOT/scripts/macapp/DiscountBoiseScrubberApp.swift"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleExecutable</key><string>$EXECUTABLE</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.utilities</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSDocumentsFolderUsageDescription</key><string>Discount Boise Scrubber saves auction sheets and copies scheduled reports into your Documents/Discount Boise Scrubbed folder.</string>
  <key>NSDownloadsFolderUsageDescription</key><string>Discount Boise Scrubber saves auction sheets into your Downloads/Discount Boise Scrubbed folder when that folder exists.</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
PLIST

echo "[3/6] Copying Node runtime, app scripts, and node_modules..."
cp -L "$NODE_BIN" "$APP/Contents/Resources/runtime/node"
chmod +x "$APP/Contents/Resources/runtime/node"
cp "$ROOT/package.json" "$APP/Contents/Resources/app/package.json"
if [[ -f "$ROOT/package-lock.json" ]]; then
  cp "$ROOT/package-lock.json" "$APP/Contents/Resources/app/package-lock.json"
fi
mkdir -p "$APP/Contents/Resources/app/src" "$APP/Contents/Resources/app/node_modules"
rsync -a "$ROOT/src/" "$APP/Contents/Resources/app/src/"
rsync -a "$ROOT/node_modules/" "$APP/Contents/Resources/app/node_modules/"

echo "[4/6] Copying Playwright Chromium ($(basename "$CHROMIUM_SRC"))..."
rsync -a "$CHROMIUM_SRC" "$APP/Contents/Resources/ms-playwright/"

echo "[5/6] Ad-hoc signing app bundle..."
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"

echo "[6/6] Packaging zip and installing to /Applications..."
mkdir -p "$DIST_DIR"
rm -rf "$DIST_DIR/$APP_NAME.app" "$DIST_DIR/$APP_NAME.zip"
ditto "$APP" "$DIST_DIR/$APP_NAME.app"
ditto -c -k --keepParent "$APP" "$DIST_DIR/$APP_NAME.zip"

if [[ -w "/Applications" ]]; then
  rm -rf "/Applications/$APP_NAME.app"
  ditto "$APP" "/Applications/$APP_NAME.app"
fi

if [[ -d "$HOME/Desktop" ]]; then
  cp "$DIST_DIR/$APP_NAME.zip" "$HOME/Desktop/$APP_NAME.zip"
fi

echo ""
echo "Built: $APP"
if [[ -d "/Applications/$APP_NAME.app" ]]; then
  echo "Installed: /Applications/$APP_NAME.app"
fi
echo "AirDrop zip: $DIST_DIR/$APP_NAME.zip"
if [[ -f "$HOME/Desktop/$APP_NAME.zip" ]]; then
  echo "Desktop copy: $HOME/Desktop/$APP_NAME.zip"
fi
du -sh "$APP" "$DIST_DIR/$APP_NAME.zip"
