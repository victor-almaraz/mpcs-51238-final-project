# Installing

This chapter shows how to download Espresso, or build the server, the client, and the GUI editor from source. [Packaging and testing](packaging.md) shows how to build the packages and run the test suite.

From source, Espresso builds with CMake. The build produces two programs in `build/bin/`: the server, `espresso-server`, and the client, `espresso-client`. It also prepares the GUI editor, which Cargo builds. The programs run from the build directory. The build has no install step.

Linux is the release platform. On macOS, the same programs build and run from the build directory. `scripts/macos-app.sh` packages them as a signed application bundle ([Packaging and testing](packaging.md#package-the-editor)).

## Download

Each release on the [releases page](https://github.com/victor-almaraz/mpcs-51238-final-project/releases/latest) holds the packages for x86_64 computers and a `SHA256SUMS` file:

| Package | System | Install |
|---|---|---|
| `espresso-VERSION-x86_64.dmg` | macOS 13 or later | Open the disk image and drag Espresso to Applications |
| `espresso-VERSION-x86_64.AppImage` | Linux with glibc 2.35 or later | Make it executable with `chmod +x`, and run it |
| `espresso_VERSION_amd64.deb` | Ubuntu 22.04 or later, Debian 12 or later | `sudo apt install ./espresso_VERSION_amd64.deb` |

Check a download against `SHA256SUMS` in the folder that holds both. On Linux:

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

On macOS:

```bash
shasum -a 256 -c --ignore-missing SHA256SUMS
```

The macOS application is signed ad hoc, so macOS asks before opening it the first time. Allow it in System Settings › Privacy & Security with Open Anyway, or, on macOS 14 and earlier, Control-click it and choose Open. The `.deb` recommends PipeWire's JACK interface (`pipewire-jack`) or JACK's library (`libjack-jackd2-0`), through which the server opens audio devices.

After installing, start Espresso from the applications menu or Launchpad, or run the AppImage. The `.deb` installs `espresso-editor`, `espresso-server`, and `espresso-client` in `/usr/bin`, and the macOS application holds them in `Espresso.app/Contents/MacOS/`. With a package installed, continue at [A first piece](first-piece.md). The rest of this chapter builds Espresso from source.

## Requirements

Check that these tools are installed before the first build.

- CMake 3.25 or later
- A C++20 compiler: GCC 12 or later, or Clang 15 or later
- Git, which CMake uses to download the libraries
- OpenSSL, for libcurl's TLS
- Optional: Ninja, Doxygen, Valgrind

At configure time, CMake downloads the libraries into `third_party/`. Each library is pinned to a release or a commit:

- In every build: nlohmann/json, json-schema-validator, PFFFT, stb, dr_libs, and libcurl
- With the server: JUCE
- With the tests: Catch2

When the GUI editor is enabled, CMake also downloads the editor's web packages (CodeMirror 6 and marked) and its fonts. Each is pinned by version and checksum. The C and C++ libraries build as part of the project and link statically.

### Install the packages on Linux

Install these packages so that the server can open audio and MIDI devices on Linux. The server opens devices through JUCE, which needs the ALSA and JACK headers and `pkg-config`, and builds a helper tool that needs the FreeType and Fontconfig headers. On Debian and Ubuntu:

```bash
sudo apt install build-essential cmake ninja-build git pkg-config libasound2-dev libjack-jackd2-dev libssl-dev libfreetype-dev libfontconfig-dev
```

Other distributions use different names for the same packages. The build needs a compiler, CMake, Git, `pkg-config`, and the development packages for ALSA, JACK, OpenSSL, FreeType, and Fontconfig.

On Ubuntu 22.04, the packages above provide GCC 11 and CMake 3.22, both older than the requirements. Install GCC 12 and a recent CMake from PyPI:

```bash
sudo apt install g++-12 python3-pip
pip3 install --user cmake
```

`pip3` installs CMake in `~/.local/bin`. Put that directory first in `PATH`, so that every `cmake` command runs that version, and configure a new build tree with GCC 12. CMake reads `CC` and `CXX` only when it configures a tree, so remove a `build/` that GCC 11 configured first:

```bash
export PATH="$HOME/.local/bin:$PATH"
CC=gcc-12 CXX=g++-12 cmake -B build -S . -G Ninja
```

CMake stops with an error when the compiler is older than GCC 12 or Clang 15.

At run time, the server connects to PipeWire through PipeWire's JACK interface (`pipewire-jack`), or to a JACK server. When neither lists a device, the server falls back to ALSA ([Playing](playing.md#the-server)). Real-time scheduling needs an rtprio limit, such as the one that `/etc/security/limits.d/` grants to the `audio` group ([Performance](performance.md#tune-the-linux-system)).

### Install the tools on macOS

Install these tools to build on macOS.

- Xcode Command Line Tools (`xcode-select --install`), which provide Apple clang 15 or later and the macOS SDK
- CMake, Ninja, and OpenSSL from Homebrew: `brew install cmake ninja openssl@3`
- Optional: Homebrew LLVM (`brew install llvm`) for clang-format, clang-tidy, and RealtimeSanitizer, which Apple's toolchain does not include

CMake finds Homebrew's `openssl@3` in `/opt/homebrew` or `/usr/local`. To use an OpenSSL in another location, set `-DOPENSSL_ROOT_DIR=DIR`. The server uses Core Audio through JUCE and does not use JACK or ALSA. Audio input needs microphone permission for the application that started the server: Espresso, or the terminal for a server started from one (System Settings › Privacy & Security › Microphone). Without this permission, the server runs with no inputs.

## Build Espresso

Run these commands to download the source and build the server and the client.

```bash
git clone https://github.com/victor-almaraz/mpcs-51238-final-project.git espresso
cd espresso
cmake -B build -S . -G Ninja
cmake --build build
```

The first configure downloads the libraries, and the first build compiles them. The programs are `build/bin/espresso-server` and `build/bin/espresso-client`. The `--version` option prints a program's version.

| Option | Default | Effect |
|---|---|---|
| `ESPRESSO_BUILD_SERVER` | `ON` | Builds the server and downloads JUCE |
| `ESPRESSO_BUILD_CLIENT` | `ON` | Builds the client |
| `ESPRESSO_BUILD_EDITOR` | The value of `ESPRESSO_BUILD_CLIENT` | Prepares the GUI editor. Fetches its web packages and copies the client and the server to `src/apps/editor/src-tauri/binaries/` |
| `ESPRESSO_BUILD_TESTS` | `ON` | Builds the Catch2 suite |
| `ESPRESSO_WARNINGS_AS_ERRORS` | `OFF` | Adds `-Werror` |
| `ESPRESSO_COVERAGE` | `OFF` | Instruments the project's targets for LLVM source-based coverage (Clang only) and adds the `coverage-badge` target |

Set options at configure time, for example `cmake -B build -S . -DESPRESSO_BUILD_TESTS=OFF`.

The build type is Debug unless `CMAKE_BUILD_TYPE` specifies another. A Debug build compiles the engine without optimization. To play heavy pieces live, use a Release build in a separate build tree:

```bash
cmake -B build-release -S . -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build-release
```

## Build the GUI editor

Build the GUI editor after the C++ build. The GUI editor is a Tauri application that runs the client. In addition to the C++ build, it needs:

- Rust 1.90 or later, with Cargo. Install it with [rustup](https://rustup.rs): the `rustc` and `cargo` packages of Debian 12 and Ubuntu 22.04 are older than 1.90 and cannot build the editor
- Tauri's command-line tool: `cargo install tauri-cli --locked`
- On Linux, the WebKitGTK and libsoup development packages: `libwebkit2gtk-4.1-dev` and `libsoup-3.0-dev` on Debian and Ubuntu

After `cmake --build build`, run Cargo to build the editor and open it:

```bash
cd src/apps/editor/src-tauri
cargo tauri dev
```

`cargo tauri build` builds the application's executable, `espresso-editor`, in release mode. The executable is written to `src/apps/editor/src-tauri/target/release/`. The editor window starts `espresso-server` and the client itself ([The GUI editor](gui-editor.md)).
