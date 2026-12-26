#!/bin/sh
# Installs Quittary 0.3.3 into your user folder and opens the dashboard.
# No sudo, no global install. Safe to run again.
set -eu

QDIR="$HOME/.quittary"
APP="$QDIR/app-0.3.3"
PKG="$APP/node_modules/quittary"
WS="$QDIR/workspace"

stop() {
  echo "  $1" >&2
  echo "  Setup stopped. Help: support@quittary.dev" >&2
  exit 1
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d ' ' -f 1
  else return 1
  fi
}

# Download an official Node archive and check it before unpacking.
portable() {
  name="node-$1-$os-$arch"
  if [ ! -x "$QDIR/$name/bin/node" ] || [ ! -x "$QDIR/$name/bin/npm" ]; then
    tmp="$(mktemp -d)" || return 1
    ok=1
    if curl -fsSL --proto '=https' -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/$1/SHASUMS256.txt" &&
      curl -fsSL --proto '=https' -o "$tmp/$name.tar.gz" "https://nodejs.org/dist/$1/$name.tar.gz"; then
      want="$(awk -v f="$name.tar.gz" '$2 == f { print $1 }' "$tmp/SHASUMS256.txt")"
      if [ -n "$want" ] && [ "$(sha256_of "$tmp/$name.tar.gz")" = "$want" ] &&
        mkdir -p "$QDIR" && tar -xzf "$tmp/$name.tar.gz" -C "$QDIR"; then ok=0; fi
    fi
    rm -rf "$tmp"
    [ "$ok" = 0 ] || return 1
  fi
  PATH="$QDIR/$name/bin:$PATH"
  export PATH
}

installed() {
  [ -f "$PKG/qtr.mjs" ] && [ -f "$PKG/src/qtr-continuity.mjs" ] &&
    node -e 'process.exit(require(process.argv[1]).version==="0.3.3"?0:1)' "$PKG/package.json"
}

echo
echo "  Quittary setup - installing into $QDIR"
echo

if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 &&
  node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)'; then
  echo "[1/3] using the Node already installed"
else
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) stop "This installer supports macOS and Linux." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) stop "This installer supports x64 and arm64." ;;
  esac
  echo "[1/3] using portable Node (downloaded from nodejs.org if needed)"
  portable v24.24.0 || portable v22.14.0 ||
    stop "Node could not be downloaded or did not match its published checksum."
fi

if installed; then
  echo "[2/3] quittary 0.3.3 is already installed"
else
  echo "[2/3] installing quittary@0.3.3"
  npm install --prefix "$APP" --ignore-scripts --no-fund --no-audit --no-save quittary@0.3.3 ||
    stop "quittary 0.3.3 could not be installed. Nothing older will be used."
  installed || stop "quittary 0.3.3 could not be installed. Nothing older will be used."
fi

if [ -e "$WS/state" ] && { [ ! -f "$WS/state/tree.json" ] || [ ! -f "$WS/state/registry.json" ]; }; then
  stop "Incomplete workspace. Restore your backup before starting."
fi
mkdir -p "$WS"
cd "$WS"
QTR_ROOT="$WS"
export QTR_ROOT
[ -f "$WS/state/tree.json" ] || node "$PKG/qtr.mjs" init
[ -f "$WS/state/tree.json" ] || stop "Setup is not complete. Run this script again and answer the prompts."

echo "[3/3] starting the dashboard - keep this window open, Ctrl+C stops it"
exec node "$PKG/qtr.mjs" serve --port 4173 --open --existing
