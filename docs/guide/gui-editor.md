# The GUI editor

The GUI editor is a desktop window in which to write a piece, play it, and change it while it plays. It also shows the piece's page beside the code, and the language reference.

The editor is a desktop application built with Tauri. Its interface is a web page shown in the system's webview. Behind the interface, the editor runs the client as its sidecar. The sidecar reads and writes the project's files, compiles the project, and talks to the server. [Installing](installing.md#build-the-gui-editor) describes how to build the editor.

The editor opens the project given on its command line (`espresso-editor PROJECT`). Without one, the window opens with no folder and offers Open Folder, New Project, Open Example, and the recent folders. The editor starts the bundled `espresso-server` and stops it when the window closes. The server reads no project from disk: with each piece, the editor sends it the samples, clips, and page files the piece uses, and writes the files the piece saves, such as a page's clips and saved buffers, into the project. When another `espresso-server` is already listening on the port, the editor plays on that server and leaves it running. Closing the window while a piece plays there stops the piece with the Play options' crossfade first.

This page writes keys as they are on Linux. On macOS, ⌘ replaces Ctrl in the keys that every scheme shares and in the CUA scheme's keys. Ctrl+Tab, Ctrl+Shift+Tab, and Ctrl+1 through Ctrl+9 are exceptions and keep Ctrl. The Emacs, Vim, and nano schemes' own keys also keep Ctrl. On macOS, the CUA scheme uses different keys for five commands: Ctrl+- and Ctrl+Shift+- for Back and Forward, Ctrl+⌘F for Fullscreen, and Ctrl+Shift+Right and Ctrl+Shift+Left for Expand Selection and Shrink Selection.

## The window

The window holds the files, the code, the console, and the server's state.

| Part | Contents |
|---|---|
| Top bar | Play and its ▾ Play Options menu. Play reads Update while a piece plays. Stop. Page, while the piece serves a page. The command center: the project's name; opens Go to File. Split Editor, Side Bar, and Panel buttons |
| Banner | Under the top bar, only while the server or the client has stopped. The reason, and Retry or Restart |
| Side bar | Two views, Files and Search, as tabs at its top. Files: the project's name, then its folders and files as a tree, folders first at each level, current file highlighted, entry file tagged `entry`. A click on a folder, or Right and Left, opens and collapses it. Search: Find in Files |
| Tab bar | One tab per document, plus the page's tab. A dot replaces the close button while a file has unsaved changes. A middle click closes a tab |
| Code | The file, with line numbers, a margin for marks and problems, and fold chevrons |
| Panel | Console and Problems (with a count). Drag its top edge to resize it. Maximize Panel fills the window with it |
| Status bar | The server, tempo and beat, plan, problems, cursor line and column, and key scheme |

In every scheme, F9 shows or hides the side bar, and Ctrl+F9 shows or hides the panel. The top bar's buttons do the same. View → Appearance shows or hides each part: Top Bar, Side Bar, Tab Bar, Panel, and Status Bar, and holds Fullscreen. With the top bar hidden, Play, Stop, and Go to File stay in the menus and on their keys. With the tab bar hidden, Go → Go to File, Next Editor, and Previous Editor switch between the files and the page. In a window 1000 pixels wide or less, the side bar opens over the code and closes when a file opens. At 640 pixels or less, the editor hides the command center, the button labels, and some status items. The window keeps its layout between sessions.

The menu bar contains File, Edit, Selection, View, Go, Play, and Help. On Linux it is a bar inside the window. On macOS it is the system's menu bar, which adds the Espresso and Window menus. A menu item shows its key in the current scheme when that key is a single chord.

Right-click, Shift+F10, or the Menu key opens a context menu. Context menus exist for the code, the line gutter, a file or a folder in the side bar, the side bar's empty space, a tab, the page's tab, a reference opened from Help, the console, and a problem. Some commands appear only in context menus and not in the menu bar:

- In a file's context menu: Open to the Side, Rename…, Move to Trash, Copy Path, Copy Relative Path, and Open Containing Folder.
- In the code's context menu: Rename Symbol….
- In a tab's context menu: Reveal in Side Bar, Split Right, Split Down, Close Other Editors, and Close Saved Editors.

Show All Commands (Ctrl+Shift+K) lists every command that is available at that moment, with its key.

## Open a project

Start a piece from a template or an example, or open a folder you already have. A project is a folder. These File menu commands open one:

- **New Project…** copies a template into a new folder and opens it. The templates are `empty-piece`, `midi-instrument`, and `sine-tone`. The dialog asks for the folder's name. Its location defaults to the last location used, or to `~/Projects` the first time. The folder must not exist, or must be empty.
- **Open Folder…** opens a folder as the project.
- **Open Recent…** lists the last ten projects. Clear Recent Folders empties the list.
- **Open Example…** copies one of the examples into a new folder and opens it.
- **Close Folder** closes the project, its page's tab, and its page's window.

If a piece is playing, opening another project asks for confirmation first, then stops the piece. Opening another project also closes the page's window.

The entry file is the file that Play plays. The editor chooses it in this order:

1. `main.lisp`.
2. `NAME.lisp`, where `NAME` is the name of the project's folder.
3. The only `.lisp` file at the project's top level other than `project.lisp`.

When none of these applies, Play plays the file being edited.

## Work with files

Create, save, rename, and remove the project's files without leaving the editor.

- **New File…** (in the side bar and the File menu) asks for a path in the project and creates the file.
- **Save**, **Save As…**, and **Save All** write files. Save As writes to a new path in the project and refuses a path that already exists. The tab then shows the new file.
- **Rename…** (in a file's context menu, or F2 in the CUA scheme anywhere but the code of a `.lisp` file) renames a file. The file's marks and history move with it.
- **Move to Trash** (in a file's context menu, or Delete in the side bar) closes the file and shows a toast for 5 seconds. Undo in the toast keeps the file. Otherwise, the file moves to the system's trash when the toast closes.
- **Close Editor**, **Close All Editors**, and **Reopen Closed Editor** close and reopen tabs. Closing a file with unsaved changes asks whether to Cancel, Discard, or Save.

The editor watches the project's folder for changes made by other programs:

- When another program changes a file whose tab has no unsaved changes, the tab reloads the file.
- When the tab has unsaved changes, it keeps them. Save then asks whether to overwrite the other version or reload it.
- When another program deletes a file, its tab stays open and is marked unsaved. Save writes the file again.

Quitting, or opening another project, asks once about all files with unsaved changes.

## Split the editor

Show files side by side, or one above another, in editor groups. Each group has its own tab bar, and the group with the focus is the one that commands and newly opened files use. Its current tab is drawn with a line along its top.

- **Split Editor** (Ctrl+\\ in the CUA scheme, or the Split Editor button in the top bar, before Side Bar and Panel) opens the current file in a new group to the right. **Split Editor Down** opens it in a new group below. Both are in View → Editor Layout. A tab's context menu has Split Right and Split Down for that tab's file.
- **Open to the Side** (in a file's context menu, Alt+click, or Ctrl+Enter in the side bar) opens a file in the next group after the focused one, or in a new group to its right.
- A file open in two groups is one document: an edit in one group shows in the other, and Undo in either takes back the last edit, wherever it was made.
- Click in a group to give it the focus. Ctrl+1 through Ctrl+9 focus the first nine groups, with Ctrl on macOS too. While a file or the page is open in the focused group, the number after the last group opens a new group to the right. The Emacs scheme keeps Ctrl with a digit as its numeric argument.
- **Move Editor into Next Group** and **Move Editor into Previous Group** (View → Editor Layout) move the current tab to the neighbouring group, making a group when there is none.
- Drag a tab onto another group's tab bar, or into the middle of its editor, to move it there. Drag it to an edge of an editor to split that group with it.
- Drag the line between two groups to resize them, or focus the line and use the arrow keys.
- Closing a tab leaves its file open while another group shows it. A group closes with its last tab, unless it is the only one. **Close Group** (View → Editor Layout) closes the focused group and its tabs. It is available when there are two or more groups.

Split Editor on the page's tab moves the page to the new group. Split Editor, Split Right, and Split Down do not act on a reference opened from Help; a reference can be moved to another group. A project opens with one group and no file open.

## Play a piece

Play the project, then change the code and update it while it plays.

| Command | Effect |
|---|---|
| Play (Ctrl+Shift+Space) | Compiles the project, with the unsaved text of every open `.lisp` file, and plays it |
| Update (Ctrl+Shift+Space) | Play, while a piece plays. The server swaps in the new graph |
| Stop (F6) | Stops the piece, fading it out over the crossfade. With No Crossfade, it stops the sound at once |
| Evaluate Form | Checks the syntax of the top-level form at the cursor, then compiles and updates the whole project, as Play does. The form's lines flash |
| Evaluate Last Form | Evaluate Form, for the form that ends at or before the cursor |
| Update on Save | A check item. Each save while a piece plays updates it |

The top bar's ▾ Play Options menu contains three settings:

- The crossfade: No Crossfade, 50 ms, 250 ms, or 1 s.
- The quantize grid: None, Beat, or Bar. Beat and Bar delay a swap to the next beat or bar of the server's beat clock. A compiled piece has 4 beats to a bar.
- Update on Save.

Preferences contains the same settings.

A compile that fails leaves the playing piece unchanged. Its errors appear in the console and in Problems. A toast offers to show them. The toast reads `Not played: N errors`, or `Not updated: N errors; the playing plan goes on`.

## Show a piece's page

See and use the piece's page in a tab beside the code, or in its own window. When a project's `project.lisp` specifies a page port, the project serves its page while a piece plays ([Pages](../language.md#pages)).

The first time a plan with a page plays, the page opens in a tab named `Page · NAME`. If you close that tab, it stays closed while you play and update. View → Show Page opens it again in front, as does the Page button in the top bar while the page is not in a window of its own.

The page's tab has a Reload button, the page's address, Open in Window, and Open in Browser. Drag the tab out of the tab bar to open the page in a separate window, for example on a second screen. A page that opens, reloads, or moves to a window shows the values the piece's controls were last given, and every page open at once shows the changes made on the others. That window closes when the editor closes. Save Page as ui/index.html, in Show All Commands, writes the drawn page into the project as the project's own page. If the project already has one, the command asks first.

## The status bar

The status bar shows whether the server is connected, where the beat clock is, and where the cursor is.

- **The server.** `● espresso-server · CPU NN%` shows the server and the load of its busiest thread. Click it to open a popover with the server's address, thread count, load, missed deadlines, xruns, drops, overflows, and plan. While the server is not connected, the item reads `Connecting…`, `Not connected`, `espresso-server · No reply`, or `espresso-client stopped`.
- **Tempo and beat.** `120 BPM · Bar 3 · Beat 2` shows the beat clock's tempo, then the bar and beat, both counted from 1. Each value reads `—` while it is unknown.
- **Plan.** `Plan N`, the number of the plan playing, or `No Plan`. Each Play or Update that compiles sends a new plan.
- **Problems.** The number of errors and warnings. Click it to show Problems.
- **Cursor.** `Ln L, Col C`. Click it to open Go to Line.
- **Key scheme.** CUA, Emacs, Vim with its mode (`Vim · NORMAL`), or nano. Click it to choose another scheme.

## Console and problems

The console and Problems show what went wrong and take you to the line that caused it. Marks let you return to places in the code.

The console shows messages from the client and the server, with the newest last. It keeps at most 1000 messages. A message that begins with a place, `path:line:column`, links to that place. Filter messages shows only the messages that contain the filter's text. Clear Console empties the console.

Problems lists every error and warning that has a place in the project. The list is cleared at each Play. Each problem underlines its token in the code and shows an icon in the margin. Hover over the icon to see the message. F8 and Shift+F8 go to the next and previous problem in the file.

Marks are places in the code to come back to:

- Toggle Mark sets or clears a mark on the cursor's line. A click in the marks margin does the same.
- Next Mark and Previous Mark move through the file's marks, wrapping around at the ends.
- Show Marks… lists every mark in the project.
- Clear Marks clears the marks in the file.

These commands are in Go → Marks. The editor keeps marks between sessions.

## Edit code

Complete names, fold forms, search, and jump to definitions as you write.

- **Completion.** As you type a word, the editor offers completions. They come from the names bound around the cursor, the definitions in the open files and the standard library, and the language's forms, builtins, and primitives. After a `:`, it offers the keywords that the call accepts. These are a primitive's parameters and ports, the `:initarg`s of the class that a `make` call specifies, or a function's `&key` parameters. After a choice parameter, it offers that parameter's choices. In the CUA and Vim schemes, Ctrl+Space opens the completions.
- **Folding.** A list, a vector, or a `#| |#` comment that spans several lines can be folded. Use the chevron beside its first line, or View → Folding: Fold, Unfold, Fold All, and Unfold All.
- **Find and replace.** Find… opens a bar over the code with Match Case, Match Whole Word, and Regular Expression options. Find and Replace… adds a replace row. Find in Files… opens the side bar's Search view. A selection on one line goes into its field and is searched at once. Otherwise the search runs as you type, with Match Case, Match Whole Word, and Regular Expression options. It searches every text file of the project, and open files as they are in the editor, including unsaved changes. The matches are listed under their files; a click on a file's row folds or unfolds its matches, and a click on a match opens it. View → Show Files and Show Search switch the side bar's view. The arrow before the field shows the Replace field: Replace All puts the replacement in place of every match in the project. With Regular Expression, `$1` and the like in the replacement stand for the match's groups. A file that is not open opens in a tab, and every changed file stays unsaved until it is saved, so Undo takes a file's replacements back.
- **Go to File…** (the command center) finds a file by name. In its field, `name:12` opens the file at line 12, `:12` goes to line 12 of the current file, `@` lists the current file's definitions, and `>` lists the commands.
- **Go to Definition** (F12) goes to the definition of the name at the cursor. It searches the open files first, then the rest of the project. A name defined by the standard library opens the library file's source, read-only, at its definition. For a name built into the language, a toast says so. Back and Forward move through the places visited.
- **Look Up** (Shift+F1, the code's context menu, or Help → Look Up) shows the reference entry of the name at the cursor, or of the selected name, in a box at the name. For a form, a builtin, or a primitive, the box shows its signature and meaning from the language reference, or, for a primitive that the reference does not list, a signature from the primitive's parameters. For a function or class of the standard library, it shows the library reference's entry, or else the line that defines it. For one of the project, it shows the line that defines it. Every form and builtin has an example in the box. The box's buttons open the reference at the entry's section, copy the example, and go to the definition. Escape, an edit, or moving the cursor off the name closes it.
- **Rename Symbol…** (the code's context menu, or F2 in the code of a `.lisp` file in the CUA scheme) renames a name that the project defines, in every `.lisp` file of the project. Strings, comments, keywords, quoted symbols, module names, and class slot names keep their text. So does a local of the same name, bound by `let`, `fn`, or the parameters of a `define`, `defpiece`, `defmethod`, or `defgeneric`, within the form that binds it. The new name must be a name that neither the project, the language, nor the standard library already defines. A file that is not open opens in a tab, and the changes stay unsaved until the files are saved.
- **Format Document** (Selection → Transform, or Ctrl+Shift+I in the CUA scheme) re-indents a `.lisp` file and removes trailing spaces. Line breaks and the text within lines stay as written. A defining or binding form (`define`, `defpiece`, `defclass`, `defmethod`, `defgeneric`, `let`, `fn`, `module`) indents its body by two columns, as does a page group (`page`, `panel`, `synth-panel`, `pedalboard`, `tab`) after its label. A page group whose first child follows its name on the same line aligns its later lines under that child. Other calls align their later lines under the first argument when it is on the call's first line, and indent by two columns otherwise. Vectors, and lists that start with a list, such as a `let`'s bindings, align under their first element. Enter indents the new line by the same rules. A node's ID includes the line and column of each call on its path ([Node IDs](../language.md#node-ids)), so a call that formatting moves gives its nodes new IDs: updating a playing piece after formatting crossfades those nodes rather than keeping their state.
- **Selection.** Expand Selection and Shrink Selection grow and shrink the selection by the enclosing lists. The Selection menu also adds cursors, selects occurrences, and duplicates, moves, and deletes lines. Its Transform submenu formats the document, joins and sorts lines, and changes case.
- **Comments.** Toggle Comment comments out lines with `;`. Toggle Block Comment wraps the selection in `#| |#`.

## Change the key scheme

Use the keys of the editor you already know: CUA, Emacs, Vim, or nano. Choose the scheme in the status bar or in Preferences. CUA is the default. It follows GNOME's standard keys, and VS Code's keys where GNOME has no standard key. Help → Keyboard Shortcuts (Ctrl+?) lists the keys of the current scheme.

Every scheme has these keys:

| Key | Command |
|---|---|
| Ctrl+Shift+Space | Play or Update |
| F6 | Stop |
| F8, Shift+F8 | Next Problem, Previous Problem |
| F9, Ctrl+F9 | Toggle Side Bar, Toggle Panel |
| F12 | Go to Definition |
| F1 | Language Reference |
| Shift+F1 | Look Up |
| Ctrl+Shift+K | Show All Commands |
| Ctrl+, | Preferences |
| Ctrl+? | Keyboard Shortcuts |
| Ctrl+F6, Ctrl+Shift+F6 | Focus Next Part, Focus Previous Part |
| Alt+1 … Alt+9 | Go to tab 1 to 9 (⌘1 to ⌘9 on macOS) |
| Shift+F10, Menu | Context menu |

The other keys differ by scheme:

| Command | CUA | Emacs | Vim | nano |
|---|---|---|---|---|
| Save | Ctrl+S | C-x C-s | `:w` | ^O |
| Open Folder… | Ctrl+O | C-x d | `:cd` | ^R |
| Close Editor | Ctrl+W | C-x k | `:bd` | M-K |
| Quit | Ctrl+Q | C-x C-c | `:q` | ^X |
| Next, previous editor | Ctrl+Tab, Ctrl+Shift+Tab; Ctrl+Page Down, Ctrl+Page Up | C-x Right, C-x Left | `gt`, `gT`; `:bn`, `:bp` | M-., M-, |
| Go to File… | Ctrl+K | C-x b, C-x C-f | `:b`, `:e` | M-B |
| Show All Commands | Ctrl+Shift+K | M-x | Ctrl+Shift+K | Ctrl+Shift+K |
| Go to Line… | Ctrl+I | M-g | | M-G |
| Find… | Ctrl+F | C-s | `/` | ^W |
| Find Next, Previous | Ctrl+G, Ctrl+Shift+G; F3, Shift+F3 | | `n`, `N` | M-W, M-Q |
| Undo, Redo | Ctrl+Z, Ctrl+Shift+Z | C-/ | `u`, Ctrl+R | M-U, M-E |
| Stop | Ctrl+. | C-c C-s | `:stop` | F6 |
| Play or Update | Ctrl+Shift+Space | C-c C-c | `:play` | Ctrl+Shift+Space |
| Evaluate Form | Ctrl+Enter | C-M-x | | |
| Evaluate Last Form | Ctrl+Shift+Enter | C-x C-e | `:eval`, Ctrl+X Ctrl+E | M-R |
| Toggle Side Bar | F9 | C-c f | `:filelist` | F9 |
| Toggle Panel | Ctrl+F9 | C-c o | `:console` | Ctrl+F9 |
| Toggle Mark, Show Marks… | Ctrl+D, Ctrl+Alt+D | C-x r m, C-x r l | | |

In Vim, `:wq` and `:x` save and quit, and `:q!` quits without saving. In nano, the editing keys for moving, marking (M-A), cutting (^K), copying (M-6), and pasting (^U) work as they do in nano.

The CUA scheme also has these keys:

| Key | Command |
|---|---|
| Ctrl+N | New File… |
| Ctrl+Shift+S | Save As… |
| Ctrl+Alt+S | Save All |
| Ctrl+Alt+O | Open Recent… |
| Ctrl+Shift+W | Close All Editors |
| Ctrl+Shift+T | Reopen Closed Editor |
| F2 | Rename Symbol… in the code of a `.lisp` file; Rename… elsewhere |
| Ctrl+H | Find and Replace… |
| Ctrl+Shift+F | Find in Files… |
| Ctrl+\\ | Split Editor |
| Ctrl+Shift+M | Show Problems |
| Ctrl+/ | Toggle Comment |
| Ctrl+Alt+/ | Toggle Block Comment |
| Ctrl+Shift+I | Format Document |
| Ctrl+Alt+[, Ctrl+Alt+] | Fold, Unfold |
| Ctrl+=, Ctrl+- | Zoom the code in and out |
| Ctrl+0 | Reset the code's zoom |
| F11 | Fullscreen |
| Alt+Left, Alt+Right | Back, Forward |
| Ctrl+B, Ctrl+Shift+B | Next Mark, Previous Mark |

The Selection menu shows its own keys beside its items.

## Preferences

Preferences set the theme, the key scheme, word wrap, the sizes of the interface and the code, how Play swaps a piece, and the server's audio devices, sample rate, and block size. Open Preferences with Ctrl+, (the menu item is Settings… on macOS). Changes apply immediately.

| Group | Setting | Choices | Default |
|---|---|---|---|
| Editor | Theme | Carbon, Dark Modern, Light Modern, Solarized Dark, Solarized Light, Monokai | Carbon |
| Editor | Key Scheme | CUA, Emacs, Vim, nano | CUA |
| Editor | Interface Size | 100% to 200% | 100% |
| Editor | Word Wrap | On, Off | Off |
| Editor | Code Size | 8 to 32 pixels | 14 pixels |
| Play | Crossfade | No Crossfade, 50 ms, 250 ms, 1 s | 50 ms |
| Play | Quantize | None, Beat, Bar | None |
| Play | Update on Save | On, Off | Off |
| Audio | Output Device | System Default, or a device the server lists | System Default |
| Audio | Input Device | Default, or a device the server lists | Default: the output device's inputs, or the system's input when the output is System Default |
| Audio | Sample Rate | 44.1, 48, 88.2, 96 kHz | 48 kHz |
| Audio | Block Size | 64, 128, 256, 512, 1024 samples | 256 samples |

A change to an Audio setting restarts the editor's server with the new setting, which stops the piece. A device may choose another sample rate or block size than the one asked for. The input device must be of the same type (JACK, ALSA, CoreAudio) as the output device, and an output device without inputs leaves the piece without inputs. While the editor plays on another espresso-server that it did not start, the Audio settings are disabled.

The editor stores its preferences, layout, recent projects, and marks in the webview's storage. It has no settings file.

## Help

The Help menu opens the language reference and the standard library inside the editor. Help → Language Reference (F1) shows [the language reference](../language.md) in a tab, and Help → Standard Library shows [the standard library](../library.md). Each tab has a contents list, a find bar, and a Copy button on each example. Help → Look Up (Shift+F1) shows the entry of the name at the cursor, as Edit code describes. Help → Keyboard Shortcuts lists the current scheme's keys. About Espresso shows the client's version, the protocol and IR metadata versions, and the license.

## The command line

The editor's executable also runs the server or a piece without the window. The executable, `espresso-editor`, chooses what to run from its first argument:

| Command | Runs |
|---|---|
| `espresso-editor` | The editor, with no folder open |
| `espresso-editor PROJECT` | The editor, on the folder `PROJECT` |
| `espresso-editor --headless [server options]` | The server alone, with `espresso-server`'s options ([Playing](playing.md#the-server)) |
| `espresso-editor --headless --play PIECE [options]` | A piece live, without the editor, until Ctrl+C |
| `espresso-editor --headless --render PIECE --out FILE.wav [options]` | A piece offline to a WAV file |
| `espresso-editor --help` | The usage |

`PIECE` is one of these:

- IR: an `.ir.json` file, or `-` for standard input.
- A `.lisp` entry file.
- A project folder. Its entry file is chosen by the rule in [Open a project](#open-a-project).

The bundled client compiles a `.lisp` piece and sends it to the server. The piece's folder is the `--root` unless the command line specifies one. Ctrl+C and SIGTERM pass to the server. The command exits with that program's status, or with 128 plus the signal's number. An invalid command line exits with status 2. A piece that does not compile, or an entry file that cannot be found, exits with status 1.

## The sidecar

The sidecar mode lets the editor drive the client. Run it with this command:

```bash
build/bin/espresso-client --serve [--port N]
```

The editor starts the client this way, as a child process. The client reads JSON-RPC 2.0 requests from standard input and writes responses and notifications to standard output, one message per line. It reaches the server on `127.0.0.1:N`.

The methods are `hello`, `project.open`, `project.files`, `file.read`, `file.stat`, `file.write`, `file.create`, `file.rename`, `run.play`, `run.eval`, `run.stop`, `server.connect`, `page.render`, `highlight`, `language`, and `shutdown`. `file.create` creates an empty file and any missing folders above it. The notifications are `console` and `status`.

Paths are relative to the project root that `project.open` specifies. After `shutdown`, or at the end of standard input, the client finishes the run requests it has already read and exits with status 0.
