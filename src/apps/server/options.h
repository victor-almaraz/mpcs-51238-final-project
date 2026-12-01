// The server's command-line options: their defaults, the usage text, the
// parser, and the engine options they give. Has no JUCE dependency, so the
// server's tests link it.

#pragma once

#include <cstdint>
#include <memory>
#include <optional>
#include <ostream>
#include <span>
#include <string>
#include <string_view>

#include <espresso/primitives/engine.h>
#include <espresso/protocol/messages.h>
#include <espresso/protocol/resources.h>

#include "cores.h"

namespace server {

/// The server's options, each at its default until parse() reads it.
struct options {
    std::uint16_t port = protocol::defaultServerPort;  ///< `--port`: the protocol's UDP port
    std::string device;                                ///< `--device`: the audio device's name
    std::string inputDevice;  ///< `--input-device`: the input device's name; empty: `--device`'s
    double sampleRate = 48000.0;                       ///< `--sample-rate`, in hertz
    int blockSize = 256;                               ///< `--block-size`, in samples
    int inputs = 2;                                    ///< `--inputs`: device input channels
    int outputs = 2;                                   ///< `--outputs`: output channels
    bool noAudio = false;                              ///< `--no-audio`: the engine runs on a timer
    bool pageLan = false;      ///< `--page-lan`: the page listener binds every interface (io.md §12.8)
    /// `--page-port`: the port pages are served on, in place of the playing
    /// plan's page port; 0 takes a free port. None: the plan's.
    std::optional<std::uint16_t> pagePort;
    bool verbose = false;      ///< `--verbose`: protocol traffic and OSC output on standard output
    bool listDevices = false;  ///< `--list-devices`
    std::string render;        ///< `--render`: the IR file to render offline; empty: serve
    std::string play;          ///< `--play`: the IR file to play at startup; empty: none
    std::string out;           ///< `--out`: the WAVE file a render writes
    std::string events;        ///< `--events`: timed messages a render delivers; empty: none
    std::string input;  ///< `--input`: an audio file a render takes as its device input; empty: silence
    double seconds = 10.0;     ///< `--seconds`: a render's length
    bool profile = false;      ///< `--profile`: a render prints where the nodes' time went
    /// `--root`: the project of `--play` or `--render`, whose files they
    /// read and under which their saves are written. A server without
    /// `--play` reads only the files clients send (m10.md §3.2.5).
    std::string root = ".";
    /// `--buffer-memory`: the bound on live buffers, in MiB (samples.md
    /// §5.6).
    int bufferMemory = 1024;
    /// `--threads`: the threads that run a block (threads.md §7.1).
    int threads = defaultThreads();
    /// `--worker-spin`, in microseconds (threads.md §6.5).
    int workerSpin = static_cast<int>(primitives::defaultWorkerSpin.count());
};

/// Writes the usage text to @p out.
void usage(std::ostream& out);

/// Reads @p args, the arguments of main() with the program's name first,
/// into @p o. Returns the exit code when the program should stop: 0 after
/// `-h`, `--help`, or `--version`, which write the usage, or @p version and
/// a line feed, to @p out; 2 after an option it refuses, which it names on
/// @p errors with the value refused, followed by the usage, or after a
/// `--render` without `--out`. Options after the one that stops are not
/// read. Nothing when the program should go on.
std::optional<int> parse(std::span<const std::string_view> args, options& o, std::string_view version,
                         std::ostream& out, std::ostream& errors);

/// The engine's options for @p o at @p sampleRate and @p blockSize:
/// samples from @p resources, the files the client sent, when given, else
/// under `--root`; the buffer memory bound; and the threads. Workers are
/// given real-time priority in a live engine, not in an offline render.
primitives::engineOptions
engineOptionsFor(const options& o, double sampleRate, int blockSize,
                 std::shared_ptr<const protocol::resourceStore> resources = nullptr);

}  // namespace server
