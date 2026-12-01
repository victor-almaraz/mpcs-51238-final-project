# One Catch2 executable per module, build/tests/<module>_tests, and
# build/tests/network_tests for the libcurl transport.

include(Catch)

# Every Catch2 case has a timeout, so a test that waits forever fails
# instead of hanging ctest. The slowest case, the server's thread-count
# renders, takes about 12 s in Debug alone and longer under a parallel
# ctest; the timeout only catches a hang. Sanitizer trees run their
# executables directly, without ctest.
set(ESPRESSO_TEST_TIMEOUT 300)

# espresso_add_tests(<suite> [LINKS <library>]): the cases in
# tests/<suite>/ as build/tests/<suite>_tests, linked with the module
# espresso::<suite>, or with LINKS when the suite is not a module's.
function(espresso_add_tests module)
    cmake_parse_arguments(ARG "" "LINKS" "" ${ARGN})
    if(NOT ARG_LINKS)
        set(ARG_LINKS espresso::${module})
    endif()
    set(target ${module}_tests)
    file(GLOB_RECURSE sources CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/${module}/*.cpp")
    if(NOT sources)
        return()  # a module without tests
    endif()
    add_executable(${target} ${sources})
    target_link_libraries(${target} PRIVATE ${ARG_LINKS} Catch2::Catch2WithMain)
    target_include_directories(${target} PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
    target_compile_definitions(${target} PRIVATE ESPRESSO_SOURCE_DIR="${PROJECT_SOURCE_DIR}")
    set_target_properties(${target} PROPERTIES
        RUNTIME_OUTPUT_DIRECTORY "${PROJECT_BINARY_DIR}/tests")
    espresso_set_warnings(${target})
    # Catch2 tags become CTest labels: `[network]` marks a test that opens
    # local sockets (io.md §14.4).
    catch_discover_tests(${target} TEST_PREFIX "${module}: " ADD_TAGS_AS_LABELS
        PROPERTIES TIMEOUT ${ESPRESSO_TEST_TIMEOUT})
    set_property(GLOBAL APPEND PROPERTY ESPRESSO_TEST_TARGETS ${target})
endfunction()

foreach(module metadata ir page protocol primitives interpreter workspace server client)
    espresso_add_tests(${module})
endforeach()
# The server suite also renders pieces written with the standard library,
# compiled from source.
if(TARGET server_tests)
    target_link_libraries(server_tests PRIVATE espresso::interpreter)
endif()
# docs/reference/primitives.md is written from the primitive tables; the
# interpreter suite fails when it differs, and this target rewrites it.
if(TARGET interpreter_tests)
    add_custom_target(primitive-reference
        COMMAND interpreter_tests "[.update-primitive-reference]"
        COMMENT "Writing docs/reference/primitives.md from the primitive tables"
        VERBATIM)
endif()
# The libcurl transport's test runs in an executable of its own. On
# macOS, curl_global_init() leaves libdispatch threads that nothing can
# join, and ThreadSanitizer kills the child of any later fork in the same
# process that starts a thread, as the server suite's signal tests do
# (lessons.md, "System libraries leave threads behind"). Apart, both keep
# ThreadSanitizer's default fork check.
espresso_add_tests(network LINKS espresso::server)

# Command-line checks of the executables: each refused value must name the
# option, whatever the exit code. They also add the executables to
# test-badge's dependencies.
#
# The timeout allows for a new executable's first launch: macOS scans a
# freshly linked binary before it runs, which took 3 to 6 s here with the
# suite running in parallel, and every CLI test after a relink waits for
# it. Later launches take milliseconds; the timeout only catches a hang.
set(ESPRESSO_CLI_TEST_TIMEOUT 60)
function(espresso_add_cli_test name target expected)
    add_test(NAME "apps: ${name}" COMMAND ${target} ${ARGN})
    set_tests_properties("apps: ${name}" PROPERTIES PASS_REGULAR_EXPRESSION "${expected}"
        TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
    set_property(GLOBAL APPEND PROPERTY ESPRESSO_TEST_TARGETS ${target})
endfunction()

set(cliProject "${CMAKE_CURRENT_SOURCE_DIR}/cli/project")
# The page helper's script, where a JavaScript engine is at hand: macOS's
# JavaScriptCore through osascript. Elsewhere it is checked in a browser
# (io.md §15.1).
find_program(ESPRESSO_OSASCRIPT osascript)
if(ESPRESSO_OSASCRIPT)
    add_test(NAME "page: espresso.js sends receives and reconnects (io.md 12.9)"
        COMMAND "${ESPRESSO_OSASCRIPT}" -l JavaScript "${CMAKE_CURRENT_SOURCE_DIR}/page/espresso_test.js"
                "${PROJECT_SOURCE_DIR}/src/apps/server/espresso.js")
    set_tests_properties("page: espresso.js sends receives and reconnects (io.md 12.9)" PROPERTIES
        PASS_REGULAR_EXPRESSION "espresso.js: ok" TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
    add_test(NAME "page: espresso-ui.js maps positions to values and formats them (ui.md 5.2)"
        COMMAND "${ESPRESSO_OSASCRIPT}" -l JavaScript "${CMAKE_CURRENT_SOURCE_DIR}/page/controls_values_test.js"
                "${PROJECT_SOURCE_DIR}/src/apps/server/espresso-ui.js")
    set_tests_properties("page: espresso-ui.js maps positions to values and formats them (ui.md 5.2)" PROPERTIES
        PASS_REGULAR_EXPRESSION "espresso-ui.js values: ok" TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
endif()

# The page controls in a browser (ui.md §7.2), where Chrome is installed:
# each test page drives what it tests and writes its verdict into the page,
# which --dump-dom prints. A profile of its own keeps the tests apart from a
# Chrome the user has open.
find_program(ESPRESSO_CHROME NAMES google-chrome chromium chromium-browser "Google Chrome"
    PATHS "/Applications/Google Chrome.app/Contents/MacOS" "/Applications/Chromium.app/Contents/MacOS")
# A page test in headless Chrome. The page writes "<verdict>: ok", or
# "<verdict>: FAIL" and why, as the whole text of an element; the verdict is
# matched with the element's tag edges, so the page's own source, which
# --dump-dom also prints, cannot match it. Every page runs under a virtual
# time budget (5 s, or BUDGET ms), so a page that awaits a timer reaches its
# verdict on a loaded machine too. WINDOW is the window's size, "w,h".
function(espresso_add_browser_test name page verdict)
    cmake_parse_arguments(PARSE_ARGV 3 arg "" "WINDOW;BUDGET;FIXTURES" "")
    if(NOT arg_BUDGET)
        set(arg_BUDGET 5000)
    endif()
    set(window "")
    if(arg_WINDOW)
        set(window "--window-size=${arg_WINDOW}")
    endif()
    add_test(NAME "${name}"
        COMMAND "${ESPRESSO_CHROME}" --headless=new --disable-gpu --no-first-run
                "--user-data-dir=${PROJECT_BINARY_DIR}/chrome-profile" --allow-file-access-from-files
                ${window} --virtual-time-budget=${arg_BUDGET} --dump-dom "file://${page}")
    set_tests_properties("${name}" PROPERTIES
        PASS_REGULAR_EXPRESSION ">${verdict}: ok<" FAIL_REGULAR_EXPRESSION ">${verdict}: FAIL"
        TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT} RUN_SERIAL TRUE)
    if(arg_FIXTURES)
        set_tests_properties("${name}" PROPERTIES FIXTURES_REQUIRED ${arg_FIXTURES})
    endif()
endfunction()

if(ESPRESSO_CHROME)
    set(pages "${CMAKE_CURRENT_SOURCE_DIR}/page")
    espresso_add_browser_test("page: espresso-ui.js controls send receive and reset in a browser (ui.md 7.2)"
        "${pages}/controls_test.html" controls WINDOW 1280,1600)
    # The page grid (dsl-ui.md §3): es-panel and es-section, each control in its footprint.
    espresso_add_browser_test("page: espresso-ui.js lays out panels and sections on the page grid (dsl-ui.md 3)"
        "${pages}/layout_test.html" layout WINDOW 1280,1600)
    # The kits (dsl-ui.md §6): synth panels, pedals, the pedalboard, and their controls.
    espresso_add_browser_test("page: espresso-ui.js draws synth panels pedals and their switches (dsl-ui.md 6)"
        "${pages}/kits_test.html" kits WINDOW 1280,1600)
    # The canvas (canvas.md §3): pan, zoom, keys, the bar, the view kept.
    espresso_add_browser_test("page: espresso-ui.js pans and zooms the canvas (canvas.md 3)"
        "${pages}/canvas_test.html" canvas WINDOW 1280,800)
    # Tabs (canvas.md §4): the strip, one tab shown, routing, keys, the open tab kept.
    espresso_add_browser_test("page: espresso-ui.js shows one tab at a time with its routing (canvas.md 4)"
        "${pages}/tabs_test.html" tabs WINDOW 1280,800)
    # Loop matrices (canvas.md §6): launches, stops, the piece's reports, loads, keys.
    espresso_add_browser_test("page: espresso-ui.js launches and stops clips on a row of a bank's slots (canvas.md 6)"
        "${pages}/clips_test.html" clips WINDOW 1280,800)
    # The GUI editor's sidecar module against a fake of Tauri's shell plugin
    # (tauri-editor.md §4).
    espresso_add_browser_test("editor: sidecar.js matches responses to requests and passes notifications (tauri-editor.md 4)"
        "${CMAKE_CURRENT_SOURCE_DIR}/editor/sidecar_test.html" sidecar)
    # The GUI editor's window against a fake of Tauri (tauri-editor.md §5.2):
    # a page CMake writes into the build tree, with the editor's import map.
    if(ESPRESSO_BUILD_EDITOR)
        get_property(EDITOR_IMPORT_MAP GLOBAL PROPERTY ESPRESSO_EDITOR_IMPORT_MAP)
        set(EDITOR_WEB "file://${PROJECT_SOURCE_DIR}/src/apps/editor/web")
        set(EXAMPLES "${PROJECT_SOURCE_DIR}/examples")
        set(editorPages "${CMAKE_CURRENT_BINARY_DIR}/editor")
        # The window's connect-src, from the app's content security policy (tauri.conf.json): what the app may fetch,
        # the page may fetch, so a fetch the app's policy blocks (its own docs/, say) fails here too. The app's own
        # files ('self') are the editor's folder, here a file: URL. Only connect-src: the page's own scripts are inline.
        set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
            "${PROJECT_SOURCE_DIR}/src/apps/editor/src-tauri/tauri.conf.json")
        file(READ "${PROJECT_SOURCE_DIR}/src/apps/editor/src-tauri/tauri.conf.json" tauriConfig)
        string(JSON appPolicy GET "${tauriConfig}" app security csp)
        string(REGEX MATCH "connect-src[^;]*" EDITOR_CONNECT_SRC "${appPolicy}")
        if(NOT EDITOR_CONNECT_SRC)
            message(FATAL_ERROR "tauri.conf.json's content security policy has no connect-src")
        endif()
        string(REPLACE "'self'" "'self' file:" EDITOR_CONNECT_SRC "${EDITOR_CONNECT_SRC}")
        configure_file(editor/editor_test.html.in "${editorPages}/editor_test.html" @ONLY)
        espresso_add_browser_test("editor: the window opens, edits, saves, plays, and keys each scheme (tauri-editor.md 5.2, 5.3)"
            "${editorPages}/editor_test.html" editor WINDOW 1280,800 BUDGET 20000)
        # The window as it opens (local-docs/harness.md step 5): a project remembered
        # from an earlier run is not reopened; one named on the command line is.
        espresso_add_browser_test("editor: a launch without a project opens on No Folder Open, whatever an earlier run left"
            "${editorPages}/editor_test.html?flow=stale" editor WINDOW 1280,800 BUDGET 8000)
        espresso_add_browser_test("editor: a launch with a project opens it, with no file open"
            "${editorPages}/editor_test.html?flow=launched" editor WINDOW 1280,800 BUDGET 8000)

        # The window at 375 px (design-guide.md §4.3): each screenshot state in an
        # iframe that wide, since a headless window is at least 500 px.
        set(EDITOR_TEST_PAGE "${editorPages}/editor_test.html")
        configure_file(editor/narrow_test.html.in "${editorPages}/narrow_test.html" @ONLY)
        espresso_add_browser_test("editor: the window holds at 375 px in every state (design-guide.md 4.3)"
            "${editorPages}/narrow_test.html" narrow WINDOW 800,800 BUDGET 60000)

        # The worst case of the content a user has (lessons.md): every state with long
        # names and messages, at two sizes; no text over text, none cut off without an
        # ellipsis, no rows over rows, and nothing over a selection.
        configure_file(editor/overflow_test.html.in "${editorPages}/overflow_test.html" @ONLY)
        espresso_add_browser_test("editor: long names and messages neither overlap nor cut off, and a selection shows"
            "${editorPages}/overflow_test.html" overflow WINDOW 1300,820 BUDGET 120000)

        # The layout's system (design-guide.md §4.1, §4.4): bars, controls, rows, and
        # insets in every screenshot state, measured against the stylesheet's units.
        configure_file(editor/layout_test.html.in "${editorPages}/layout_test.html" @ONLY)
        espresso_add_browser_test("editor: every bar, control, row, and inset keeps the layout's units (design-guide.md 4.1, 4.4)"
            "${editorPages}/layout_test.html" layout WINDOW 1400,900 BUDGET 60000)

        # The editor's tokenizer against the C++ highlighter (tauri-editor.md
        # §5.4): editor_highlights asks the sidecar to highlight every .lisp
        # file in examples/ and in editor/highlight/, and the page draws each
        # with lisp.js and compares the two, character by character.
        add_executable(editor_highlights editor/highlights.cpp)
        target_link_libraries(editor_highlights PRIVATE espresso::client nlohmann_json::nlohmann_json)
        set_target_properties(editor_highlights PROPERTIES RUNTIME_OUTPUT_DIRECTORY "${PROJECT_BINARY_DIR}/tests")
        espresso_set_warnings(editor_highlights)
        set_property(GLOBAL APPEND PROPERTY ESPRESSO_TEST_TARGETS editor_highlights)
        set(HIGHLIGHTS "${editorPages}/highlights.json")
        add_test(NAME "editor: the sidecar highlights every example (tauri-editor.md 5.4)"
            COMMAND editor_highlights "${HIGHLIGHTS}" "${PROJECT_SOURCE_DIR}/examples"
                    "${CMAKE_CURRENT_SOURCE_DIR}/editor/highlight")
        set_tests_properties("editor: the sidecar highlights every example (tauri-editor.md 5.4)"
            PROPERTIES FIXTURES_SETUP editorHighlights TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
        configure_file(editor/highlight_test.html.in "${editorPages}/highlight_test.html" @ONLY)
        espresso_add_browser_test("editor: lisp.js highlights every example as the C++ highlighter does (tauri-editor.md 5.4)"
            "${editorPages}/highlight_test.html" highlight WINDOW 1280,800 BUDGET 10000 FIXTURES editorHighlights)
    endif()
else()
    message(STATUS "Chrome not found: the browser tests of the page controls and the editor are skipped")
endif()

if(ESPRESSO_BUILD_CLIENT)
    espresso_add_cli_test("client refuses a seed that is not a number" espresso_client "invalid --seed 1x"
        --compile "${cliProject}/main.lisp" --seed 1x)
    espresso_add_cli_test("client compiles a project file with its imports" espresso_client "\"format\": \"espresso-ir\""
        --compile "${cliProject}/main.lisp")
    espresso_add_cli_test("client reports warnings with their file" espresso_client "main.lisp:14:5: warning: a gain of 100"
        --compile "${cliProject}/main.lisp" --entry loud)
    espresso_add_cli_test("client reports errors with their file" espresso_client "main.lisp:[0-9]+:1: no piece named nosuch"
        --compile "${cliProject}/main.lisp" --entry nosuch)
    espresso_add_cli_test("client takes the piece and page port from project.lisp" espresso_client
        "\"page\": {[^}]*\"port\": 8000"
        --compile "${CMAKE_CURRENT_SOURCE_DIR}/cli/paged/main.lisp")
    espresso_add_cli_test("client writes the page drawn from a piece's layout (dsl-ui.md 8)" espresso_client
        "<es-knob label=\"Pitch\" address=\"/oscillators/pitch\""
        --page "${CMAKE_CURRENT_SOURCE_DIR}/cli/drawn/main.lisp")
    espresso_add_cli_test("client refuses the page of a piece without one" espresso_client
        "paged/main.lisp's piece has no page"
        --page "${CMAKE_CURRENT_SOURCE_DIR}/cli/paged/main.lisp")
    espresso_add_cli_test("client names the piece's call under an error in the library" espresso_client
        "chain needs at least one effect between in and out\n  called from [^\n]*library/main.lisp:7:11"
        --compile "${CMAKE_CURRENT_SOURCE_DIR}/cli/library/main.lisp")
    espresso_add_cli_test("client reports an invalid project.lisp" espresso_client
        "bad/project.lisp:1:21: :page-port takes a port from 1024 to 65535"
        --compile "${CMAKE_CURRENT_SOURCE_DIR}/cli/bad/main.lisp")
    espresso_add_cli_test("client reports a file it cannot open" espresso_client "cannot open missing.lisp"
        --compile missing.lisp)
    espresso_add_cli_test("client refuses an unknown option" espresso_client "unknown option --bogus" --bogus)
    espresso_add_cli_test("client prints its version" espresso_client "espresso-client [0-9]+[.][0-9]+[.][0-9]+" --version)
    espresso_add_cli_test("client prints its usage" espresso_client "usage: espresso-client" --help)
    # The sidecar on the executable's own standard input and output: a
    # hello answered, then shutdown (tauri-editor.md 4.2, 4.7).
    add_test(NAME "apps: client --serve answers on standard output"
        COMMAND sh -c "printf '%s\\n%s\\n' '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\"}' '{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"shutdown\"}' | \"$1\" --serve --port 1" sh $<TARGET_FILE:espresso_client>)
    set_tests_properties("apps: client --serve answers on standard output" PROPERTIES
        PASS_REGULAR_EXPRESSION "\"id\":1,\"jsonrpc\":\"2.0\",\"result\":{\"client\":\"[0-9.]+\",\"metadata\":\"[0-9.]+\",\"protocol\":1,\"server\":\"127.0.0.1:[0-9]+\"}"
        TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
    set_property(GLOBAL APPEND PROPERTY ESPRESSO_TEST_TARGETS espresso_client)
    espresso_add_cli_test("client refuses an option --serve does not take" espresso_client
        "invalid argument --bogus with --serve" --serve --bogus)
endif()
if(ESPRESSO_BUILD_SERVER)
    # --render with a missing IR file: a refused option stops before the
    # file is read.
    foreach(option "--sample-rate;nan" "--sample-rate;inf" "--seconds;nan" "--block-size;256.5"
                   "--outputs;2.5" "--port;nan" "--buffer-memory;0" "--threads;0" "--threads;65" "--threads;2.5" "--worker-spin;-1")
        list(GET option 0 flag)
        list(GET option 1 value)
        espresso_add_cli_test("server refuses ${flag} ${value}" espresso_server "invalid argument ${flag} ${value}"
            --render missing.ir.json --out missing.wav ${flag} ${value})
    endforeach()
    set(renders "${CMAKE_CURRENT_BINARY_DIR}/renders")
    espresso_add_cli_test("server reports an IR file it cannot read" espresso_server "cannot read missing.ir.json"
        --render missing.ir.json --out "${renders}/missing.wav")
    espresso_add_cli_test("server reports IR that is not JSON" espresso_server "invalid IR"
        --render "${cliProject}/main.lisp" --out "${renders}/invalid.wav")
    espresso_add_cli_test("server prints its version" espresso_server "espresso-server [0-9]+[.][0-9]+[.][0-9]+" --version)
    espresso_add_cli_test("server prints its usage" espresso_server "usage: espresso-server" --help)
endif()
if(ESPRESSO_BUILD_SERVER AND ESPRESSO_BUILD_CLIENT)
    # The server and client run as a user runs them, from a script (the
    # verification harness, local-docs/harness.md), where Python 3 is at hand.
    find_program(ESPRESSO_PYTHON python3)
    if(ESPRESSO_PYTHON)
        set(name "apps: server serves pages on --page-port, a free one for 0")
        add_test(NAME "${name}"
            COMMAND "${ESPRESSO_PYTHON}" -I "${CMAKE_CURRENT_SOURCE_DIR}/server/page_port_test.py"
                    $<TARGET_FILE:espresso_server> $<TARGET_FILE:espresso_client>
                    "${PROJECT_SOURCE_DIR}/examples/page-keys" "${PROJECT_SOURCE_DIR}/examples/page-keys/page-keys.lisp")
        set_tests_properties("${name}" PROPERTIES TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
        set(name "apps: server --render --events presses keys offline, an unread message fails, and --input plays")
        add_test(NAME "${name}"
            COMMAND "${ESPRESSO_PYTHON}" -I "${CMAKE_CURRENT_SOURCE_DIR}/server/render_events_test.py"
                    $<TARGET_FILE:espresso_server> $<TARGET_FILE:espresso_client>
                    "${PROJECT_SOURCE_DIR}/examples/page-keys" "${PROJECT_SOURCE_DIR}/examples/page-keys/page-keys.lisp"
                    "${CMAKE_CURRENT_BINARY_DIR}/renders/events"
                    "${PROJECT_SOURCE_DIR}/examples/freeze-pedal" "${PROJECT_SOURCE_DIR}/examples/grain-cloud/samples/glass.wav")
        set_tests_properties("${name}" PROPERTIES TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
        # The control audit (scripts/audit-controls.py) flags a knob that
        # changes nothing and passes a piece whose knobs all do.
        foreach(piece "dead-knob;FLAGGED +/controls/dead" "live-knob;every control changes the sound")
            list(GET piece 0 folder)
            list(GET piece 1 expected)
            set(name "apps: the control audit on ${folder}")
            add_test(NAME "${name}"
                COMMAND "${ESPRESSO_PYTHON}" -I "${PROJECT_SOURCE_DIR}/scripts/audit-controls.py"
                        --pieces "${CMAKE_CURRENT_SOURCE_DIR}/audit/${folder}" -j 1
                        --server $<TARGET_FILE:espresso_server> --client $<TARGET_FILE:espresso_client>)
            set_tests_properties("${name}" PROPERTIES PASS_REGULAR_EXPRESSION "${expected}"
                TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
        endforeach()
        # The sound audit (scripts/audit-sound.py) passes a piece at -18 LUFS
        # with two sides and flags one that holds audio-out at its ceiling.
        foreach(piece "level-piece;every piece passes" "hot-piece;samples at audio-out's ceiling")
            list(GET piece 0 folder)
            list(GET piece 1 expected)
            set(name "apps: the sound audit on ${folder}")
            add_test(NAME "${name}"
                COMMAND "${ESPRESSO_PYTHON}" -I "${PROJECT_SOURCE_DIR}/scripts/audit-sound.py"
                        --pieces "${CMAKE_CURRENT_SOURCE_DIR}/audit" --only "${folder}" -j 1
                        --server $<TARGET_FILE:espresso_server> --client $<TARGET_FILE:espresso_client>)
            set_tests_properties("${name}" PROPERTIES PASS_REGULAR_EXPRESSION "${expected}"
                TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
        endforeach()
        # The page audit (scripts/audit-pages.py) in headless Chrome: it
        # fails a page whose texts crowd and one that resets the piece when
        # another page opens, and passes a page without either fault.
        if(ESPRESSO_CHROME)
            foreach(piece "crowded-page;overlap: '440 Hz' and 'B'"
                          "reset-page;a second page [(]a page in its own window[)] opens with /controls/a"
                          "live-knob;every page passes")
                list(GET piece 0 folder)
                list(GET piece 1 expected)
                set(name "apps: the page audit on ${folder}")
                add_test(NAME "${name}"
                    COMMAND "${ESPRESSO_PYTHON}" -I "${PROJECT_SOURCE_DIR}/scripts/audit-pages.py"
                            --pieces "${CMAKE_CURRENT_SOURCE_DIR}/audit/${folder}" --chrome "${ESPRESSO_CHROME}"
                            --server $<TARGET_FILE:espresso_server> --client $<TARGET_FILE:espresso_client>)
                set_tests_properties("${name}" PROPERTIES PASS_REGULAR_EXPRESSION "${expected}"
                    TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT} RUN_SERIAL TRUE)
            endforeach()
        endif()
        set_property(GLOBAL APPEND PROPERTY ESPRESSO_TEST_TARGETS espresso_server espresso_client)
    endif()
    # The tests that render a piece take the report example's IR, which the
    # client compiles into the build tree first.
    set(report "${CMAKE_CURRENT_BINARY_DIR}/examples/report.ir.json")
    add_test(NAME "apps: client compiles the report example for the server's tests"
        COMMAND ${CMAKE_COMMAND} -DCLIENT=$<TARGET_FILE:espresso_client>
                -DPIECE=${PROJECT_SOURCE_DIR}/examples/report/report.lisp
                -DROOT=${PROJECT_SOURCE_DIR}/examples/report -DOUT=${report}
                -P ${PROJECT_SOURCE_DIR}/cmake/CompileExample.cmake)
    set_tests_properties("apps: client compiles the report example for the server's tests"
        PROPERTIES FIXTURES_SETUP reportIr TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
    set(reportTests "server refuses a render longer than a WAV file holds" "server reports a WAV file it cannot write"
                    "server refuses a render with no outputs" "server renders report offline")
    espresso_add_cli_test("server refuses a render longer than a WAV file holds" espresso_server "does not fit in a WAV file"
        --render "${report}" --out "${renders}/long.wav"
        --outputs 64 --sample-rate 384000 --seconds 1000)
    espresso_add_cli_test("server reports a WAV file it cannot write" espresso_server "cannot write .*/no-such-dir/out.wav"
        --render "${report}" --out "${renders}/no-such-dir/out.wav" --seconds 0.01)
    espresso_add_cli_test("server refuses a render with no outputs" espresso_server "needs at least one output"
        --render "${report}" --out "${renders}/silent.wav" --outputs 0)
    # The largest --threads exceeds the processors of any machine with fewer.
    cmake_host_system_information(RESULT logicalCores QUERY NUMBER_OF_LOGICAL_CORES)
    if(logicalCores LESS 64)
        espresso_add_cli_test("server warns when --threads exceeds the processors" espresso_server
            "--threads 64 exceeds the [0-9]+ processors this process may use"
            --render "${report}" --out "${renders}/oversubscribed.wav" --seconds 0.01 --threads 64)
        list(APPEND reportTests "server warns when --threads exceeds the processors")
    endif()
    # An offline render through the executable.
    add_test(NAME "apps: server renders report offline"
        COMMAND ${CMAKE_COMMAND} -DSERVER=$<TARGET_FILE:espresso_server> -DIR=${report} -DOUT=${renders}/report.wav
            -P ${CMAKE_CURRENT_SOURCE_DIR}/cli/render.cmake)
    list(TRANSFORM reportTests PREPEND "apps: ")
    set_tests_properties(${reportTests} PROPERTIES FIXTURES_REQUIRED reportIr TIMEOUT ${ESPRESSO_CLI_TEST_TIMEOUT})
