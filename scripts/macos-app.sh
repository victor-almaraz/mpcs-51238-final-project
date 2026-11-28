#!/usr/bin/env bash
# Builds the espresso application for macOS in one call: the GUI editor with
# a Release server and client, as a bundle and as a disk image.
#
# Run from anywhere in the repository; see --help.

set -euo pipefail

usage() {
    cat <<'EOF'
usage: scripts/macos-app.sh [-j N] [-h]

Builds the application bundle and a disk image that holds it, and prints
their paths:

  build-package/espresso.app
  build-package/espresso-VERSION-ARCH.dmg

Neither is signed. The programs load only libraries that come with macOS:
OpenSSL links statically. The tree is configured on the first run;
dependency sources already in third_party/ are reused, and their builds
stay inside the tree.

options:
  -j N         parallel build jobs (default: the number of CPUs)
  -h, --help   show this help

requirements: the C++ build's (docs/guide/installing.md), Rust 1.90 or
later, and `cargo install tauri-cli --locked`
EOF
}

. "$(dirname "$0")/common.sh"

jobs=$(cpu_count)
while [ $# -gt 0 ]; do
    case "$1" in
        -j) [ $# -ge 2 ] || die "-j needs a number"; jobs=$2; shift ;;
        -h | --help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done

[ "$(uname -s)" = Darwin ] || die "the application bundle is built on macOS"
for tool in cmake ninja git cargo hdiutil; do
    command -v "$tool" >/dev/null || die "$tool not found; see --help for the requirements"
done
cargo tauri --version >/dev/null 2>&1 || die "Tauri's command-line tool not found: cargo install tauri-cli --locked"

mkdir -p build-package
tree=$(cd build-package && pwd)
editor="$root/src/apps/editor/src-tauri"

step 1 4 "Configuring $tree; the first run downloads the libraries"
# shellcheck disable=SC2046 # one argument per dependency
# OpenSSL links statically, so the server runs on a Mac without Homebrew;
# libcurl reads the certificates from /etc/ssl/cert.pem, which macOS has.
# The -U lets a tree first configured without it find the static libraries.
quietly "$tree/configure.log" cmake -B "$tree" -S . -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DESPRESSO_BUILD_TESTS=OFF -DFETCHCONTENT_BASE_DIR="$tree/_deps" \
    -DOPENSSL_USE_STATIC_LIBS=TRUE -UOPENSSL_SSL_LIBRARY -UOPENSSL_CRYPTO_LIBRARY \
    $(shared_sources)
# editor_sidecar builds the server and client and copies them where Tauri
# takes its external binaries.
step 2 4 "Building the server and the client"
with_progress cmake --build "$tree" --target editor_sidecar -j "$jobs"

# Cargo builds into the tree, apart from the development build's target/.
export CARGO_TARGET_DIR="$tree/cargo"
# Bundling is off in tauri.conf.json, for development builds.
config='{"bundle": {"active": true, "category": "Music",
  "shortDescription": "A music workstation you program in Lisp",
  "copyright": "Licensed under the GNU Affero General Public License, version 3 or later"}}'
step 3 4 "Building the editor and the application bundle"
(cd "$editor" && cargo tauri build --bundles app --config "$config")

app="$tree/espresso.app"
rm -rf "$app"
cp -R "$CARGO_TARGET_DIR/release/bundle/macos/espresso.app" "$app"

# Every library the programs load must come with macOS.
for program in "$app"/Contents/MacOS/*; do
    foreign=$(otool -L "$program" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/' || true)
    [ -z "$foreign" ] || die "$(basename "$program") loads libraries macOS does not have: $foreign"
done

step 4 4 "Making the disk image"
# The disk image holds the bundle and a link to /Applications to drag it to.
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$editor/Cargo.toml" | head -n 1)
dmg="$tree/espresso-$version-$(uname -m).dmg"
staging="$tree/dmg"
rm -rf "$staging" "$dmg"
mkdir -p "$staging"
cp -R "$app" "$staging/"
ln -s /Applications "$staging/Applications"
hdiutil create -quiet -volname espresso -srcfolder "$staging" -format UDZO "$dmg"
rm -rf "$staging"
echo "$app"
echo "$dmg"
