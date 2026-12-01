# Packaging and testing

This chapter shows how to build the release packages and how to check a build with the test suite and the LLVM tools. It assumes a build from source ([Installing](installing.md)).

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
