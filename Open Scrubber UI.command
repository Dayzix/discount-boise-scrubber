#!/bin/bash
set -u
cd "$(dirname "$0")" || exit 1
APP="$PWD/build/mac/Discount Boise Scrubber.app"
if [ ! -d "$APP" ]; then
  echo "The app bundle is missing at:"
  echo "  $APP"
  echo "Keep the build/ folder inside the project folder, or rebuild it with ./scripts/build-mac-app.sh."
  echo
  read -r -p "Press Return to close..." _
  exit 1
fi
open "$APP"
