#!/usr/bin/env bash
# The package audit (local-docs/harness.md, step 6): checks a built package
# as a user receives it, and launches it.
#
# Run from anywhere in the repository; see --help.

set -euo pipefail

usage() {
    cat <<'EOF'
usage: scripts/audit-package.sh [--no-launch] [PACKAGE]

Checks a package that scripts/macos-app.sh or scripts/appimage.sh built,
by default the one for this system, and prints one line per check.

macOS (build-package/espresso.app):
  - every program carries an architecture, and all carry the same ones
  - every program loads only libraries that come with macOS
  - the Info.plist's minimum macOS is the newest its programs need
  - the Info.plist says why the server records from audio inputs
  - the signature verifies
  - launched, the editor starts its server with no project; stopped as
    `kill` stops it, the server exits after its fade, within the editor's
    3 s before it would kill the server

Linux (build-package-linux/espresso-*.AppImage):
  - the AppImage and its programs are ELF for this machine's architecture
  - it carries no accessibility bridge (libatk-bridge, libatspi), which
    must match the system's accessibility service
  - no program needs a glibc symbol newer than 2.35
  - its desktop file is in the Audio category
  - run headless, its server prints its version

Linux (build-package-linux/espresso_*.deb, named on the command line):
  - the .deb is for this machine's architecture
  - it depends on the editor's libraries (GTK, WebKitGTK) and the
    server's (ALSA, OpenSSL, libstdc++)
  - it installs the editor, the server, and the client in /usr/bin
  - no program needs a glibc symbol newer than 2.35
  - its desktop file is in the Audio category
  - run headless from the unpacked package, its server prints its version

--no-launch skips the launch, which opens the editor's window for a few
seconds. Exits 1 when a check fails.
EOF
}

. "$(dirname "$0")/common.sh"

launch=true
package=""
while [ $# -gt 0 ]; do
    case "$1" in
        --no-launch) launch=false ;;
        -h | --help) usage; exit 0 ;;
        -*) usage >&2; exit 2 ;;
        *) package=$1 ;;
    esac
    shift
done

failures=0
pass() { printf 'ok      %s\n' "$1"; }
fail() { printf 'FAILED  %s\n' "$1"; failures=$((failures + 1)); }

