# Definitions the repository's scripts share. Sourced, not run:
#
#   . "$(dirname "$0")/common.sh"
#
# It moves to the repository's root, which it sets as $root, and defines
# die, cpu_count, shared_sources, step, quietly, and with_progress.

# Prints "SCRIPT: MESSAGE" on standard error and exits with status 1.
die() {
    echo "$(basename "$0"): $*" >&2
    exit 1
}

root=$(git rev-parse --show-toplevel 2>/dev/null) || die "run inside the repository"
cd "$root" || die "cannot enter $root"

# The number of processors online, or 4 when the system does not say.
cpu_count() {
    getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4
}

# -DFETCHCONTENT_SOURCE_DIR_<NAME>=... for each dependency already
# downloaded into third_party/, so a new tree does not fetch it again.
shared_sources() {
    local src name
    for src in third_party/*-src; do
        [ -d "$src" ] || continue
        name=$(basename "$src" -src | tr '[:lower:]' '[:upper:]')
        echo "-DFETCHCONTENT_SOURCE_DIR_${name}=$root/$src"
    done
}

# Prints "[N/TOTAL] MESSAGE" on standard error: the steps of a script.
step() {
    printf '[%s/%s] %s\n' "$1" "$2" "$3" >&2
}

# Runs a command with its output in LOG. On failure it prints the log's last
# lines and its path on standard error, and returns the command's status.
quietly() {
    local log=$1 status=0
    shift
    "$@" >"$log" 2>&1 || status=$?
    if [ "$status" -ne 0 ]; then
        tail -n 40 "$log" >&2
        echo "$(basename "$0"): the full output is in $log" >&2
    fi
    return "$status"
}

# Runs a build whose output carries Ninja's "[DONE/TOTAL] ..." lines. On a
# terminal, those lines become one progress bar on standard error and every
# other line, such as a compiler's error, is printed as it is; elsewhere the
# output passes unchanged. Returns the command's status.
with_progress() {
    if [ ! -t 2 ]; then
        "$@"
        return
    fi
    local columns
    columns=$(tput cols 2>/dev/null || echo 80)
    "$@" 2>&1 | awk -v columns="$columns" '
        function bar(n, c,    s) { s = ""; while (n-- > 0) s = s c; return s }
        /^\[[0-9]+\/[0-9]+\] / {
            match($0, /^\[[0-9]+\/[0-9]+\]/)
            split(substr($0, 2, RLENGTH - 2), count, "/")
            done = count[1] + 0; total = count[2] + 0
            filled = total > 0 ? int(30 * done / total) : 0
            line = sprintf("[%s%s] %3d%% %d/%d %s", bar(filled, "#"), bar(30 - filled, "-"),
                           total > 0 ? int(100 * done / total) : 0, done, total, substr($0, RLENGTH + 2))
            printf "\r\033[K%s", substr(line, 1, columns - 1) > "/dev/stderr"
            fflush("/dev/stderr"); drawn = 1
            next
        }
        {
            if (drawn) { printf "\r\033[K" > "/dev/stderr"; drawn = 0 }
            print > "/dev/stderr"
        }
        END { if (drawn) printf "\n" > "/dev/stderr" }'
}
