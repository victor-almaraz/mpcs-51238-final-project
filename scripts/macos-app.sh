#!/usr/bin/env bash
# Builds the Espresso application for macOS in one call: the GUI editor with
# a Release server and client, as a signed bundle and disk image.
#
# Run from anywhere in the repository; see --help.

set -euo pipefail

usage() {
    cat <<'EOF'
usage: scripts/macos-app.sh [-j N] [-h]

Builds the application bundle, a disk image that holds it, and the disk
image's SHA-256, and prints their paths:

  build-package/Espresso.app
  build-package/espresso-VERSION-ARCH.dmg
  build-package/SHA256SUMS

The programs load only libraries that come with macOS: OpenSSL links
statically. The tree is configured on the first run; dependency sources
already in third_party/ are reused, and their builds stay inside the tree.

Signing: with ESPRESSO_SIGN_IDENTITY set to a Developer ID Application
identity in the keychain, the bundle and the image are signed with it,
with the hardened runtime. With ESPRESSO_NOTARY_PROFILE also set to a
notarytool keychain profile, the image is notarized and the ticket stapled
to it and to the bundle, so both open without a warning on any Mac.
Without an identity, the bundle is signed ad hoc: it runs on the Mac that
built it, and elsewhere macOS asks before opening it the first time.

Create the notarytool profile once:

  xcrun notarytool store-credentials PROFILE --apple-id ID --team-id TEAM

options:
  -j N         parallel build jobs (default: the number of CPUs)
  -h, --help   show this help

environment:
  ESPRESSO_SIGN_IDENTITY   "Developer ID Application: NAME (TEAM)"
  ESPRESSO_NOTARY_PROFILE  the profile's name (needs ESPRESSO_SIGN_IDENTITY)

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
for tool in cmake ninja git cargo vtool codesign hdiutil; do
    command -v "$tool" >/dev/null || die "$tool not found; see --help for the requirements"
done
cargo tauri --version >/dev/null 2>&1 || die "Tauri's command-line tool not found: cargo install tauri-cli --locked"
identity=${ESPRESSO_SIGN_IDENTITY:-}
notary=${ESPRESSO_NOTARY_PROFILE:-}
[ -z "$notary" ] || [ -n "$identity" ] || die "ESPRESSO_NOTARY_PROFILE needs ESPRESSO_SIGN_IDENTITY"
if [ -n "$identity" ]; then
    security find-identity -v -p codesigning | grep -qF "\"$identity\"" ||
        die "no code-signing identity \"$identity\" in the keychain"
fi

mkdir -p build-package
tree=$(cd build-package && pwd)
editor="$root/src/apps/editor/src-tauri"

step 1 5 "Configuring $tree; the first run downloads the libraries"
# OpenSSL links statically, so the server runs on a Mac without Homebrew.
# The -U lets a tree first configured without it find the static libraries.
# shellcheck disable=SC2046 # one argument per dependency
quietly "$tree/configure.log" cmake -B "$tree" -S . -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DESPRESSO_BUILD_TESTS=OFF -DFETCHCONTENT_BASE_DIR="$tree/_deps" \
    -DOPENSSL_USE_STATIC_LIBS=TRUE -UOPENSSL_SSL_LIBRARY -UOPENSSL_CRYPTO_LIBRARY \
    $(shared_sources)
# editor_sidecar builds the server and client and copies them where Tauri
# takes its external binaries. Every build tree copies them to that one place,
# and a tree copies only when its own programs change: after a build of
# another tree (a Debug build/), this tree would find nothing to do and the
# package would carry the other tree's programs. So the copies go first.
rm -f "$root"/src/apps/editor/src-tauri/binaries/espresso-client-"$(rustc --print host-tuple)" \
      "$root"/src/apps/editor/src-tauri/binaries/espresso-server-"$(rustc --print host-tuple)"
step 2 5 "Building the server and the client"
with_progress cmake --build "$tree" --target editor_sidecar -j "$jobs"

# Cargo builds into the tree, apart from the development build's target/.
export CARGO_TARGET_DIR="$tree/cargo"
# Bundling is off in tauri.conf.json, for development builds.
config='{"bundle": {"active": true, "category": "Music",
  "shortDescription": "A music workstation you program in Lisp",
  "copyright": "Licensed under the GNU Affero General Public License, version 3 or later"}}'