endif()

# test-badge runs the suite and rewrites docs/badges/tests.svg.
get_property(testTargets GLOBAL PROPERTY ESPRESSO_TEST_TARGETS)
add_custom_target(test-badge
    COMMAND ${CMAKE_COMMAND}
        -DBUILD_DIR=${PROJECT_BINARY_DIR}
        -DOUTPUT=${PROJECT_SOURCE_DIR}/docs/badges/tests.svg
        -P ${PROJECT_SOURCE_DIR}/cmake/TestBadge.cmake
    DEPENDS ${testTargets}
    COMMENT "Running the test suite and writing docs/badges/tests.svg"
    VERBATIM)

# coverage-badge runs the suite in an ESPRESSO_COVERAGE tree and rewrites
# docs/badges/coverage.svg. The LLVM tools come from the compiler's own
# directory first, so their profile format matches it.
if(ESPRESSO_COVERAGE)
    get_filename_component(compilerDir "${CMAKE_CXX_COMPILER}" DIRECTORY)
    find_program(ESPRESSO_LLVM_PROFDATA NAMES llvm-profdata HINTS "${compilerDir}" REQUIRED)
    find_program(ESPRESSO_LLVM_COV NAMES llvm-cov HINTS "${compilerDir}" REQUIRED)
    list(TRANSFORM testTargets REPLACE "(.+)" "-object=$<TARGET_FILE:\\1>" OUTPUT_VARIABLE objects)
    add_custom_target(coverage-badge
        COMMAND ${CMAKE_COMMAND}
            -DBUILD_DIR=${PROJECT_BINARY_DIR}
            -DOUTPUT=${PROJECT_SOURCE_DIR}/docs/badges/coverage.svg
            -DLLVM_PROFDATA=${ESPRESSO_LLVM_PROFDATA}
            -DLLVM_COV=${ESPRESSO_LLVM_COV}
            "-DOBJECTS=$<JOIN:${objects},|>"
            -P ${PROJECT_SOURCE_DIR}/cmake/CoverageBadge.cmake
        DEPENDS ${testTargets}
        COMMENT "Running the test suite with coverage and writing docs/badges/coverage.svg"
        VERBATIM)
endif()
