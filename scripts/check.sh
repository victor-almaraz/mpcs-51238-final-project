#!/usr/bin/env bash
# The gate for the remaining work (local-docs/harness.md, step 8; AGENTS.md
# "Definition of done"): every check in one command.
#
# Run from anywhere in the repository; see --help.

set -uo pipefail

usage() {
    cat <<'EOF'
usage: scripts/check.sh [--quick] [--package] [-j N]

Runs every check, in order, and prints a summary:

  build       cmake --build build
  suite       the Catch2 suite, the page and editor tests, and the CLI
              and audit fixtures (ctest); rewrites the test badge
  format      git clang-format --diff on the changed C++
  tidy        clang-tidy on the changed C++ files
  manual      the manual, warnings as errors
  controls    the control audit (scripts/audit-controls.py)
  sound       the sound audit (scripts/audit-sound.py)
  pages       the page audit (scripts/audit-pages.py)
  layout      the layout audit of the pages and the web site, with long
              labels (cmake --build build --target site, then
              scripts/audit-layout.py)
  package     with --package: builds the app (scripts/macos-app.sh on
              macOS, scripts/appimage.sh on Linux) and audits it
              (scripts/audit-package.sh)

"Changed" C++ is what differs from the branch's upstream, or from HEAD
without one, committed or not. A check that fails does not stop the
ones after it; the details are in build/audit/check/, one log a check.

options:
  --quick     skip the control, sound, page, and layout audits (minutes each)
  --package   build and audit the package too
  -j N        parallel jobs (default: the number of CPUs)
  -h, --help  show this help

environment:
  LLVM_BIN    directory holding clang-format and clang-tidy (default:
              Homebrew's LLVM on macOS, else the PATH)

Exits 1 when any check fails.
EOF
}

. "$(dirname "$0")/common.sh"

quick=false
package=false
jobs=$(cpu_count)
while [ $# -gt 0 ]; do
    case "$1" in
        --quick) quick=true ;;
        --package) package=true ;;
        -j) [ $# -ge 2 ] || die "-j needs a number"; jobs=$2; shift ;;
        -h | --help) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
    shift
done

for llvm in "${LLVM_BIN:-}" /opt/homebrew/opt/llvm/bin /usr/local/opt/llvm/bin; do
    [ -n "$llvm" ] && [ -x "$llvm/clang-tidy" ] && { PATH="$llvm:$PATH"; break; }
done
export PATH

logs="$root/build/audit/check"
mkdir -p "$logs"
results=()
failed=0

# Runs check NAME with the command after it, its output in NAME.log.
run() {
    local name=$1 status=0 start=$SECONDS
    shift
    printf '%-9s ...' "$name" >&2
    "$@" >"$logs/$name.log" 2>&1 || status=$?
    local took=$((SECONDS - start))
    if [ "$status" -eq 0 ]; then
        printf '\r%-9s ok (%ss)\n' "$name" "$took" >&2
        results+=("ok      $name")
    else
        printf '\r%-9s FAILED (%ss): %s\n' "$name" "$took" "$logs/$name.log" >&2
        tail -n 15 "$logs/$name.log" | sed 's/^/          /' >&2
        results+=("FAILED  $name")
        failed=$((failed + 1))
    fi
}

skip() {
    printf '%-9s skipped: %s\n' "$1" "$2" >&2
    results+=("skipped $1 ($2)")
}

base=$(git rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' 2>/dev/null || echo HEAD)
changed_cpp() {
    { git diff --name-only "$base" -- '*.cpp' '*.h'; git ls-files --others --exclude-standard -- '*.cpp' '*.h'; } |
        sort -u | grep -E '^(src|include|tests)/' | while read -r f; do [ -f "$f" ] && echo "$f"; done
}

run build cmake --build build -j "$jobs"
run suite scripts/badges.sh --tests -j "$jobs"

if command -v git-clang-format >/dev/null || command -v clang-format >/dev/null; then
    run format sh -c "out=\$(git clang-format --extensions cpp,h --diff '$base' 2>&1); echo \"\$out\";
                      case \"\$out\" in *'did not modify'*|*'no modified files'*|'') exit 0 ;; *) exit 1 ;; esac"
else
    skip format "clang-format not found"
fi

files=$(changed_cpp)
if [ -z "$files" ]; then
    skip tidy "no changed C++"
elif command -v clang-tidy >/dev/null; then
    sysroot=()
    [ "$(uname -s)" = Darwin ] && sysroot=(--extra-arg="-isysroot$(xcrun --show-sdk-path)")
    # A header has no compile command of its own: clang-tidy takes the nearest file's, so the database it reads
    # holds only the C++ files, never a C dependency's, whose -x c would parse a header as C.
    mkdir -p "$logs/tidy"
    python3 -I -c 'import json, sys
entries = json.load(open(sys.argv[1]))
json.dump([e for e in entries if not e["file"].endswith(".c")], open(sys.argv[2], "w"))' \
        build/compile_commands.json "$logs/tidy/compile_commands.json"
    # shellcheck disable=SC2086 # one argument per file
    run tidy sh -c "clang-tidy -p '$logs/tidy' -quiet ${sysroot[*]} $(echo $files) 2>&1 | tee /dev/stderr |
                    grep -E 'warning:|error:' && exit 1 || exit 0"
else
    skip tidy "clang-tidy not found"
fi

run manual cmake --build build --target manual

if $quick; then
    skip controls "--quick"
    skip sound "--quick"
    skip pages "--quick"
    skip layout "--quick"
else
    run controls python3 -I scripts/audit-controls.py -j "$jobs"
    run sound python3 -I scripts/audit-sound.py -j "$jobs"
    run pages python3 -I scripts/audit-pages.py
    run layout sh -c "cmake --build build --target site && python3 -I scripts/audit-layout.py"
fi

if $package; then
    case "$(uname -s)" in
        Darwin) run package sh -c "scripts/macos-app.sh -j $jobs && scripts/audit-package.sh" ;;
        Linux) run package scripts/appimage.sh -j "$jobs" ;;
    esac
else
    skip package "without --package"
fi

printf '%s\n' "${results[@]}" | tee "$logs/summary.txt"
if [ "$failed" -eq 0 ]; then
    echo "every check passes"
else
    echo "$failed failed"
    exit 1
fi
