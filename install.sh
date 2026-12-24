#!/bin/bash
# Spanishmaxxing: installs everything the app needs, without an administrator password and without
# touching the rest of the computer.
#
#   With the folder already downloaded, inside it:   bash install.sh
#   From nothing (downloads the app to ~/Spanishmaxxing first):
#       curl -fsSL https://raw.githubusercontent.com/alv31415/Spanishmaxxing/main/install.sh | bash
#   To another folder:   curl -fsSL …/install.sh | SPANISH_DIR="$HOME/Documents/Spanishmaxxing" bash
#
# What it does (steps already done are skipped, so it is safe to run again):
#   1. Downloads the app, if this file is run on its own. Run again later, it updates the app: with
#      `git pull` if the folder came from git, otherwise by downloading the files again.
#   2. Node.js 24, which runs the app: if you have no suitable version, the official one from
#      nodejs.org goes into the app's .node/ folder.
#   3. The app's packages (npm install) and its dictionary (npm run setup); see scripts/launch.js.
# Everything stays inside the app's folder: to uninstall, delete the folder.
#
#   bash install.sh --node   only step 2 (used by "start.command")
set -euo pipefail

REPO="${SPANISH_REPO:-https://github.com/alv31415/Spanishmaxxing}"
WHAT="${1:-all}"
say() { printf '\n▸ %s\n' "$*"; }
die() { printf '\n✖ %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "The program \"$1\" is missing; it normally comes with macOS and Linux."; }

case "$WHAT" in all|--node) ;; *) die "Unknown option: $WHAT (use --node or nothing)" ;; esac
case "$(uname -s)" in Darwin) OS=darwin ;; Linux) OS=linux ;; *) die "This installer is for macOS and Linux. On Windows, follow the "by hand" steps of track 1 in README.md." ;; esac
case "$(uname -m)" in arm64|aarch64) ARCH=arm64 ;; x86_64|amd64) ARCH=x64 ;; *) die "Unknown processor: $(uname -m)" ;; esac
need curl; need tar

# ---------- 1. the app itself ----------
# Run as a file inside the app's folder, that folder is the app. Piped from curl there is no file:
# update the app in SPANISH_DIR, in the current folder if that is the app, or in ~/Spanishmaxxing;
# if there is none yet, download a plain copy of the files.
TARBALL="${SPANISH_TARBALL:-$REPO/archive/refs/heads/main.tar.gz}"
fetch_files() { curl -fsSL "$TARBALL" | tar -xz -C "$APP" --strip-components=1 || die "The app could not be downloaded. Is there an internet connection?"; }
HERE=""; UPDATED=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; fi
is_app() { [ -f "$1/package.json" ] && grep -q '"name": "spanishmaxxing"' "$1/package.json"; }
if [ -n "$HERE" ] && is_app "$HERE"; then
  APP="$HERE"
else
  if [ -z "${SPANISH_DIR:-}" ] && is_app "$PWD"; then APP="$PWD"; else APP="${SPANISH_DIR:-$HOME/Spanishmaxxing}"; fi
  if is_app "$APP" && [ -d "$APP/.git" ]; then
    say "Updating the app in $APP with git (your cards and settings are kept)"
    # </dev/null: this script itself arrives through standard input, which git must not read
    git -C "$APP" pull --ff-only </dev/null || die "The app was NOT updated: git could not do it (its message is above). If you changed the app's files yourself, that is usually why."
    UPDATED=1
  elif is_app "$APP"; then
    # Unpacking over the old files replaces the app's code. Your cards (data/) and your API key
    # (.env) are not part of the download, so they are left exactly as they are.
    say "Updating the app in $APP (your cards and settings are kept)"
    fetch_files
    UPDATED=1
  else
    [ -z "$(ls -A "$APP" 2>/dev/null)" ] || die "The folder $APP already exists and holds something else. Choose another with SPANISH_DIR=/another/folder"
    say "Downloading the app to $APP"
    mkdir -p "$APP"
    fetch_files
  fi
fi
cd "$APP"

# ---------- 2. Node.js ----------
node_ok() { "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' >/dev/null 2>&1; }

install_node() {
  if [ -x "$APP/.node/bin/node" ] && node_ok "$APP/.node/bin/node"; then return; fi
  if command -v node >/dev/null 2>&1 && node_ok "$(command -v node)"; then return; fi
  say "Downloading Node.js 24 (about 50 MB) into the app's folder"
  local base="https://nodejs.org/dist/latest-v24.x" sums file want got tmp
  sums="$(curl -fsSL "$base/SHASUMS256.txt")" || die "nodejs.org could not be reached. Is there an internet connection?"
  file="$(printf '%s\n' "$sums" | awk '{print $2}' | grep -E "^node-v24\.[0-9]+\.[0-9]+-$OS-$ARCH\.tar\.gz$" | head -1 || true)"
  [ -n "$file" ] || die "There is no Node.js 24 for this computer ($OS-$ARCH). Install it from https://nodejs.org"
  want="$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')"
  tmp="$(mktemp -d)"
  curl -fL --progress-bar "$base/$file" -o "$tmp/node.tar.gz" || { rm -rf "$tmp"; die "Node.js could not be downloaded."; }
  if command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$tmp/node.tar.gz" | awk '{print $1}')"; else got="$(sha256sum "$tmp/node.tar.gz" | awk '{print $1}')"; fi
  [ "$got" = "$want" ] || { rm -rf "$tmp"; die "The Node.js download does not match the original. Try again."; }
  rm -rf "$APP/.node" && mkdir -p "$APP/.node"
  tar -xzf "$tmp/node.tar.gz" -C "$APP/.node" --strip-components=1
  rm -rf "$tmp"
}
install_node
[ "$WHAT" = all ] || exit 0

# ---------- 3. the packages and the dictionary ----------
if [ -x "$APP/.node/bin/node" ]; then PATH="$APP/.node/bin:$PATH"; fi
node scripts/launch.js --prepare || die "The set-up did not finish. Check the internet connection and run it again:  bash \"$APP/install.sh\""

say "Done. The app is in: $APP"
[ -z "$UPDATED" ] || echo "  It is now the newest version. If the app is open, close it and open it again."
if [ "$OS" = darwin ]; then
  echo "  To open it, double-click \"start.command\" in that folder."
fi
echo "  From the terminal:  \"$APP/start.command\""
