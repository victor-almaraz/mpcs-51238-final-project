#!/usr/bin/env bash
# Builds the web site without CMake or the C++ build: the landing page of
# site/ and the manual under docs/, in build/site/, as the `site` target
# does. Vercel runs it (vercel.json).
#
# Run from anywhere in the repository; see --help.

set -euo pipefail

usage() {
    cat <<'EOF'
usage: scripts/site.sh [-h]

Builds the web site into build/site/: site/'s landing page at the root and
the manual (docs/, with the C++ API from include/) under docs/. It needs
Python 3.13 or later and nothing else (on Amazon Linux, as Vercel builds,
the script installs python3.13 with dnf when it runs as root and finds no
such Python):

  - Doxygen: the one on the PATH, else 1.18.0 for Linux x86_64, downloaded
    from doxygen.nl and checked against its SHA-256;
  - Sphinx, MyST-Parser, and Breathe: the versions of docs/requirements.txt,
    in a virtual environment.

Doxygen and Sphinx run with the settings of the CMake `site` target
(cmake/Docs.cmake). The tools and intermediate files stay in
build/site-tools/. Exits non-zero on any warning from Sphinx.
EOF
}

case "${1:-}" in
    -h | --help) usage; exit 0 ;;
    "") ;;
    *) usage >&2; exit 2 ;;
esac

die() {
    echo "site.sh: $*" >&2
    exit 1
}

# The repository's root, from this script's place: a deployment's checkout
# may have no .git for git to ask.
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
work=build/site-tools
mkdir -p "$work"

version=$(sed -n 's/^    VERSION \([0-9][0-9.]*\)$/\1/p' CMakeLists.txt | head -n 1)
[ -n "$version" ] || die "no VERSION in CMakeLists.txt's project()"

# Python 3.13 or later (Sphinx 9.2's floor).
find_python() {
    local candidate
    for candidate in python3.15 python3.14 python3.13 python3; do
        if command -v "$candidate" >/dev/null &&
            "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 13))' 2>/dev/null; then
            echo "$candidate"
            return
        fi
    done
}
python=$(find_python)
if [ -z "$python" ] && command -v dnf >/dev/null && [ "$(id -u)" = 0 ]; then
    echo "Installing python3.13 with dnf" >&2
    dnf install -y -q python3.13 python3.13-pip >&2
    python=$(find_python)
fi
[ -n "$python" ] || die "Python 3.13 or later not found"

# Sphinx sets the environment's locale and stops when the system lacks it,
# as on Vercel's build machine: fall back to C.UTF-8, else C.
locale_works() { "$python" -I -c 'import locale; locale.setlocale(locale.LC_ALL, "")' 2>/dev/null; }
if ! locale_works; then
    export LC_ALL=C.UTF-8
    locale_works || export LC_ALL=C
fi

# Doxygen: the PATH's, else the pinned release, unpacked by Python.
doxygen=$(command -v doxygen || true)
if [ -z "$doxygen" ]; then
    [ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || die "Doxygen not found; install it (the download is for Linux x86_64)"
    doxygen="$root/$work/doxygen-1.18.0/bin/doxygen"
    if [ ! -x "$doxygen" ]; then
        echo "Downloading Doxygen 1.18.0" >&2
        "$python" -I - "$work" <<'EOF'
import hashlib, io, sys, tarfile, urllib.request
url = "https://www.doxygen.nl/files/doxygen-1.18.0.linux.bin.tar.gz"
sha256 = "14fa81bdc34171edb5f1f02b1d60e74802f0439b77fa44e592565d517d72df90"
request = urllib.request.Request(url, headers={"User-Agent": "espresso-site-build"})  # Python's own is refused
data = urllib.request.urlopen(request, timeout=120).read()
if hashlib.sha256(data).hexdigest() != sha256:
    sys.exit(f"site.sh: {url} does not match its SHA-256")
with tarfile.open(fileobj=io.BytesIO(data)) as archive:
    archive.extractall(sys.argv[1], filter="data")
EOF
    fi
fi

# Sphinx and its extensions, at the pinned versions.
if [ ! -x "$work/venv/bin/sphinx-build" ] || ! cmp -s docs/requirements.txt "$work/venv/requirements.txt"; then
    echo "Installing docs/requirements.txt" >&2
    rm -rf "$work/venv"
    "$python" -m venv "$work/venv"
    "$work/venv/bin/python" -m pip install --quiet --disable-pip-version-check -r docs/requirements.txt
    cp docs/requirements.txt "$work/venv/requirements.txt"
fi

# The C++ API as XML for Breathe: cmake/Docs.cmake's manual-xml settings.
rm -rf "$work/doxygen-xml"
cat >"$work/Doxyfile" <<EOF
PROJECT_NAME = espresso
PROJECT_NUMBER = $version
INPUT = $root/include
RECURSIVE = YES
FILE_PATTERNS = *.h
STRIP_FROM_PATH = $root
STRIP_FROM_INC_PATH = $root/include
OUTPUT_DIRECTORY = $root/$work/doxygen-xml
GENERATE_HTML = NO
GENERATE_LATEX = NO
GENERATE_XML = YES
JAVADOC_AUTOBRIEF = YES
STRIP_CODE_COMMENTS = NO
MACRO_EXPANSION = YES
EXPAND_ONLY_PREDEF = YES
PREDEFINED = ESPRESSO_NONBLOCKING=
WARN_IF_UNDOCUMENTED = NO
QUIET = YES
EOF
"$doxygen" "$work/Doxyfile"

# The manual: cmake/Docs.cmake's manual settings, warnings as errors.
rm -rf "$work/html"
"$work/venv/bin/sphinx-build" -b html -W --keep-going -q \
    -D "version=$version" -D "release=$version" \
    -D "breathe_projects.espresso=$root/$work/doxygen-xml/xml" \
    -d "$work/doctrees" docs "$work/html"

# The site: the landing page at the root, the manual under docs/.
rm -rf build/site
mkdir -p build/site
cp -R site/. build/site/
cp -R "$work/html" build/site/docs
echo "$root/build/site"
