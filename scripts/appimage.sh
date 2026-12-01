#!/usr/bin/env bash
# Builds the espresso AppImage and .deb in one call: the GUI editor with a
# Release server and client.
#
# Run from anywhere in the repository; see --help.

set -euo pipefail

usage() {
    cat <<'EOF'
usage: scripts/appimage.sh [--native] [-j N] [-h]

Builds the AppImage, the Debian package, and their SHA-256s, and prints
their paths:

  build-package-linux/espresso-VERSION-ARCH.AppImage
  build-package-linux/espresso_VERSION_DEBARCH.deb
  build-package-linux/SHA256SUMS

and audits them (scripts/audit-package.sh): their architecture, glibc 2.35
at most, their desktop files, a headless run, and the packages the .deb
needs.

With Docker on the PATH, the build runs in an Ubuntu 22.04 container that
the script prepares, on Linux or macOS alike, and nothing else needs to be
installed. The AppImage then runs on distributions with glibc 2.35 or later,
and the .deb installs on Ubuntu 22.04 and later, and Debian 12 and later.
Without Docker, on Linux, the build runs on the host with its own tools.

The tree is configured on the first run; dependency sources already in
third_party/ are reused, and their builds stay inside the tree.

options:
  --native     build on the Linux host even when Docker is present
  -j N         parallel build jobs (default: the number of CPUs)
  -h, --help   show this help

requirements without Docker (Debian and Ubuntu package names):
  build-essential cmake (3.25 or later) ninja-build git pkg-config
  libasound2-dev libjack-jackd2-dev libssl-dev libfreetype-dev libfontconfig-dev
  libwebkit2gtk-4.1-dev libsoup-3.0-dev file patchelf binutils, Rust 1.90
  or later, and `cargo install tauri-cli --locked`
EOF
}

. "$(dirname "$0")/common.sh"

