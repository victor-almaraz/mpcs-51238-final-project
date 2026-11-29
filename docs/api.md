# API reference {#mainpage}

The API reference documents the public C++ headers in `include/espresso/`. The declarations of each module are in a namespace named after the module. Namespace `espresso` contains `espresso::jthread`, the self-joining thread type that every thread in the project uses. It is declared in `include/espresso/protocol/jthread.h`. The `docs` build target generates the HTML reference in `build/docs/api/`. Its entry page is `build/docs/api/index.html`.

| Namespace | Contents |
|---|---|
| `metadata` | Primitive parameter tables, page layout kinds, graph description types, and the metadata version, shared by the client and the server |
| `ir` | IR JSON reading and writing, schema and semantic validation, data-flow sorting, and hazard analysis |
| `page` | Drawing a page's layout as HTML. The server serves this HTML when a project has no `ui/index.html`, and the client's `--page` option writes it |
| `protocol` | OSC encoding and decoding, the client-server message set, IR chunking, and retries |
| `primitives` | Sources, sinks, generators, pipes, the pipe table, frames, plans, and the engine |
| `interpreter` | The lexer and reader for the Lisp dialect, the compiler that turns a source file into a validated graph, the project file (`project.lisp`) and the entry file that a project plays, and the conversion of unit literals to canonical units |
| `workspace` | The editor's core without a screen: files, settings, highlighting, the console's log, and the link to the interpreter and server |
| `tui` | The terminal editor: buffers, key schemes, themes, and the screen |

`docs/language.md` describes the language, `docs/library.md` describes its standard library, and `docs/ir.md` describes the IR format.

To regenerate the reference, run:

```bash
cmake --build build --target docs
```
