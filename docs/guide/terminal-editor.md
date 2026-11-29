# The terminal editor

The terminal editor lets you write, play, and update a piece from a terminal, with the mouse or the keyboard.

The terminal editor is the client running in a terminal, without the GUI editor. It connects to a server that is started separately. By default, it connects to the server on `127.0.0.1:57190`.

```bash
build/bin/espresso-client [--settings FILE] [--port N] [PROJECT_DIR [FILE...]]
```

The editor opens the project in `PROJECT_DIR`, which defaults to the current directory. It then opens each `FILE`, given as a path in the project. Without a `FILE`, it opens the project's `main.lisp` if there is one, and otherwise an empty `*scratch*` buffer.

| Option | Effect |
|---|---|
| `--settings FILE` | Reads and writes the settings in `FILE` ([Settings](#settings)) |
| `--port N` | Connects to the server on port `N`, from 1 to 65535 |
| `--help` | Prints the usage |
| `--version` | Prints the version |

If `PROJECT_DIR` is not a directory, or an option is unknown, the client exits with status 2. Quitting the editor exits with status 0.

## The screen

The screen holds the project's files, the code, the console, and the server's state.

| Part | Contents |
|---|---|
| Header bar | ▶ Play and ■ Stop. The current file's name, with `•` while it has unsaved changes, and the project's folder. The Crossfade and Quantize fields. ≡, the main menu. ×, which quits |
| File list | The project's files as a single list of paths. Click a path to open the file. Drag the list's divider to resize it |
| Tabs | One tab for each buffer. A buffer with unsaved changes shows `•` after its name. × closes a tab, and + opens a file |
| Code | The buffer, with line numbers and syntax highlighting. The bracket that matches the one at the cursor is bold |
| Console | Messages from the client and the server. Drag its heading to resize it. Its Clear button empties it |
| Status bar | The server, the beat clock, the plan, the counters, the key scheme, and the cursor's line and column |
| Message line | The prompt, when one is open. Otherwise, the last message, or the tooltip of the control under the pointer |

In every scheme, F7 shows or hides the file list, and F9 shows or hides the console. The main menu's check items and Preferences do the same. In a terminal narrower than 72 columns, the editor hides the file list.

The file list leaves out hidden files and folders, and folders named `build`. A symbolic link is listed under its own name. The editor does not follow a link to a folder that contains the link. The editor reads the list when it starts and after each save.

Every command in the menus can be reached with the mouse. ≡ (or F10) opens the main menu. A right-click in the code (or Shift+F10) opens the context menu. A click places the cursor, a drag selects text, and the wheel scrolls.

| Menu | Items |
|---|---|
| Main menu | Open File…, Switch Buffer…, Save, Save As…, Close Tab; Find…, Evaluate Last Form; Show File List, Show Console; Preferences, Keyboard Shortcuts, About espresso |
| Context menu | Undo, Redo; Cut, Copy, Paste, Select All; Find…, Find Backward…, Find Next, Find Previous; Evaluate Last Form |

F1 lists the keyboard shortcuts of the current scheme. Each menu item shows its key.

Controls show their state:

- A control under the pointer is drawn in its hover color.
- A control that the pointer is holding down is drawn in its pressed color.
- A divider under the pointer, or being dragged, is drawn in the accent color.
- In a menu, the item under the pointer receives the focus.
- A control with nothing to act on is drawn in the secondary color and ignores presses. Examples are Stop before a plan plays, and Undo when there is no change to undo. Its tooltip is the same as when the control is enabled.

## Open and save files

Open the project's files in tabs and save them.

Open File… prompts for a path and offers the project's files as completions. Tab completes the longest common prefix. If the file is already open, the editor switches to its buffer. A path that does not exist opens an empty buffer, and the first save creates the file. Switch Buffer… prompts for the name of an open buffer. The editor refuses a file that cannot be read or is not UTF-8, and reports the reason in the console.

Save writes the file in one step. It writes a temporary file beside the file, then renames the temporary file over it. An interrupted save therefore leaves the old file intact. Save keeps the file's permissions. Saving through a symbolic link keeps the link and changes the contents of the file it points to. Save does not create missing folders. Save As… prompts for a path and writes the buffer there, replacing any file with that name. The editor does not watch for changes that other programs make to open files.

Closing a tab with unsaved changes asks whether to Cancel (Esc), Discard (D), or Save (Enter). Quitting asks about each buffer with unsaved changes in turn. Vim's `:q!` quits without asking.

## Play a piece

Play the project, then change the code and update it while it plays.

| Command | Effect |
|---|---|
| Play (▶, F5) | Compiles the project and plays it. If a piece is playing, Play updates it |
| Stop (■, F6) | Stops the piece. The piece fades out over the crossfade |
| Evaluate Last Form (F8) | Checks the syntax of the form that ends at or before the cursor, then compiles and plays the project as Play does |

Play compiles the project's `.lisp` files. For each open file, it uses the buffer's unsaved text in place of the file on disk. The editor chooses the entry file in this order:

1. `main.lisp`.
2. `NAME.lisp`, where `NAME` is the name of the project's folder.
3. The only `.lisp` file at the project's top level other than `project.lisp`.
4. The file being edited.

A compile that fails leaves the playing piece unchanged. Its errors appear in the console, which opens, and the message line reads `Errors found — see the console`. A console message that has a place in the project, such as an error, a warning, or a `called from` line, is underlined. Click it to open the file at that line and column.

The header's Crossfade field sets the crossfade of a swap. Click it to enter a duration, such as `50ms`. A plain number is in milliseconds. The wheel changes the value in steps of 10 ms. The Quantize field delays a swap to the next beat or bar of the server's beat clock. Its values are None, Beat, and Bar. When Update on Save is on, each save plays the project.

At startup, the client sends `/hello` to the server. While the server does not answer, the client tries again every second in the background. The console reports the first failure and the eventual connection, but not the attempts in between. If the server sends nothing for 1.5 seconds, the client reports it as lost and retries in the same way.

## The status bar

The status bar shows whether the server is connected, where the beat clock is, and where the cursor is. From left to right, the status bar shows:

- `● NAME`, the server's name, while connected. Otherwise, `○ Not connected`.
- The tempo of the server's beat clock, rounded to a tenth (`120 BPM`, `120.5 BPM`). It reads `— BPM` while the tempo is unknown.
- `Beat B.N`: the bar, and the beat within the bar, both counted from 1. Bars follow the meter of the active plan. `Beat 9.3` is the third beat of bar 9. It reads `—` while no plan is active or the server is not connected.
- While connected: `Plan N`, or `Plan —` when no plan is active. Then `Load NN%`, the load of the busiest thread, and `Threads N` when the server runs more than one thread.
- `Missed`, `Xruns`, and `Drops`: the server's missed deadlines, device xruns, and dropped messages.
- At the right edge, the key scheme with Vim's mode (`Vim Normal`), and `Ln L, Col C`.

The server reports these values ten times a second. When the bar is too narrow for all of them, it shows only the connection, the key scheme, and the cursor position.

## The console

The console shows what the client and the server report, including compile errors. It keeps the newest 1000 messages. These are information messages, errors (marked `✕`), and the server's messages. A message wider than the pane wraps onto more rows, indented under its first row. The wheel scrolls the console by rows. A new message scrolls the console to the end. Clear empties the console.

## Edit code

Search, select, and undo within each buffer.

- **Search.** Find… opens a prompt and searches forward as the text is typed. It matches the text exactly, including case, and wraps around at the end of the buffer. Find Backward… searches backward. While the prompt is open, the scheme's search keys move to the next and previous match. Enter keeps the match. Esc returns to where the search started. Find Next and Find Previous search again for the last text kept.
- **Selection.** Shift with a movement key selects text. A drag, Set Mark followed by movement, and Vim's visual mode also select text. Typing replaces the selection. Cut and Copy with no selection act on the current line.
- **Clipboard.** The editor has its own clipboard, separate from the system's.
- **Undo and redo.** Each buffer has its own undo history. A run of typed characters is one undo step.
- **Tab** inserts two spaces.

## Change the key scheme

Use the keys of an editor you already know. Set the key scheme in Preferences or in the settings file: `emacs` (the default), `cua`, `vim`, or `nano`. These movement keys work in every scheme:

- The arrow keys, Home, End, Page Up, and Page Down move the cursor. With Shift, they select.
- Ctrl with the arrow keys moves by words.
- Ctrl+Home and Ctrl+End move to the start and end of the buffer.
- Delete deletes forward.

| Key | Command, in every scheme |
|---|---|
| F1 | Keyboard Shortcuts |
| F5, F6 | Play, Stop |
| F7, F9 | Show File List, Show Console |
| F8 | Evaluate Last Form |
| F10, Shift+F10 | Main menu, context menu |
| F12 | Save As… |
| Alt+Right, Alt+Left | Next tab, previous tab |

| Command | emacs | cua | vim | nano |
|---|---|---|---|---|
| Open File… | C-x C-f | Ctrl+O | `:e` | Ctrl+R |
| Switch Buffer… | C-x b | Ctrl+P | `:b` | Alt+B |
| Save | C-x C-s | Ctrl+S | `:w` | Ctrl+O |
| Save As… | C-x C-w | F12 | `:saveas` | Alt+O |
| Close Tab | C-x k | Ctrl+W | `:bd` | Alt+K |
| Quit | C-x C-c | Ctrl+Q | `:q` | Ctrl+X |
| Next, previous tab | C-x Right, C-x Left | Ctrl+Page Down, Ctrl+Page Up | `gt`, `gT`; `:bn`, `:bp` | Alt+., Alt+, |
| Undo, Redo | C-/, C-M-_ | Ctrl+Z, Ctrl+Y | `u`, Ctrl+R | Alt+U, Alt+E |
| Cut, Copy, Paste | C-w, M-w, C-y | Ctrl+X, Ctrl+C, Ctrl+V | `d`, `y`, `p` (visual) | Ctrl+K, Alt+6, Ctrl+U |
| Select All | C-x h | Ctrl+A | | |
| Set Mark | C-SPC | | | Alt+A |
| Find…, Find Backward… | C-s, C-r | Ctrl+F, Ctrl+R | `/`, `?` | Ctrl+W, Ctrl+Q |
| Find Next, Previous | | F3, Shift+F3 | `n`, `N` | Alt+W, Alt+Q |
| Play, Stop | C-c C-c, C-c C-s | F5, F6 | `:play`, `:stop` | F5, F6 |
| Evaluate Last Form | C-x C-e | Ctrl+E | `:eval`, Ctrl+X Ctrl+E | Alt+R |
| Show File List, Console | C-c f, C-c o | F7, F9 | `:filelist`, `:console` | F7, F9 |
| Preferences | C-c , | | `:set` | |
| Cancel | C-g | Esc | Esc | Ctrl+C |

Each scheme also has keys of its own:

- **emacs.** Emacs's movement keys (C-f, C-b, C-n, C-p, M-f, M-b, C-a, C-e, M-m, C-v, M-v, M-<, M->). C-k kills to the end of the line.
- **vim.** The scheme starts in normal mode, with Vim's movement keys. `i`, `a`, `A`, `I`, `o`, and `O` enter insert mode. `x`, `X`, `dd`, `D`, `yy`, `p`, and `J` edit. `:wq` and `:x` save and quit.
- **nano.** nano's movement keys (Ctrl+F, Ctrl+B, Ctrl+N, Ctrl+P, Ctrl+A, Ctrl+E, Ctrl+V, Ctrl+Y, Alt+\, Alt+/).

## Preferences

Preferences change the theme, the keys, the playback settings, and the layout from inside the editor. Preferences is in the main menu. Changes apply immediately and are written to the settings file.

| Group | Setting | Settings key |
|---|---|---|
| Appearance | Theme | `:theme` |
| Keyboard | Key Scheme | `:keys` |
| Play | Crossfade, in steps of 10 ms | `:fade` |
| Play | Quantize | `:quant` |
| Play | Update on Save | `:rebuild-on-save` |
| Layout | Show File List | `:file-list` |
| Layout | Show Console | `:console` |

## Settings

The settings file keeps your preferences between sessions. The settings file is `$XDG_CONFIG_HOME/espresso/settings.lisp`. When `XDG_CONFIG_HOME` is not an absolute path, it is `~/.config/espresso/settings.lisp`. The `--settings` option specifies a different file. The file contains one `settings` form. The editor reads the form but never evaluates it:

```lisp
(settings
  :keys            :emacs   ; :emacs, :cua, :vim, or :nano
  :file-list       #t
  :console         #t
  :fade            50ms     ; a time from 0; a plain number is in seconds
  :quant           :none    ; :none, :beat, or :bar
  :rebuild-on-save #f       ; #t plays the project after each save
  :theme           :terminal
  :file-list-width 24       ; columns, 1 to 1000
  :console-height  8)       ; rows, 1 to 1000
```

The values shown are the defaults. When a setting changes, the editor writes the file, creating any missing folders above it. The rewrite keeps the values and drops comments. A setting with an invalid value keeps its default, and the console reports the file, line, and column. If the file cannot be read or does not parse, every setting keeps its default.

## Themes

A theme sets the editor's colors. Choose one with Preferences or the `:theme` setting.

| Theme | Setting |
|---|---|
| Terminal (default): the terminal's own palette | `:terminal` |
| Adwaita Dark | `:adwaita-dark` |
| Adwaita Light | `:adwaita-light` |
| Solarized Dark | `:solarized-dark` |
| Solarized Light | `:solarized-light` |
| Nord | `:nord` |
| High Contrast | `:high-contrast` |

Every theme assigns colors to the same roles: window, secondary text, rules, raised surfaces, fields, accent, destructive actions, selection, control states, status, and the ten syntax categories.

The truecolor themes keep these minimum contrast ratios:

- 4.5:1 for body text.
- 3:1 for secondary text, syntax, and status colors.
- 7:1 for body text and syntax in High Contrast.

On terminals without truecolor support, these themes fall back to 256 or 16 colors. An unknown theme name leaves the Terminal theme in use, and the console lists the available themes.