native=false
jobs=$(cpu_count)
while [ $# -gt 0 ]; do
    case "$1" in
        --native) native=true ;;
        -j) [ $# -ge 2 ] || die "-j needs a number"; jobs=$2; shift ;;
        -h | --help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done

tree=build-package-linux

# The container. Ubuntu 22.04's glibc (2.35) is old enough that the
# AppImage runs on the distributions released since; its CMake (3.22) is
# older than the build's 3.25, so CMake comes from PyPI. Rust and Tauri's
# command-line tool are readable by any user the container runs as.
# linuxdeploy, an AppImage itself, runs without FUSE, which containers lack.
recipe() {
    cat <<'EOF'
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
        build-essential g++-12 ninja-build git pkg-config ca-certificates curl \
        file patchelf python3-pip \
        libasound2-dev libjack-jackd2-dev libssl-dev \
        libwebkit2gtk-4.1-dev libsoup-3.0-dev libgtk-3-dev librsvg2-dev \
    && rm -rf /var/lib/apt/lists/*
RUN pip3 install --no-cache-dir 'cmake==3.31.6'
ENV RUSTUP_HOME=/usr/local/rustup CARGO_HOME=/usr/local/cargo PATH=/usr/local/cargo/bin:$PATH
RUN curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain 1.99.0 \
    && cargo install tauri-cli --version 2.12.6 --locked \
    && rm -rf /usr/local/cargo/registry \
    && chmod -R a+rX /usr/local/rustup /usr/local/cargo
ENV CC=gcc-12 CXX=g++-12 APPIMAGE_EXTRACT_AND_RUN=1
EOF
}

if ! $native && command -v docker >/dev/null; then
    image=espresso-appimage
    echo "Preparing the container; the first run downloads Ubuntu, Rust, and Tauri" >&2
    recipe | docker build -t "$image" - >&2
    # A terminal for the container's progress bars, when the caller has one.
    tty=
    if [ -t 1 ] && [ -t 2 ]; then tty=-t; fi
    # The container runs as the caller, so the tree it writes is the caller's.
    # A mounted tree can show another owner inside the container (a Mac's VM
    # shares folders that way), and git then refuses it as of dubious
    # ownership: the container names it a safe directory.
    # shellcheck disable=SC2086 # $tty is empty or one flag
    exec docker run --rm $tty --user "$(id -u):$(id -g)" \
        -v "$root:$root" -w "$root" \
        -e GIT_CONFIG_COUNT=1 -e GIT_CONFIG_KEY_0=safe.directory -e GIT_CONFIG_VALUE_0="$root" \
        -e ESPRESSO_CARGO_TARGET=/tmp/espresso-cargo \
        -e HOME="$root/$tree/home" \
        -e CARGO_HOME="$root/$tree/cargo-home" \
        "$image" scripts/appimage.sh --native -j "$jobs"
fi

[ "$(uname -s)" = Linux ] || die "Docker not found: install it, or run the script on Linux"
for tool in cmake ninja git pkg-config cargo file patchelf objdump; do
    command -v "$tool" >/dev/null || die "$tool not found; see --help for the requirements"
done
cargo tauri --version >/dev/null 2>&1 || die "Tauri's command-line tool not found: cargo install tauri-cli --locked"

mkdir -p "$tree"
tree=$(cd "$tree" && pwd)
editor="$root/src/apps/editor/src-tauri"

step 1 4 "Configuring $tree; the first run downloads the libraries"
# shellcheck disable=SC2046 # one argument per dependency
quietly "$tree/configure.log" cmake -B "$tree" -S . -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DESPRESSO_BUILD_TESTS=OFF -DFETCHCONTENT_BASE_DIR="$tree/_deps" \
    $(shared_sources)
# editor_sidecar builds the server and client and copies them where Tauri
# takes its external binaries. Every build tree copies them to that one place,
# and a tree copies only when its own programs change: after a build of
# another tree (a Debug build/), this tree would find nothing to do and the
# package would carry the other tree's programs. So the copies go first.
rm -f "$root"/src/apps/editor/src-tauri/binaries/espresso-client-"$(rustc --print host-tuple)" \
      "$root"/src/apps/editor/src-tauri/binaries/espresso-server-"$(rustc --print host-tuple)"
step 2 4 "Building the server and the client"
with_progress cmake --build "$tree" --target editor_sidecar -j "$jobs"

# Cargo builds into the tree, so a container's build and the host's stay apart.
# In a container, it builds in the container's own space: linuxdeploy cannot
# copy files into the AppImage's folder on a Mac VM's shared folder.
export CARGO_TARGET_DIR="${ESPRESSO_CARGO_TARGET:-$tree/cargo}"
# The accessibility bridge (at-spi2-atk) comes from the system, not the
# AppImage: it must match the system's accessibility service, and one from
# the build's Ubuntu 22.04 does not match a newer one ("atk-bridge:
# get_device_events_reply: unknown signature"). linuxdeploy leaves these out.
export LINUXDEPLOY_EXCLUDED_LIBRARIES="libatk-bridge-2.0.so*;libatspi.so*"
# Bundling is off in tauri.conf.json, for development builds.
# The .deb lists the packages it needs: Tauri adds the editor's (GTK and
# WebKitGTK); the server links ALSA, OpenSSL, and GCC 12's libstdc++, and
# opens JACK (libjack.so.0) when it is installed, from JACK or PipeWire.
config='{"bundle": {"active": true, "category": "Music",
  "shortDescription": "A music workstation you program in Lisp",
  "copyright": "Licensed under the GNU Affero General Public License, version 3 or later",
  "linux": {"appimage": {"bundleMediaFramework": false},
            "deb": {"depends": ["libasound2", "libssl3", "libstdc++6 (>= 12)"],
                    "recommends": ["pipewire-jack | libjack-jackd2-0"]}}}}'
step 3 4 "Building the editor, the AppImage, and the .deb"
(cd "$editor" && cargo tauri build --bundles appimage,deb --config "$config")

built=$(find "$CARGO_TARGET_DIR/release/bundle/appimage" -maxdepth 1 -name '*.AppImage' | head -n 1)
[ -n "$built" ] || die "no AppImage in $CARGO_TARGET_DIR/release/bundle/appimage"
version=$(sed -n 's/^version = "\(.*\)"/\1/p' "$editor/Cargo.toml" | head -n 1)
appimage="$tree/espresso-$version-$(uname -m).AppImage"
cp "$built" "$appimage"
built=$(find "$CARGO_TARGET_DIR/release/bundle/deb" -maxdepth 1 -name '*.deb' | head -n 1)
[ -n "$built" ] || die "no .deb in $CARGO_TARGET_DIR/release/bundle/deb"
# Named by the package, espresso, not by the app's displayed name.
deb="$tree/espresso_${version}_$(dpkg-deb -f "$built" Architecture).deb"
cp "$built" "$deb"
step 4 4 "Auditing the AppImage and the .deb"
# Their architecture, the newest glibc they need, their desktop files, a
# headless run, and the .deb's packages (scripts/audit-package.sh); a failure
# fails the build.
"$root/scripts/audit-package.sh" "$appimage" >&2
"$root/scripts/audit-package.sh" "$deb" >&2
# Their SHA-256s, for `sha256sum -c SHA256SUMS` beside them.
(cd "$tree" && sha256sum "$(basename "$appimage")" "$(basename "$deb")" >SHA256SUMS)
echo "$appimage"
echo "$deb"
echo "$tree/SHA256SUMS"
