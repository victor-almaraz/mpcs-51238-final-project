// The client's command line: its usage, `--compile`, `--page`, `--help`,
// `--version`, and the sidecar's options. main() runs the sidecar on the
// options; everything before it is here, under test.

#pragma once

#include <ostream>
#include <span>
#include <string_view>
#include <variant>

#include "serve.h"

namespace client {

/// Writes the client's usage to @p out.
void usage(std::ostream& out);

/// What a command line leaves to do: serve the GUI editor's requests with
/// these options (serve.h), or exit with this status, the command having
/// run.
using outcome = std::variant<serveOptions, int>;

/// Runs the command line @p args, the program's name first, up to the
/// editor. With `--compile FILE [--root DIR] [--entry NAME] [--seed N]`,
/// writes the IR of FILE's piece to @p out, or its errors to @p err, and
/// gives 0, or 1 when FILE or its project file cannot be read or does not
/// compile. `--page FILE` with the same options writes instead the page
/// drawn from the piece's layout (dsl-ui.md §8), or gives 1 when the
/// piece has none. `--help` and `--version` write to @p out and give 0. A refused
/// argument, or a project root that is not a directory, is reported on
/// @p err and gives 2. `--serve [--port N]` gives the sidecar's options
/// (tauri-editor.md §4). Any other command line writes the usage to @p err
/// and gives 2.
outcome run(std::span<const std::string_view> args, std::ostream& out, std::ostream& err);

}  // namespace client