audit_mac() {
    local app=${package:-build-package/espresso.app}
    [ -d "$app" ] || die "no application bundle at $app; build it with scripts/macos-app.sh"
    app=$(cd "$app" && pwd)
    local programs=("$app"/Contents/MacOS/*)
    local plist="$app/Contents/Info.plist"

    local first="" archs program foreign
    for program in "${programs[@]}"; do
        archs=$(lipo -archs "$program" 2>/dev/null || true)
        if [ -z "$archs" ]; then
            fail "$(basename "$program") has no architecture"
        elif [ -z "$first" ]; then
            first=$archs
        elif [ "$archs" != "$first" ]; then
            fail "$(basename "$program") is built for $archs, the others for $first"
        fi
    done
    [ -n "$first" ] && pass "every program is built for $first"

    local clean=true
    for program in "${programs[@]}"; do
        foreign=$(otool -L "$program" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/' || true)
        if [ -n "$foreign" ]; then
            fail "$(basename "$program") loads libraries macOS does not have: $(echo "$foreign" | tr '\n' ' ')"
            clean=false
        fi
    done
    $clean && pass "every program loads only libraries that come with macOS"

    local newest declared
    newest=$(for program in "${programs[@]}"; do
        vtool -show-build "$program" | awk '
            $2 == "LC_VERSION_MIN_MACOSX" { old = 1 }
            $1 == "minos" || (old && $1 == "version") { print $2; old = 0 }'
    done | sort -t . -k 1,1n -k 2,2n -k 3,3n | tail -n 1)
    declared=$(plutil -extract LSMinimumSystemVersion raw "$plist" 2>/dev/null || true)
    if [ "$declared" = "$newest" ]; then
        pass "the minimum macOS, $declared, is the newest its programs need"
    else
        fail "the Info.plist says macOS ${declared:-nothing}, but a program needs $newest"
    fi

    if plutil -extract NSMicrophoneUsageDescription raw "$plist" >/dev/null 2>&1; then
        pass "the Info.plist says why the server records from audio inputs"
    else
        fail "the Info.plist has no NSMicrophoneUsageDescription, so macOS can stop the server when it reads input"
    fi

    if codesign --verify --strict --deep "$app" 2>/dev/null; then
        pass "the signature verifies ($(codesign -dv "$app" 2>&1 | sed -n 's/^Signature=//p'))"
    else
        fail "the signature does not verify"
    fi

    $launch || return 0
    pgrep -f "$app/Contents/MacOS/espresso-editor" >/dev/null &&
        { fail "this bundle's editor is running already; quit it to test a launch"; return 0; }
    "$app/Contents/MacOS/espresso-editor" >/dev/null 2>&1 &
    local editor=$! server="" i
    for i in $(seq 1 100); do
        server=$(pgrep -f "$app/Contents/MacOS/espresso-server" | head -n 1 || true)
        [ -n "$server" ] && break
        sleep 0.1
    done
    if [ -z "$server" ]; then
        fail "launched, the editor started no server within 10 s"
        kill "$editor" 2>/dev/null || true
        return 0
    fi
    sleep 1  # the client connects; a stored project, if the editor reopened one, restarts the server
    server=$(pgrep -f "$app/Contents/MacOS/espresso-server" | head -n 1 || true)
    local args
    args=$(ps -o args= -p "$server" 2>/dev/null || true)
    case "$args" in
        *--root*) fail "launched, the editor started its server with a project: $args" ;;
        *) pass "launched, the editor starts its server with no project" ;;
    esac
    local start end
    start=$(python3 -c 'import time; print(time.time())')
    kill -TERM "$editor"
    for i in $(seq 1 60); do
        kill -0 "$server" 2>/dev/null || break
        sleep 0.05
    done
    end=$(python3 -c 'import time; print(time.time())')
    if kill -0 "$server" 2>/dev/null; then
        fail "the server was still running 3 s after the editor was stopped"
        kill -KILL "$server" 2>/dev/null || true
    else
        pass "stopped, the editor stops its server, which exits after its fade ($(python3 -c "print(round(($end - $start) * 1000))") ms)"
    fi
    wait "$editor" 2>/dev/null || true
}

# The newest glibc symbol the programs in DIR need: 2.35 at most, Ubuntu 22.04's.
check_glibc() {
    local newest="" program need
    for program in "$1"/*; do
        file -b "$program" | grep -q ELF || continue
        need=$(objdump -T "$program" 2>/dev/null | grep -o 'GLIBC_[0-9.]*' | sed 's/GLIBC_//' | sort -t . -k 1,1n -k 2,2n | tail -n 1)
        newest=$(printf '%s\n%s\n' "$newest" "$need" | grep . | sort -t . -k 1,1n -k 2,2n | tail -n 1)
    done
    if [ -n "$newest" ] && [ "$(printf '%s\n2.35\n' "$newest" | sort -t . -k 1,1n -k 2,2n | tail -n 1)" = 2.35 ]; then
        pass "no program needs a glibc newer than 2.35 (newest: $newest)"
    else
        fail "a program needs glibc ${newest:-?}, newer than 2.35"
    fi
}

# The desktop file FILE puts the editor in the Audio category.
check_desktop() {
    if [ -n "$1" ] && grep -q '^Categories=.*Audio' "$1"; then
        pass "its desktop file is in the Audio category"
    else
        fail "its desktop file has no Audio category: $(grep '^Categories=' "$1" 2>/dev/null || echo none)"
    fi
}

audit_deb() {
    local deb=$1
    deb=$(cd "$(dirname "$deb")" && pwd)/$(basename "$deb")
    local arch want
    arch=$(dpkg-deb -f "$deb" Architecture)
    want=$(dpkg --print-architecture)
    [ "$arch" = "$want" ] && pass "the .deb is for $arch" || fail "the .deb is for $arch, not $want"
    local depends missing="" package
    depends=$(dpkg-deb -f "$deb" Depends)
    for package in libwebkit2gtk-4.1-0 libgtk-3-0 libasound2 libssl3 libstdc++6; do
        echo "$depends" | grep -q "\b$package\b" || missing="$missing $package"
    done
    [ -z "$missing" ] && pass "it depends on the editor's and the server's libraries: $depends" ||
        fail "its Depends lacks$missing: $depends"
    local work
    work=$(mktemp -d)
    dpkg-deb -x "$deb" "$work" || { fail "the .deb does not extract"; return 0; }
    local program
    for program in espresso-editor espresso-server espresso-client; do
        [ -x "$work/usr/bin/$program" ] || fail "it installs no /usr/bin/$program"
    done
    check_glibc "$work/usr/bin"
    check_desktop "$(ls "$work"/usr/share/applications/*.desktop 2>/dev/null | head -n 1)"
    if "$work/usr/bin/espresso-editor" --headless --version 2>/dev/null | grep -q '^espresso-server [0-9]'; then
        pass "run headless, its server prints its version"
    else
        fail "run headless (--headless --version), its server prints no version"
    fi
    rm -rf "$work"
}

audit_linux() {
    local image=${package:-$(ls build-package-linux/espresso-*.AppImage 2>/dev/null | head -n 1)}
    [ -n "$image" ] && [ -f "$image" ] || die "no AppImage; build it with scripts/appimage.sh"
    image=$(cd "$(dirname "$image")" && pwd)/$(basename "$image")
    local machine elf
    machine=$(uname -m)
    elf=$(file -b "$image")
    case "$elf" in
        *ELF*x86-64* | *ELF*x86_64*) [ "$machine" = x86_64 ] && pass "the AppImage is ELF for $machine" ||
            fail "the AppImage is $elf, not for $machine" ;;
        *ELF*aarch64* | *ELF*ARM\ aarch64*) [ "$machine" = aarch64 ] && pass "the AppImage is ELF for $machine" ||
            fail "the AppImage is $elf, not for $machine" ;;
        *) fail "the AppImage is not ELF: $elf" ;;
    esac
    local work
    work=$(mktemp -d)
    (cd "$work" && "$image" --appimage-extract >/dev/null 2>&1) || { fail "the AppImage does not extract"; return 0; }
    local root="$work/squashfs-root"
    local bridge
    bridge=$(ls "$root"/usr/lib/libatk-bridge-2.0.so* "$root"/usr/lib/libatspi.so* 2>/dev/null || true)
    if [ -z "$bridge" ]; then
        pass "it leaves the accessibility bridge to the system (no libatk-bridge or libatspi)"
    else
        fail "it carries the accessibility bridge, which must match the system's: $(basename -a $bridge | tr '\n' ' ')"
    fi
    check_glibc "$root/usr/bin"
    check_desktop "$(ls "$root"/*.desktop 2>/dev/null | head -n 1)"
    if APPIMAGE_EXTRACT_AND_RUN=1 "$image" --headless --version 2>/dev/null | grep -q '^espresso-server [0-9]'; then
        pass "run headless, its server prints its version"
    else
        fail "run headless (--headless --version), its server prints no version"
    fi
    rm -rf "$work"
}

case "$(uname -s)" in
    Darwin) audit_mac ;;
    Linux) case "$package" in *.deb) audit_deb "$package" ;; *) audit_linux ;; esac ;;
    *) die "packages are made on Linux or macOS" ;;
esac
[ "$failures" -eq 0 ] && echo "the package passes" || echo "$failures failed"
[ "$failures" -eq 0 ]
