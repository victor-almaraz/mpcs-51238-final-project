// Client entry point: the GUI editor's sidecar and the compiler's command line.
//
// Usage: espresso-client --compile FILE [--root DIR] [--entry NAME] [--seed N]
//        espresso-client --page FILE [--root DIR] [--entry NAME] [--seed N]
//        espresso-client --serve [--port N]

#include <iostream>
#include <utility>
#include <variant>

#include "../arguments.h"
#include "commandLine.h"
#include "serve.h"

// The command line runs in client::run (commandLine.h); the sidecar, which
// needs the process's standard input and output, runs here.
int main(int argc, char** argv) {
    auto outcome = client::run(apps::arguments(argc, argv), std::cout, std::cerr);
    if (std::holds_alternative<int>(outcome)) return std::get<int>(outcome);
    return client::serve(std::cin, std::cout, std::move(std::get<client::serveOptions>(outcome)));
}
