# espresso

![tests](docs/badges/tests.svg)
![coverage](docs/badges/coverage.svg)

espresso is a Linux-first music workstation you program in Lisp. Build instruments and effect chains from primitives, then write how they play: acousmatic, aleatory, or automatic music. The client compiles a piece to an intermediate representation (IR), and a native C++ engine in the server plays it.

espresso targets Linux first: it is what its author runs, and it is often the only way to keep an old computer useful. espresso runs well on a nine-year-old laptop running Debian. With espresso and Audacity, an old Linux laptop is enough to make music, without an expensive synthesizer.

## Requirements

- CMake 3.25 or later, a C++20 compiler (GCC 12 or later, Clang 15 or later), and Git
- OpenSSL
- Linux: `pkg-config` and the ALSA and JACK development packages
- macOS: the Xcode Command Line Tools

[Installing](docs/guide/installing.md) lists the packages for each platform and the extra requirements of the GUI editor.

## Build

```bash
cmake -B build -S .
cmake --build build
ctest --test-dir build --output-on-failure
```

The build produces `build/bin/espresso-server` and `build/bin/espresso-client`. At configure time, CMake downloads the C++ libraries into `third_party/`. OpenSSL comes from the system. Cargo fetches the GUI editor's Rust crates.

## Documentation

| Document | Contents |
|---|---|
| [Installing](docs/guide/installing.md) | Requirements for each platform, building, the GUI editor, and the tests |
| [A first piece](docs/guide/first-piece.md) | Create a project, play a sine tone, change it while it plays, add a control on a page, and render it offline |
| [The GUI editor](docs/guide/gui-editor.md) | The desktop editor, and the client's sidecar mode that it uses |
| [Playing](docs/guide/playing.md) | Compiling, running the server with and without devices, seeds, and offline rendering |
| [Inputs and outputs](docs/guide/io.md) | What audio and MIDI devices, OSC, serial devices, web data, and pages need from the machine |
| [Performance](docs/guide/performance.md) | Threads, the Linux settings that decide whether blocks meet their deadlines, load, and the load test |
| [Troubleshooting](docs/guide/troubleshooting.md) | Symptoms, their messages, and their fixes |
| [Tutorials](docs/tutorials/instrument.md) | Four pieces built in stages: [a MIDI instrument with pedals](docs/tutorials/instrument.md), [live web data](docs/tutorials/web-data.md), [samples and grains](docs/tutorials/samples.md), and [clip loops](docs/tutorials/clips.md) |
| [Language reference](docs/language.md) | The Lisp dialect |
| [Standard library](docs/library.md) | Voices, instruments, effects, and modulators |
| [Primitives](docs/reference/primitives.md) | Every primitive's parameters, defaults, ranges, and ports |
| [IR format](docs/ir.md) | The intermediate representation the server plays |
| [Live data APIs](docs/resources/data-apis.md) | Public live data sources that need no account, with an example call for each |
| [Examples](examples/README.md) | Each example piece and how to run it |
| [C++ API](docs/reference/cpp.md) | The public headers in `include/espresso/`, one namespace per module, generated from their Doxygen comments |

Doxygen can also write the C++ API as standalone HTML in `build/docs/api/`, with `docs/api.md` as the main page:

```bash
cmake --build build --target docs
```

`docs/reference/primitives.md` is generated from the primitive tables in `src/metadata/primitiveSpec.cpp`. The interpreter test suite fails if the page does not match the tables. After changing the tables, regenerate the page:

```bash
cmake --build build --target primitive-reference
```

The manual combines the documents in `docs/` and the C++ API into one HTML site. Sphinx builds it, with MyST-Parser and Breathe, into `build/docs/html/`, which is not committed. The build fails on any warning. CMake does not download Sphinx or its extensions. Install the versions listed in `docs/requirements.txt`, for example in a virtual environment. If `sphinx-build` is not on the `PATH`, pass its location to CMake:

```bash
python3 -m venv build/docs-venv
build/docs-venv/bin/pip install -r docs/requirements.txt
cmake -B build -S . -DSPHINX_EXECUTABLE="$PWD/build/docs-venv/bin/sphinx-build"
cmake --build build --target manual
```

The `docs` target needs Doxygen. The `manual` and `site` targets need Doxygen and `sphinx-build`. A target whose tools are missing reports that it is skipped. `docs/index.md` is the manual's table of contents, and `docs/conf.py` is its configuration.

The web site is the landing page in `site/`, styled like the GUI editor, with the manual under `docs/`. The `site` target builds the manual and assembles the site in `build/site/`. Any static host can serve that folder unchanged:

```bash
cmake --build build --target site
```

`scripts/site.sh` builds the same site without CMake or the C++ build. It needs Python 3.13 or later. It takes Doxygen from the `PATH`, or downloads Doxygen 1.18.0 for Linux x86_64 and checks its SHA-256, and it installs the versions of `docs/requirements.txt` in a virtual environment under `build/site-tools/`:

```bash
scripts/site.sh
```

Vercel builds the site with that script. `vercel.json` sets the build command to `scripts/site.sh`, the output directory to `build/site`, no framework, and no install command. Vercel's build image is Amazon Linux 2023. When the script runs as root on a system with `dnf` and finds no Python 3.13 or later, it installs `python3.13` and `python3.13-pip` with `dnf`.

## License

AGPLv3. See `LICENSE`.
