# C++ API

The C++ API consists of the public headers in `include/espresso/`. Each module has its own namespace, and namespace `espresso` contains the thread type that the whole project uses. Each section below lists the declarations of one namespace, taken from the Doxygen comments in the headers.

## espresso

`espresso::jthread` is the self-joining thread type that every thread in the project uses. The namespace also contains its stop token and the stack size of every thread. All three are declared in `include/espresso/protocol/jthread.h`.

```{doxygennamespace} espresso
:members:
:undoc-members:
```

## metadata

Primitive parameter tables, page layout kinds, graph description types, and the metadata version. The client and the server share them.

```{doxygennamespace} metadata
:members:
:undoc-members:
```

## ir

IR JSON reading and writing, schema and semantic validation, data-flow sorting, and hazard analysis.

```{doxygennamespace} ir
:members:
:undoc-members:
```

## page

Draws a page's layout as HTML. The server serves this HTML when a project has no `ui/index.html`, and the client's `--page` option writes it.

```{doxygennamespace} page
:members:
:undoc-members:
```

## protocol

OSC encoding and decoding, the client-server message set, IR chunking, and retries.

```{doxygennamespace} protocol
:members:
:undoc-members:
```

## primitives

Sources, sinks, generators, pipes, the pipe table, frames, plans, and the engine.

```{doxygennamespace} primitives
:members:
:undoc-members:
```

## interpreter

The lexer and reader for the Lisp dialect, the compiler that turns a source file into a validated graph, the project file (`project.lisp`) and the entry file that a project plays, and the conversion of unit literals to canonical units.

```{doxygennamespace} interpreter
:members:
:undoc-members:
```

## workspace

The editor's core without a screen: files, settings, highlighting, the console's log, and the link to the interpreter and server.

```{doxygennamespace} workspace
:members:
:undoc-members:
```

## tui

The terminal editor: buffers, key schemes, themes, and the screen.

```{doxygennamespace} tui
:members:
:undoc-members:
```