step 3 5 "Building the editor and the application bundle"
(cd "$editor" && cargo tauri build --bundles app --config "$config")

app="$tree/Espresso.app"
rm -rf "$app"
cp -R "$CARGO_TARGET_DIR/release/bundle/macos/Espresso.app" "$app"

# Every library the programs load must come with macOS.
for program in "$app"/Contents/MacOS/*; do
    foreign=$(otool -L "$program" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/' || true)
    [ -z "$foreign" ] || die "$(basename "$program") loads libraries macOS does not have: $foreign"
done

step 4 5 "Signing the application${identity:+ as $identity}"
plist="$app/Contents/Info.plist"
# The bundle declares the newest macOS that any of its programs was built
# for, so an older macOS refuses to open it instead of failing to start it.
# A program records it as LC_BUILD_VERSION's minos or LC_VERSION_MIN_MACOSX's
# version.
minimum=$(for program in "$app"/Contents/MacOS/*; do
    vtool -show-build "$program" | awk '
        $2 == "LC_VERSION_MIN_MACOSX" { old = 1 }
        $1 == "minos" || (old && $1 == "version") { print $2; old = 0 }'
done | sort -t . -k 1,1n -k 2,2n -k 3,3n | tail -n 1)
[ -n "$minimum" ] || die "no minimum macOS version in the programs"
plutil -replace LSMinimumSystemVersion -string "$minimum" "$plist"
# The server records from the audio inputs, which macOS allows a bundle
# only when its Info.plist says why.
plutil -remove NSMicrophoneUsageDescription "$plist" >/dev/null 2>&1 || true
plutil -insert NSMicrophoneUsageDescription -string \
    "espresso records from audio inputs when a piece reads them." "$plist"
# The hardened runtime grants the audio inputs only by this entitlement.
entitlements="$tree/entitlements.plist"
cat >"$entitlements" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>com.apple.security.device.audio-input</key>
    <true/>
</dict>
</plist>
PLIST
sign() {
    if [ -n "$identity" ]; then
        codesign --force --timestamp --options runtime --entitlements "$entitlements" --sign "$identity" "$1"
    else
        codesign --force --sign - "$1"
    fi
}
# The programs inside first, then the bundle, whose signature covers the editor.
for program in "$app"/Contents/MacOS/*; do
    [ "$(basename "$program")" = espresso-editor ] || quietly "$tree/sign.log" sign "$program"
done
quietly "$tree/sign.log" sign "$app"
quietly "$tree/sign.log" codesign --verify --strict --deep "$app"

step 5 5 "Making the disk image"
# The disk image holds the bundle and a link to /Applications to drag it to.
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$editor/Cargo.toml" | head -n 1)
dmg="$tree/espresso-$version-$(uname -m).dmg"
staging="$tree/dmg"
rm -rf "$staging" "$dmg"
mkdir -p "$staging"
cp -R "$app" "$staging/"
ln -s /Applications "$staging/Applications"
hdiutil create -quiet -volname Espresso -srcfolder "$staging" -format UDZO "$dmg"
rm -rf "$staging"
if [ -n "$identity" ]; then
    quietly "$tree/sign.log" codesign --force --timestamp --sign "$identity" "$dmg"
fi
if [ -n "$notary" ]; then
    echo "Notarizing $dmg; Apple's service takes a few minutes" >&2
    quietly "$tree/notary.log" xcrun notarytool submit "$dmg" --keychain-profile "$notary" --wait
    grep -q 'status: Accepted' "$tree/notary.log" || die "notarization failed; see $tree/notary.log"
    quietly "$tree/notary.log" xcrun stapler staple "$dmg"
    quietly "$tree/notary.log" xcrun stapler staple "$app"
    quietly "$tree/notary.log" spctl --assess --type execute "$app"
fi
# The disk image's SHA-256, for `shasum -a 256 -c SHA256SUMS` beside it.
(cd "$tree" && shasum -a 256 "$(basename "$dmg")" >SHA256SUMS)
echo "$app"
echo "$dmg"
echo "$tree/SHA256SUMS"
