#!/bin/bash
# On a Mac, double-click to open Spanishmaxxing. Close this window to stop it.
# The first time, it installs whatever is still missing, inside this same folder.
cd "$(dirname "$0")" || exit 1
if ! bash install.sh --node; then
  echo; echo "You can also install Node.js yourself from https://nodejs.org (version 24 or newer) and open this file again."
  read -r -p "Press Enter to close."; exit 1
fi
[ -x .node/bin/node ] && PATH="$PWD/.node/bin:$PATH"
node scripts/launch.js
read -r -p "The app has stopped. Press Enter to close."
