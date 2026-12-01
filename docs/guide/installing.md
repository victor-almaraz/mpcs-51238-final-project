# Installing

This chapter shows how to download Espresso, build the server and client from source, build the GUI editor, and run the test suite.

From source, Espresso builds with CMake. The build produces two programs in `build/bin/`: the server, `espresso-server`, and the client, `espresso-client`. It also prepares the GUI editor, which Cargo builds. The programs run from the build directory. The build has no install step.

Linux is the release platform. On macOS, the same programs build and run from the build directory. `scripts/macos-app.sh` packages them as a signed application bundle ([Package the editor](#package-the-editor)).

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

The macOS application is signed ad hoc, so macOS asks before opening it the first time ([Package the editor](#package-the-editor)).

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

- Rust 1.90 or later, with Cargo
- Tauri's command-line tool: `cargo install tauri-cli --locked`
- On Linux, the WebKitGTK and libsoup development packages: `libwebkit2gtk-4.1-dev` and `libsoup-3.0-dev` on Debian and Ubuntu

After `cmake --build build`, run Cargo to build the editor and open it:

```bash
cd src/apps/editor/src-tauri
cargo tauri dev
```

`cargo tauri build` builds the application's executable, `espresso-editor`, in release mode. The executable is written to `src/apps/editor/src-tauri/target/release/`. The editor window starts `espresso-server` and the client itself ([The GUI editor](gui-editor.md)).

## Package the editor

Package the GUI editor with a Release server and client to run it outside the source tree. Each package takes one command.

Build the Linux packages, an AppImage and a Debian package:

```bash
scripts/appimage.sh
```

With Docker installed, on Linux or macOS, the script builds in an Ubuntu 22.04 container that it prepares, and the host needs nothing else. Without Docker, on Linux, the script builds with the host's tools: the requirements of the C++ build and of the GUI editor, and `file`, `patchelf`, and binutils. The glibc of that host sets the oldest glibc the packages run on, and the package audit fails a build that needs one newer than 2.35. `--native` builds on the host even when Docker is installed. The script prints the packages' paths, `build-package-linux/espresso-VERSION-ARCH.AppImage` and `build-package-linux/espresso_VERSION_DEBARCH.deb`, where ARCH is the machine's architecture, such as `x86_64`, and DEBARCH is its Debian name, such as `amd64`.

The AppImage carries the editor's libraries, except the accessibility bridge (`libatk-bridge` and `libatspi`), which must match the system's and comes from it. Built with Docker, it runs on distributions with glibc 2.35 or later. The Debian package installs the editor, the server, and the client in `/usr/bin`, and the editor in the desktop's application list. It names the libraries it needs as packages, which `apt` installs with it, and installs on Ubuntu 22.04 and later, and Debian 12 and later:

```bash
sudo apt install ./build-package-linux/espresso_VERSION_DEBARCH.deb
```

The package recommends PipeWire's JACK interface (`pipewire-jack`) or JACK's library (`libjack-jackd2-0`), through which the server opens audio devices ([Playing](playing.md#the-server)).

`scripts/appimage.sh` checks both packages with `scripts/audit-package.sh`: their architecture, the newest glibc they need, their desktop files, and a headless run; that the AppImage carries no accessibility bridge; and that the Debian package installs the three programs in `/usr/bin` and depends on the packages they need. A failed check fails the build. The script then writes the SHA-256 of both packages to `build-package-linux/SHA256SUMS`. Check a download against it in the folder that holds both:

```bash
sha256sum -c SHA256SUMS
```

Build the macOS application:

```bash
scripts/macos-app.sh
```

The script needs the requirements of the C++ build and of the GUI editor. It writes the application bundle, `build-package/Espresso.app`, a disk image that holds it, `build-package/espresso-VERSION-ARCH.dmg`, and the disk image's SHA-256, `build-package/SHA256SUMS`, and prints the three paths. On a Mac, `shasum -a 256 -c SHA256SUMS` checks a downloaded disk image against it. The bundle is built for the Mac's own architecture. OpenSSL links statically, and the programs load only libraries that come with macOS, so the application runs on a Mac without Homebrew.

By default the script signs the bundle ad hoc. The application then opens without a warning on the Mac that built it. On another Mac, macOS asks before opening it the first time. Allow it in System Settings › Privacy & Security with Open Anyway, or, on macOS 14 and earlier, Control-click it and choose Open.

To make the application open without a warning on any Mac, sign it with a Developer ID and have Apple notarize it. Both need a membership in the Apple Developer Program:

1. Install a Developer ID Application certificate in the keychain.
2. Store the notarization credentials once, with an app-specific password for the Apple ID:

   ```bash
   xcrun notarytool store-credentials espresso-notary --apple-id APPLE_ID --team-id TEAM_ID
   ```

3. Run the script with the identity and the profile:

   ```bash
   ESPRESSO_SIGN_IDENTITY="Developer ID Application: NAME (TEAM_ID)" ESPRESSO_NOTARY_PROFILE=espresso-notary scripts/macos-app.sh
   ```

The script signs the programs and the bundle with the hardened runtime, signs the disk image, sends the disk image to Apple, and staples the accepted ticket to the image and the bundle.

Check a built application with the package audit:

```bash
scripts/audit-package.sh
```

On macOS, it checks the programs' architectures and libraries, the minimum macOS in the Info.plist against what the programs need, the microphone usage description, and the signature. It then launches the application, checks that the server starts with no project, stops the application as `kill` does, and checks that the server exits within the editor's 3 s wait, printing how long it took. The launch opens the editor's window for a few seconds; `--no-launch` skips it.

## Run the tests

Run the test suite to check a build.

```bash
ctest --test-dir build --output-on-failure
```

The test executables are in `build/tests/`, one for each module. Each executable runs on its own.

`scripts/badges.sh` builds the project, runs the suite, and rewrites the two badges in `README.md`. It also adds any missing badge line under the README's title. The script exits with a non-zero status when a build or a test fails:

```bash
scripts/badges.sh
```

| Badge | Build tree | Target | Content |
|---|---|---|---|
| `docs/badges/tests.svg` | `build/` | `test-badge` | Passed tests, counted from a JUnit report (`build/Testing/test-badge.xml`) |
| `docs/badges/coverage.svg` | `build-coverage/` | `coverage-badge` | Line coverage of `src/` and `include/`, from LLVM source-based coverage |

On first use, the script configures the coverage tree with Clang and `-DESPRESSO_COVERAGE=ON`. `LLVM_BIN` selects the directory that contains `clang++`, `llvm-profdata`, and `llvm-cov`. The options `--tests` and `--coverage` each regenerate one badge. `-j N` sets the number of parallel build jobs, and `--help` lists every option.

### Use the LLVM tools on macOS

Pass the SDK path to the LLVM tools to run clang-tidy and RealtimeSanitizer on macOS. clang-tidy takes the path as an extra argument:

```bash
run-clang-tidy -p build -quiet -extra-arg=-isysroot$(xcrun --show-sdk-path) "^$PWD/(src|include|tests)/"
```

The RealtimeSanitizer tree takes the path in its compiler flags and uses Homebrew's C and C++ compilers:

```bash
cmake -B build-rtsan -S . -G Ninja -DFETCHCONTENT_BASE_DIR="$PWD/build-rtsan/_deps" -DCMAKE_C_COMPILER="$(brew --prefix llvm)/bin/clang" -DCMAKE_CXX_COMPILER="$(brew --prefix llvm)/bin/clang++" -DCMAKE_CXX_FLAGS="-fsanitize=realtime -Wfunction-effects -isysroot $(xcrun --show-sdk-path)" -DESPRESSO_BUILD_SERVER=OFF -DESPRESSO_BUILD_CLIENT=OFF
```

On macOS, AddressSanitizer runs without leak detection, because LeakSanitizer does not support macOS. Set `ASAN_OPTIONS=detect_leaks=0` when running the test executables. Valgrind is not available on current versions of macOS, so leak checks run on Linux.
