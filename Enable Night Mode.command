#!/bin/bash
set -u
cd "$(dirname "$0")" || exit 1

node_ok() {
  [ -n "$1" ] && [ -x "$1" ] && "$1" -e 'process.exit(Number(process.versions.node.split(".")[0])>=20?0:1)' >/dev/null 2>&1
}

NODE=""
for candidate in \
  "$PWD/build/mac/Discount Boise Scrubber.app/Contents/Resources/runtime/node" \
  "$(command -v node 2>/dev/null || true)"; do
  if node_ok "$candidate"; then
    NODE="$candidate"
    break
  fi
done

if [ -z "$NODE" ]; then
  echo "Node.js 20+ is required. Install it from https://nodejs.org or with Homebrew (brew install node), then double-click again."
  echo
  read -r -p "Press Return to close..." _
  exit 1
fi

for candidate in \
  "$PWD/playwright-browsers" \
  "$PWD/build/mac/Discount Boise Scrubber.app/Contents/Resources/ms-playwright"; do
  if [ -d "$candidate" ]; then
    export PLAYWRIGHT_BROWSERS_PATH="$candidate"
    break
  fi
done

"$NODE" src/facebook/cli.js nightmode --project-mode --enable
STATUS=$?
echo
if [ $STATUS -eq 0 ]; then
  echo "Night Mode is ON. It runs automatically every night at 11:05 PM Boise time,"
  echo "retries every 15 minutes then hourly if blocked, and sends alerts to the iPhone app."
  echo "Approve \"Discount Boise Scrubber\" as a Mac once in Admin -> Devices if prompted above."
  echo "Keep this folder where it is (don't rename/move it) or run Enable Night Mode again."
fi
read -r -p "Press Return to close..." _
exit $STATUS
