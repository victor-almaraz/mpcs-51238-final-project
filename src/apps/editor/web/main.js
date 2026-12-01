// The GUI editor's window (tauri-editor.md §5.2): layout B in Carbon
// (brand/gui/design-guide.md §4–5, patterns.md §1–13). The top bar with
// Play, Update, and Stop, the navigator, tabs over the editor, the panel
// with Console and Problems, the status bar, and the banner for a missing
// server, over the workspace (workspace.js) and the sidecar (sidecar.js).
//
// Keys come from the chosen key scheme (schemes.js), which binds the
// commands below by name (commands.js). Go to File and Show All Commands are
// one picker (picker.js); find is CodeMirror's search under its overlay
// (find.js).

import { focusBack, focusLost, h, isMac, keyCaps, rove, roving, selectedText } from "./dom.js";
import { icon } from "./icons.js";
import { Sidecar, SidecarError } from "./sidecar.js";
import { Workspace, baseName, joinPath, parentOf, projectName, withoutSlash } from "./workspace.js";
import {
  editorState, EditorView, markEvaluated, nextDiagnostic, offsetOf, previousDiagnostic, showProblems, useScheme,
  useWrap, where,
} from "./codeEditor.js";
import { formAt, formBefore, formNames, tokenize } from "./lisp.js";
import { foldAll, foldCode, foldable, foldedRanges, unfoldAll, unfoldCode } from "@codemirror/language";
import { Annotation, EditorState, StateEffect, Transaction } from "@codemirror/state";
import { Picker, fuzzy } from "./picker.js";
import { completion, definitions } from "./complete.js";
import { actsOn, commandNamed, commandTable, menuOrder } from "./commands.js";
import { MenuBar, acceleratorOf, menuModel, withAccessKeys } from "./menubar.js";
import * as editing from "./editing.js";
import { SearchView } from "./search.js";
import { ReferenceView, highlighted, references, slug } from "./reference.js";
import { entriesOf, lookUpBox, primitiveSignature, setLookUp } from "./lookUp.js";
import { isName, usesOf } from "./rename.js";
import { markedLines, marksField, nextMark, previousMark, restoredMarks, savedMarks, setMarks, toggleMark } from "./marks.js";
import { findNext, findPrevious, openFind } from "./find.js";
import {
  bindingChord, bindingLabel, bindingLabels, bindingOf, chordTable, eventChord, fieldOwnsChord, schemeNames, schemes,
  setCommandRunner, watchVimMode,
} from "./schemes.js";

const layoutKey = "espresso.layout";

const projectsFolderKey = "espresso.projectsFolder";  // where New Project and Open Example last made a folder
const recentProjectsKey = "espresso.recentProjects";  // the folders opened, the last first (Open Recent…)
const runKey = "espresso.run";
// Preferences' themes (editor.css): Carbon, the default, then standard editor themes.
const themes = [["carbon", "Carbon"], ["dark-modern", "Dark Modern"], ["light-modern", "Light Modern"],
  ["solarized-dark", "Solarized Dark"], ["solarized-light", "Solarized Light"], ["monokai", "Monokai"]];
// A document shown in two editor groups (split-editor.md): the second view's state is a mirror that records no
// history; an edit passed from one view to the other carries `synced`, so it is not passed back.
const synced = Annotation.define();
const mirrored = EditorState.transactionExtender.of(() => ({ annotations: Transaction.addToHistory.of(false) }));
const preferencesKey = "espresso.preferences";  // word wrap, the code's size, the interface size, audio (patterns.md §23.5)
const codeSizes = { least: 8, most: 32, normal: 14 };
const schemeKey = "espresso.keys";
const recentKey = "espresso.recent";  // the recently opened files, by project
const marksKey = "espresso.marks";  // the marked lines, by project and file (patterns.md §21.7)
const pickerRows = 50;
const dragThreshold = 6;  // px a tab moves before it is dragged and not clicked
const tearDistance = 40;  // px beyond the tab strip a dragged page tab goes to leave the window
const logLimit = 1000;
const markMs = 600;  // how long an evaluated form stays marked
const toastMs = 5000;  // how long a toast shows: libadwaita's AdwToast default

/** Play's options (design-guide.md §5.1): crossfades in seconds, and the quantize grids. */
export const fades = [[0, "No Crossfade"], [0.05, "50 ms"], [0.25, "250 ms"], [1, "1 s"]];
export const grids = [["none", "None"], ["beat", "Beat"], ["bar", "Bar"]];

class App {
  /** @type {Sidecar | null} */
  sidecar = null;
  /** @type {Workspace} */
  workspace;
  /** The server's last `status` (tauri-editor.md §4.6), or null before the first. */
  status = null;
  /** Where the sidecar reaches the server, from `hello`: "127.0.0.1:57290". */
  serverAddress = "";
  /** True once the link has said anything about the server: a status or a server line. */
  serverReported = false;
  /** True once the server has answered in this session, so its absence is a lost connection. */
  wasConnected = false;
  /** True while a Retry is in flight. */
  connecting = false;
  /**
   * Whether the editor runs its own server (editor-refactor.md §4h.2): true
   * once it starts one, false when another server already had the port.
   */
  ownServer = null;
  /** How the editor's server ended, {code, line}, until it runs again. */
  serverStopped = null;
  /** Console entries: {kind, text, location?}. */
  log = [];
  /** The errors with a place since the last Play: {path, line, column, message}. */
  problems = [];
  #problemsVersion = 0;
  layout = { side: true, panel: true, top: true, tabs: true, status: true };
  run = { fade: 0.05, quantize: "none", updateOnSave: false };
  /**
   * The Preferences dialog's settings. `audio` is the editor's server's device, sample rate, and block size;
   * an empty name or a 0 is the server's default (the system's device, 48 kHz, 256 samples).
   */
  preferences = { theme: "carbon", wrap: false, codeSize: codeSizes.normal, interfaceSize: 1,
    audio: { output: "", input: "", sampleRate: 0, blockSize: 0 } };
  /** The audio devices the server lists ({outputs, inputs}), once Preferences has asked for them. */
  audioDevices = null;
  fullscreen = false;
  panelView = "console";
  sideView = "files";
  maximized = false;
  filter = "";
  /** The key scheme (schemes.js): "cua" by default (design-guide.md §8.3). */
  scheme = "cua";
  /** Vim's mode, under the Vim scheme. */
  vimMode = "normal";
  /** The project's files most recently opened, newest first. */
  recent = [];
  /** The sidecar's `hello`, for About. */
  hello = null;
  /** The sidecar's `language`, for completion, and the standard library's definitions. */
  language = null;
  #libraryDefinitions = [];
  #definitionCache = new WeakMap();
  /**
   * The piece's page (patterns.md §18): its port while a plan with a page
   * plays; whether its tab is open and current; where it opens by itself
   * when its port comes ("front", "behind" the code, or null: it does not);
   * and its own window's address while one is open.
   */
  page = { port: null, open: false, shown: false, group: null, pending: "front", windowUrl: null };
  #chords;
  #treeFocus = "";  // the tree's row that takes focus: a file's path, or a folder's with a trailing /
  #collapsed = new Map();  // the folders collapsed in the tree, by project root
  #splitObserver = null;
  #splits = [];  // each split of the tree with its element, sized by #sizeSplits

  constructor(root) {
    this.root = root;
    for (const [key, into] of [[layoutKey, this.layout], [runKey, this.run], [preferencesKey, this.preferences]]) {
      try {
        Object.assign(into, JSON.parse(localStorage.getItem(key) ?? "{}"));
      } catch {
        // A damaged entry keeps the defaults.
      }
    }
    if (this.layout.sideView === "search") this.sideView = "search";
    this.#applyTheme();
    const saved = localStorage.getItem(schemeKey);
    if (schemes[saved]) this.scheme = saved;
    this.#chords = chordTable(this.scheme);
    setCommandRunner((name) => this.runCommand(name));
    this.#build();
    window.addEventListener("keydown", (e) => this.#onKey(e), true);
    window.addEventListener("focus", () => this.#checkDisk());
    window.addEventListener("resize", () => {
      this.#fitPanel();
      // Full screen left from outside (the window's own control): the View menu's check follows.
      clearTimeout(this.#resized);
      this.#resized = setTimeout(() => {
        window.__TAURI__?.window?.getCurrentWindow?.().isFullscreen().then((on) => {
          if (on === this.fullscreen) return;
          this.fullscreen = on;
          this.renderMenuBar();
        }).catch(() => {});
      }, 200);
    });
    this.narrow.addEventListener("change", () => this.#focusOutOf(this.side, () => {
      this.sideOpen = false;
      this.renderLayout();
    }));
    // The secondary click opens the editor's own menu for what it is on; elsewhere, outside a field,
    // the webview's own menu does not open (patterns.md §20.7).
    document.addEventListener("contextmenu", (e) => {
      if (e.target.closest?.("input, textarea")) return;
      e.preventDefault();
      if (this.menu && this.menuIsContext) return;  // opened by its key a moment ago
      this.#contextFor(e.target, { x: e.clientX, y: e.clientY });
    });
  }

  // ---- The skeleton, built once (§1).

  #build() {
    const iconButton = (name, label, onclick) =>
      h("button", { class: "btn flat icon-only", title: label, "aria-label": label, onclick }, icon(name));

    this.playLabel = h("span", { class: "label" }, "Play");
    this.playButton = h("button", { class: "btn primary", onclick: () => this.play() },
      icon("play"), this.playLabel);
    this.optionsButton = h("button", { class: "btn primary arrow", title: "Play Options", "aria-label": "Play Options",
      "aria-haspopup": "menu", onclick: () => this.#toggleMenu(this.optionsButton, () => this.#optionsMenu()) },
    icon("down"));
    this.stopButton = h("button", { class: "btn flat", onclick: () => this.stop() },
      icon("stop"), h("span", { class: "label" }, "Stop"));
    // The piece's page, while it serves one: its tab opened again, or brought to the front.
    this.pageButton = h("button", { class: "btn flat", hidden: true, "aria-label": "Show Page",
      onclick: () => (this.page.windowUrl ? this.openPageWindow() : this.showPage()) },
      icon("globe"), h("span", { class: "label" }, "Page"));
    const top = this.top = h("header", { class: "top" },
      h("div", { class: "start" },
        h("div", { class: "split", role: "group", "aria-label": "Play" }, this.playButton, this.optionsButton),
        this.stopButton, this.pageButton),
      this.commandCenter = h("button", { class: "command-center", onclick: () => this.runCommand("switchBuffer") }),
      h("div", { class: "end" },
        // Split Editor on the focused group, beside the layout's other buttons (VS Code's top bar).
        this.splitToggle = iconButton("split", "Split Editor", () => this.runCommand("splitEditor")),
        this.sideToggle = iconButton("sidebar", "Side Bar", () => this.toggle("side")),
        this.panelToggle = iconButton("panel", "Panel", () => this.toggle("panel"))));

    this.banner = h("div", { class: "banner", role: "status", hidden: true });

    // The side bar's views, Files and Search, as tabs at its top (VS Code's Explorer and Search views).
    this.sideTitle = h("div", { class: "title" });
    this.tree = h("div", { class: "tree", role: "tree", "aria-label": "Project Files" });
    this.filesView = h("div", { class: "files", role: "tabpanel", id: "side-files", "aria-labelledby": "side-tab-files" },
      this.sideTitle, this.tree);
    this.search = new SearchView({ texts: () => this.#projectTexts(), goTo: (location) => this.goTo(location),
      replaceAll: async (edits) => {
        const { changes, files } = await this.#applyEdits(edits, "input.replace");
        this.notify(changes === 0 ? "Nothing to replace" : `Replaced ${counted(changes, "match", "matches")} in ${counted(files, "file")}`);
      } });
    this.search.element.setAttribute("role", "tabpanel");
    this.search.element.id = "side-search";
    this.search.element.setAttribute("aria-labelledby", "side-tab-search");
    this.sideTabs = [["files", "Files"], ["search", "Search"]].map(([name, label]) => h("button", {
      class: "view", role: "tab", "data-view": name, id: `side-tab-${name}`, "aria-controls": `side-${name}`,
      onclick: () => this.showSideView(name),
      onkeydown: (e) => {
        const to = { ArrowRight: "search", ArrowLeft: "files", Home: "files", End: "search" }[e.key];
        if (!to) return;
        e.preventDefault();
        this.showSideView(to, false);
        this.sideTabs.find((t) => t.dataset.view === to).focus();
      },
    }, h("span", { class: "label", "data-label": label }, label)));
    this.side = h("nav", { class: "side", "aria-label": "Side Bar" },
      h("div", { class: "bar" }, h("div", { class: "views", role: "tablist", "aria-label": "Side Bar" }, this.sideTabs)),
      this.filesView, this.search.element);

    // The editor groups (split-editor.md): the focused one's tab strip, view, and hosts are the window's.
    this.activeGroup = this.#makeGroup();
    this.groups = [this.activeGroup];
    this.groupsArea = h("div", { class: "groups" }, this.activeGroup.el);
    this.splitTree = this.activeGroup;  // a group, or { dir: "row" | "column", children, sizes }
    // The page's tab is in one group; it is current while it shows in the focused group.
    Object.defineProperty(this.page, "current", {
      get: () => this.page.shown && this.page.group === this.activeGroup,
      set: (on) => {
        if (on) Object.assign(this.page, { shown: true, group: this.activeGroup });
        else if (this.page.group === this.activeGroup) this.page.shown = false;
      },
    });
    // §18: the page's bar over its frame, or its empty state.
    this.pageAddress = h("span", { class: "address" });
    const pageButton = (name, label, onclick) =>
      h("button", { class: "btn flat icon-only", title: label, "aria-label": label, onclick }, icon(name));
    this.pageFrame = h("iframe", { class: "frame", sandbox: "allow-scripts allow-same-origin allow-forms",
      title: "The Piece's Page" });
    this.pageEmpty = h("div", { class: "page-empty" },
      h("h1", {}, "No Page Playing"),
      h("p", {}, "A piece's page shows here while it plays. A project names its page with :page-port in project.lisp."));
    this.pageView = h("div", { class: "page", hidden: true },
      h("div", { class: "bar" },
        pageButton("reload", "Reload", () => this.reloadPage()),
        this.pageAddress,
        h("span", { class: "grow" }),
        pageButton("window", "Open in Window", () => this.openPageWindow()),
        pageButton("external", "Open in Browser", () => this.openPageInBrowser())),
      this.pageFrame, this.pageEmpty);
    this.editorHost.append(this.pageView);

    // §7: Console and Problems; the filter applies to the console.
    this.logView = h("div", { class: "log", role: "log", "aria-label": "Console", id: "panel-console" });
    this.problemsView = h("div", { class: "log", role: "listbox", "aria-label": "Problems", id: "panel-problems" });
    roving(this.problemsView, ".problem", (row) => row.click());
    this.problemsBadge = h("span", { class: "badge", hidden: true });
    // The panel's views as tabs (the APG's tabs): one Tab stop, the arrows between them.
    const viewTab = (name, label, ...extra) => h("button", {
      class: "view", role: "tab", "data-view": name, id: `panel-tab-${name}`, "aria-controls": `panel-${name}`,
      onclick: () => this.showPanelView(name),
      onkeydown: (e) => {
        const names = this.panelTabs.map((t) => t.dataset.view);
        const i = names.indexOf(name);
        const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: names.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        const next = names[(to + names.length) % names.length];
        this.showPanelView(next);
        this.panelTabs[names.indexOf(next)].focus();
      },
    }, h("span", { class: "label", "data-label": label }, label), ...extra);
    this.panelTabs = [viewTab("console", "Console"), viewTab("problems", "Problems", this.problemsBadge)];
    this.filterField = h("input", {
      class: "filter", type: "search", placeholder: "Filter messages", "aria-label": "Filter Messages",
      oninput: () => {
        this.filter = this.filterField.value;
        this.renderLog();
      },
    });
    this.maxButton = iconButton("max", "Maximize Panel", () => this.toggleMaximized());
    this.splitter = this.#makeSplitter();
    this.panel = h("section", { class: "panel", "aria-label": "Panel" }, this.splitter,
      h("div", { class: "bar" },
        h("div", { class: "views", role: "tablist", "aria-label": "Panel" }, this.panelTabs),
        h("div", { class: "grow" }),
        h("div", { class: "tools" },
          this.filterField,
          this.clearButton = iconButton("clear", "Clear Console", () => this.clearLog()),
          this.maxButton,
          this.panelClose = iconButton("close", "Close Panel", () => this.toggle("panel")))),
      this.logView, this.problemsView);

    this.content = h("div", { class: "content", role: "main" }, this.groupsArea, this.panel);
    this.mainArea = h("div", { class: "main" }, this.side, this.content);
    this.statusBar = h("footer", { class: "status", "aria-label": "Status" });
    // One polite live region for what changes without focus moving: toasts, the play state, counts.
    this.liveRegion = h("div", { class: "sr-only", role: "status", "aria-live": "polite" });
    this.window = h("div", { class: "window" }, top, this.banner, this.mainArea, this.statusBar, this.liveRegion);
    this.root.append(this.window);
    this.picker = new Picker(this.window, () => this.#restoreFocus());
  }

  /**
   * An editor group (split-editor.md): a tab strip over the code's view, with the empty state and Help's
   * references (reference.js, drawn as prose in place of the code) in the same place.
   */
  #makeGroup() {
    const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Open Files" });
    // A wheel scrolls the strip across, as a mouse has no horizontal wheel.
    tabs.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        tabs.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
    const host = h("div", { class: "editor" });
    const view = new EditorView({ parent: host });
    const empty = h("div", { class: "empty" });
    const referenceHost = h("div", { class: "reference-host", hidden: true });
    host.append(empty, referenceHost);
    const group = { el: h("div", { class: "group" }, tabs, host), tabs, host, view, empty, referenceHost,
      docIds: [], currentId: null, mirrors: new Map() };
    // A click or focus in a group makes it the focused one, the group commands act on.
    group.el.addEventListener("focusin", () => this.#focusGroup(group));
    host.addEventListener("pointerdown", () => this.#focusGroup(group));
    return group;
  }

  // Focus into a group: its code, its page's tab, or its empty state's first control.
  #focusInGroup(group) {
    if (this.page.shown && this.page.group === group) group.tabs.querySelector(".page-tab")?.focus();
    else if (this.workspace.document(group.currentId)?.reference) this.workspace.document(group.currentId).referenceView.focus();
    else if (group.currentId !== null) group.view.focus();
    else group.empty.querySelector("button")?.focus();
  }

  // The one way the focused group changes: its current document becomes the workspace's.
  #activate(group) {
    this.activeGroup = group;
    this.workspace.currentId = group.currentId;
    this.#watchMode();
  }

  /** Makes `group` the focused one, and draws what follows the focused group. */
  #focusGroup(group) {
    if (group === this.activeGroup || !this.groups.includes(group)) return;
    this.#activate(group);
    this.renderTabs();
    this.renderEditor();
    this.renderSide();
    this.renderStatus();
    this.renderTitle();
  }

  /**
   * Split Editor (VS Code's): the focused group's document, or its page, in a new group beside it, to the right
   * (`dir` "row") or below ("column"), which takes focus. A reference stays in its group (one element each).
   */
  splitEditor(dir = "row") {
    if (!this.commandEnabled("splitEditor")) return;
    const from = this.activeGroup;
    const page = this.page.current;
    const group = this.#makeGroup();
    if (page) {
      Object.assign(this.page, { group, shown: true });
    } else {
      group.docIds = [this.workspace.currentId];
      group.currentId = this.workspace.currentId;
    }
    this.#place(from, group, dir);
    this.#activate(group);
    this.renderAll();
    this.#focusInGroup(group);
  }

  // Puts `group` beside `target` in the split tree, and draws it: in its row or column when the split goes that way,
  // else in a new split of the two. The two share `target`'s room.
  #place(target, group, dir, before = false) {
    const place = (node) => {
      if (node === target) return { dir, children: before ? [group, target] : [target, group], sizes: [1, 1] };
      if (!node.children) return node;
      const i = node.children.indexOf(target);
      if (i >= 0 && node.dir === dir) {
        const half = node.sizes[i] / 2;
        node.children.splice(before ? i : i + 1, 0, group);
        node.sizes.splice(i, 1, half, half);
        return node;
      }
      node.children = node.children.map(place);
      return node;
    };
    this.splitTree = place(this.splitTree);
    this.groups = this.#leaves(this.splitTree);
    this.#layoutGroups();
  }

  #leaves(node) {
    return node.children ? node.children.flatMap((c) => this.#leaves(c)) : [node];
  }

  // Takes document `id`'s tab out of `group`; the group's current tab goes to its neighbour.
  #removeTab(group, id) {
    const i = group.docIds.indexOf(id);
    if (i < 0) return;
    group.docIds.splice(i, 1);
    group.mirrors.delete(id);
    if (group.currentId === id) group.currentId = group.docIds[Math.min(i, group.docIds.length - 1)] ?? null;
  }

  /**
   * Moves the document `id` (or the page, "page") from group `from` to group `to`, where it becomes the current tab
   * and takes the focus; `from` closes when it is left empty (VS Code's Move Editor into Group).
   */
  #moveEditor(id, from, to) {
    if (id === "page") {
      Object.assign(this.page, { group: to, shown: true });
    } else {
      if (!to.docIds.includes(id)) to.docIds.push(id);
      to.currentId = id;
      if (from !== to) this.#removeTab(from, id);
    }
    if (from !== to && from.currentId === null && this.page.group === from && id !== "page") this.page.shown = true;
    this.#activate(to);
    this.#closeEmptyGroups();
    this.renderAll();
    this.#focusInGroup(to);
  }

  /** Move Editor into Next Group (`step` 1) or Previous Group (-1): a new group there when there is none. */
  moveEditorToGroup(step) {
    const from = this.activeGroup;
    const id = this.page.current ? "page" : this.workspace.currentId;
    if (id === null) return;
    let to = this.groups[this.groups.indexOf(from) + step];
    if (!to) {
      to = this.#makeGroup();
      this.#place(from, to, "row", step < 0);
    }
    this.#moveEditor(id, from, to);
  }

  /** Open to the Side (VS Code's): `path` in the group to the right of the focused one, or in a new one there. */
  async openToSide(path) {
    const from = this.activeGroup;
    let to = this.groups[this.groups.indexOf(from) + 1];
    if (!to) {
      to = this.#makeGroup();
      this.#place(from, to, "row");
    }
    this.#activate(to);
    const opened = await this.openFile(path);
    if (!opened) this.#closeEmptyGroups();
    this.renderAll();
    return opened;
  }

  /** Split Right and Split Down on a tab's menu: that tab's document in a new group. */
  #splitTab(group, id, dir) {
    this.#focusGroup(group);
    if (id === "page") this.showPage();
    else this.showDocument(id);
    this.splitEditor(dir);
  }

  /** Close Group: the focused group's tabs close (each asking as Close does, unless another group shows it). */
  async closeGroup(group = this.activeGroup) {
    for (const id of [...group.docIds]) {
      if (!(await this.closeIn(group, id))) return false;
    }
    if (this.page.open && this.page.group === group && this.groups.length > 1) this.closePage();
    this.#closeEmptyGroups();
    return true;
  }

  /**
   * Closes document `id`'s tab in `group`: the document stays open while another group shows it; otherwise it
   * closes, as Close does.
   */
  async closeIn(group, id) {
    if (!this.groups.some((g) => g !== group && g.docIds.includes(id))) {
      if (group !== this.activeGroup) this.#focusGroup(group);
      return this.close(id);
    }
    this.#removeTab(group, id);
    if (group === this.activeGroup) this.workspace.currentId = group.currentId;
    this.#closeEmptyGroups();
    this.renderAll();
    return true;
  }

  // A group with no tab closes, unless it is the only one (VS Code's); the focus goes to a neighbour.
  #closeEmptyGroups() {
    let changed = false;
    for (const group of [...this.groups]) {
      if (this.groups.length === 1) break;
      if (group.docIds.length || (this.page.open && this.page.group === group)) continue;
      const i = this.groups.indexOf(group);
      const remove = (node) => {
        if (!node.children) return node;
        const at = node.children.indexOf(group);
        if (at >= 0) {
          node.children.splice(at, 1);
          const [size] = node.sizes.splice(at, 1);
          node.sizes[Math.max(0, at - 1)] += size;
        }
        node.children = node.children.map(remove);
        return node.children.length === 1 ? node.children[0] : node;
      };
      this.splitTree = remove(this.splitTree);
      this.groups = this.#leaves(this.splitTree);
      group.view.destroy();
      if (this.activeGroup === group) this.#activate(this.groups[Math.max(0, i - 1)]);
      changed = true;
    }
    if (changed) this.#layoutGroups();
  }

  // Draws the split tree: each split a grid of its children, a divider between two, sized by the split's sizes when
  // it is in the window, and again whenever the window's room changes.
  #layoutGroups() {
    const focused = document.activeElement;
    const splits = [];
    const build = (node) => {
      if (!node.children) return node.el;
      const el = h("div", { class: `group-split ${node.dir}` });
      node.children.forEach((child, i) => {
        if (i) el.append(this.#divider(node, i, el));
        el.append(build(child));
      });
      splits.push([node, el]);
      return el;
    };
    this.groupsArea.replaceChildren(build(this.splitTree));
    this.#splits = splits;
    this.#sizeSplits();
    if (!this.#splitObserver) {
      this.#splitObserver = new ResizeObserver(() => this.#sizeSplits());
      this.#splitObserver.observe(this.groupsArea);
    }
    this.groupsArea.classList.toggle("split-up", this.groups.length > 1);
    if (focused?.isConnected && focused !== document.activeElement) focusBack(focused);
  }

  #sizeSplits() {
    for (const [node, el] of this.#splits) this.#sizeSplit(node, el);
  }

  // A split's tracks in whole pixels (design-guide.md §4: every bar starts on a pixel), the last taking the rest; the
  // shares are the split's sizes.
  #sizeSplit(node, el) {
    const across = node.dir === "row";
    const room = (across ? el.clientWidth : el.clientHeight) - (node.sizes.length - 1);
    const total = node.sizes.reduce((a, b) => a + b, 0);
    const tracks = node.sizes.map((size, i) => (i === node.sizes.length - 1 || room <= 0
      ? `minmax(0, ${size}fr)` : `${Math.round((size / total) * room)}px`));
    el.style[across ? "gridTemplateColumns" : "gridTemplateRows"] = tracks.join(" 1px ");
  }

  // The line between two groups, which the pointer drags and the arrows move (as the panel's splitter).
  #divider(node, i, el) {
    const across = node.dir === "row";
    const move = (by) => {
      const total = node.sizes[i - 1] + node.sizes[i];
      const room = across ? el.clientWidth : el.clientHeight;
      const share = (by / Math.max(room, 1)) * node.sizes.reduce((a, b) => a + b, 0);
      const before = Math.min(Math.max(node.sizes[i - 1] + share, total * 0.1), total * 0.9);
      node.sizes[i - 1] = before;
      node.sizes[i] = total - before;
      this.#sizeSplit(node, el);
    };
    const divider = h("div", { class: "divider", role: "separator", tabindex: "0",
      "aria-orientation": across ? "vertical" : "horizontal", "aria-label": "Resize Editor Groups",
      onkeydown: (e) => {
        const by = { ArrowLeft: -16, ArrowUp: -16, ArrowRight: 16, ArrowDown: 16 }[e.key];
        if (by === undefined) return;
        e.preventDefault();
        move(by);
      },
      onpointerdown: (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        divider.setPointerCapture(e.pointerId);
        let last = across ? e.clientX : e.clientY;
        divider.onpointermove = (m) => {
          const at = across ? m.clientX : m.clientY;
          move(at - last);
          last = at;
        };
        divider.onpointerup = () => {
          divider.onpointermove = null;
          divider.onpointerup = null;
        };
      } });
    return divider;
  }

  // ---- One document in two groups (split-editor.md): its state holds the history, in the focused group's view;
  // another group's view holds a mirror; an edit in either is applied to the other.

  // The group whose view shows the document's own state: the first that shows it, kept while it does.
  #primaryOf(doc) {
    if (doc.primary && this.groups.includes(doc.primary) && doc.primary.docIds.includes(doc.id)) return doc.primary;
    doc.primary = this.groups.find((g) => g.docIds.includes(doc.id)) ?? null;
    doc.primary?.mirrors.delete(doc.id);
    return doc.primary;
  }

  // The state `group`'s view shows for `doc`: the document's own, or the group's mirror of it, kept to its text. The
  // focused group takes the document's own state, so every scheme's Undo (Vim's u, nano's Alt+U, Emacs's C-/, which
  // act on the view) finds the history where the user types.
  #stateIn(group, doc) {
    if (doc.reference) return doc.state;
    const primary = this.#primaryOf(doc);
    if (primary === group) return doc.state;
    if (group === this.activeGroup) {
      this.#takePrimary(group, primary, doc);
      return doc.state;
    }
    let mirror = group.mirrors.get(doc.id) ?? doc.state.update({ effects: StateEffect.appendConfig.of(mirrored) }).state;
    if (!mirror.doc.eq(doc.state.doc)) {  // changed without a view (a reload, Replace All in a closed file)
      mirror = mirror.update({ changes: { from: 0, to: mirror.doc.length, insert: doc.state.doc }, annotations: synced.of(true) }).state;
    }
    group.mirrors.set(doc.id, mirror);
    return mirror;
  }

  // Makes `group` the one whose view shows `doc`'s own state, keeping the cursor its mirror had; the group that had it
  // keeps its view, its cursor and scroll, as a mirror from now on.
  #takePrimary(group, old, doc) {
    const mirror = group.mirrors.get(doc.id);
    doc.primary = group;
    group.mirrors.delete(doc.id);
    const config = { effects: StateEffect.appendConfig.of(mirrored), annotations: synced.of(true) };
    if (old.view.state === doc.state) old.view.dispatch(config);  // its update keeps it as old's mirror (#edited)
    else old.mirrors.set(doc.id, doc.state.update(config).state);
    if (mirror?.doc.eq(doc.state.doc)) {
      this.workspace.update(doc.id, doc.state.update({ selection: mirror.selection, annotations: synced.of(true) }).state);
    }
  }

  // Applies `spec` to `group`'s mirror of `doc`: through its view while it shows the mirror, else to the mirror kept.
  #applyToMirror(group, doc, spec) {
    const mirror = group.mirrors.get(doc.id);
    if (group.view.state === mirror) group.view.dispatch(spec);
    else group.mirrors.set(doc.id, mirror.update(spec).state);
  }

  // Applies `changes` to the mirrors of `doc` in every group but `origin`.
  #mirror(doc, changes, origin) {
    for (const group of this.groups) {
      if (group !== origin && group.mirrors.has(doc.id)) this.#applyToMirror(group, doc, { changes, annotations: synced.of(true) });
    }
  }

  /** The focused group's code view, tab strip, and places: the ones commands act on. */
  get view() { return this.activeGroup.view; }
  get tabs() { return this.activeGroup.tabs; }
  get editorHost() { return this.activeGroup.host; }
  get empty() { return this.activeGroup.empty; }
  get referenceHost() { return this.activeGroup.referenceHost; }

  // After the picker: focus goes back where it was before the chosen row runs, so the row acts where the
  // user was (a side bar row's file) and a picker or dialog it opens returns there too.
  #restoreFocus() {
    const before = this.focusBefore;
    this.focusBefore = null;
    const lost = focusLost();
    if (lost && before?.isConnected) focusBack(before);
  }

  // ---- Starting.

  async start() {
    this.workspace = new Workspace(
      { request: (method, params) => this.#call(method, params) },
      (text, path) => editorState(text, path, this.scheme, (state, update) => this.#edited(state, update), {
        extras: completion(() => this.language, (state) => this.#otherDefinitions(state)),
        marks: this.#keptMarks()[path], wrap: this.preferences.wrap,
      }));
    this.#applyCodeSize();
    this.#applyInterfaceSize();
    this.workspace.addEventListener("change", (e) => this.#changed(e.detail));
    this.renderAll();
    if (!window.__TAURI__) {
      this.#clientStarted();
      this.addLog({ kind: "error", text: "Not running in the editor: open it with cargo tauri dev" });
      return;
    }
    this.#guardClose();
    // The editor's server starts first, so the client's link finds it listening.
    const events = window.__TAURI__.event;
    await events?.listen("server-line", ({ payload }) => this.addLog({ kind: "server", text: payload.text }));
    await events?.listen("server-exit", ({ payload }) => this.#serverEnded(payload));
    await events?.listen("project-changed", ({ payload }) => this.#diskChanged(payload));
    // Only a project named on the command line (espresso PROJECT) opens at start; otherwise the window starts with
    // no folder, its Open Folder, New Project, Open Example, and recent folders. The server needs no project: it
    // reads only the files the client sends with each piece.
    const launched = await window.__TAURI__.core?.invoke("launch_project").catch(() => null);
    await this.#startServer();
    const connected = await this.#connectClient();
    this.#clientStarted();
    // A folder the user opened meanwhile (Open Folder, a recent one) is not replaced by the launched one.
    if (connected && launched && this.workspace.root === null) await this.openProject(launched);
  }

  // The client: started, its notifications followed, and greeted. False when it could not start, said in the
  // banner, whose Restart starts it again (restartClient).
  async #connectClient() {
    try {
      this.sidecar = await Sidecar.start();
    } catch (error) {
      this.clientStopped = String(error.message ?? error);
      this.#failed(`The client could not start: ${this.clientStopped}`, "The client could not start");
      this.renderServer();
      return false;
    }
    this.clientStopped = null;
    this.sidecar.on("status", (s) => {
      this.status = s;
      this.serverReported = true;
      if (s.connected) {
        this.wasConnected = true;
        this.serverStopped = null;
      }
      this.#pageChanged(s.connected ? s.page ?? null : null);
      this.renderServer();
    });
    this.sidecar.on("console", (entry) => this.addLog(entry));
    this.sidecar.on("close", (reason) => {
      this.sidecar = null;
      this.clientStopped = reason;
      this.#failed(`The client stopped: ${reason}`, "The client stopped");
      this.renderServer();
    });
    try {
      const hello = await this.sidecar.request("hello");
      this.hello = hello;
      this.serverAddress = hello.server ?? "";
    } catch {
      return false;  // it stopped already: its close said so
    }
    this.#learnLanguage();
    this.renderServer();
    return true;
  }

  /** Restart, in the banner while the client is not running: it starts again, with the open project. */
  async restartClient() {
    if (this.sidecar || this.connecting) return;
    this.connecting = true;
    this.renderBanner();
    const connected = await this.#connectClient();
    if (connected) await this.workspace.reattach().catch(() => {});  // the new client, told the open project
    this.connecting = false;
    this.renderServer();
  }

  // Every request to the client, once it has started; while it is not running, refused with a plain reason.
  async #call(method, params) {
    await this.#clientReady;
    if (!this.sidecar) throw new SidecarError({ code: -1, message: "the client is not running" });
    return this.sidecar.request(method, params);
  }

  clientStopped = null;  // why the client is not running, or null while it runs

  /** Whether the client is not running (it stopped, or could not start). */
  get clientDown() {
    return this.clientStopped !== null;
  }
  #clientStarted = () => {};
  #clientReady = new Promise((resolve) => {
    this.#clientStarted = resolve;
  });

  // ---- Commands.

  /** Chooses a folder and opens it as the project (Open Folder…). */
  async openFolder() {
    const dialog = window.__TAURI__?.dialog;
    if (!dialog) return;
    const root = await dialog.open({ directory: true, multiple: false, title: "Open Folder" });
    if (typeof root !== "string") return;  // cancelled
    if (!(await this.settleChanges())) return;
    await this.openProject(root);
  }

  /** Opens the project at `root`; false when it did not open (Cancel at the piece's stop, or a failure, said). */
  async openProject(root) {
    await this.#commitTrash();
    // Another project stops the piece; the same one again does not.
    const same = this.workspace.root !== null && root.replace(/\/+$/, "") === this.workspace.root;
    if (!same && !(await this.#stopForProject(`Opening “${projectName(root)}”`))) return false;
    const focused = document.activeElement;
    this.opening = projectName(root);  // the side bar says so while a large folder is listed
    this.renderSide();
    try {
      await this.workspace.openProject(root);
    } catch (error) {
      this.#failed(`Could not open ${root}: ${error.message}`, `Could not open “${projectName(root)}”`);
      return false;
    } finally {
      this.opening = null;
      this.renderSide();
    }
    this.#noteRecentProject(this.workspace.root);
    this.page.pending = "front";  // a project's first page opens by itself
    // A folder the user opens shows its files, the side bar opened for them, unless focus went elsewhere meanwhile
    // (a file opened).
    this.showSideView("files", false);
    const lost = focusLost() || document.activeElement === focused;
    if (lost) this.#treeRow()?.focus();
    if (!same) {
      await this.#closePageWindow();  // the last project's page, whose piece has stopped
    }
    return true;
  }

  opening = null;  // the name of the project being opened, while its folder is listed

  async openFile(path) {
    if (this.workspace.root === null) return false;  // a link left from a closed project
    try {
      if (this.workspace.current?.path !== path) this.#remember();
      await this.workspace.openFile(path);
      if (this.narrow.matches && this.sideOpen) {  // the overlay gives way to the file it opened
        this.sideOpen = false;
        this.renderLayout();
      }
      if (this.page.current) this.showDocument(this.workspace.currentId);  // the file in place of the page
      this.view.focus();
      return true;
    } catch (error) {
      this.#failed(`Could not open ${path}: ${error.message}`, `Could not open “${baseName(path)}”`);
      return false;
    }
  }

  // ---- Files (patterns.md §20.7, §23.5): new, rename, move to trash, copy a path, reveal.

  // The file a command acts on: the one named, else the tree's focused row while the tree has focus, else the current file.
  // Whether the command runs from `key`, pressed in the code.
  #keyFromCode(key) {
    const e = window.event;
    return e instanceof KeyboardEvent && e.key === key && this.view.contentDOM.contains(document.activeElement)
      && Boolean(this.workspace.current?.path.endsWith(".lisp")) && !this.workspace.current?.reference;
  }

  #withFile(path, act) {
    const focused = this.tree.contains(document.activeElement) ? document.activeElement.closest(".row")?.title : null;
    const target = path ?? focused ?? this.workspace.current?.path;
    if (target) return act(target);
    return undefined;
  }

  /** Asks for a new file's path, in `dir` when given, creates it, and opens it. */
  newFile(dir = "") {
    if (this.workspace.root === null) return;
    this.#askName({
      heading: "New File", value: dir ? `${dir}/` : "", button: "Create",
      submit: async (path) => {
        const error = await this.#fileRequest("file.create", { path });
        if (error) return error;
        await this.workspace.refreshFiles();
        await this.openFile(path);
        return null;
      },
    });
  }

  /** Asks for a file's new path and renames it, its open tab with it. */
  renameFile(path) {
    const slash = path.lastIndexOf("/");
    this.#askName({
      heading: `Rename “${baseName(path)}”`, value: path, select: [slash + 1, path.lastIndexOf(".") > slash ? path.lastIndexOf(".") : path.length],
      button: "Rename",
      submit: async (to) => {
        if (to === path) return null;
        const error = await this.#fileRequest("file.rename", { from: path, to });
        if (error) return error;
        this.workspace.renamed(path, to);
        this.#pathMoved(path, to);
        await this.workspace.refreshFiles();
        return null;
      },
    });
  }

  // A renamed file takes what the window keeps by its path along: its marks, history, place among the
  // recently opened and the closed, and its problems.
  #pathMoved(from, to) {
    const move = (p) => (p === from ? to : p);
    this.recent = [...new Set(this.recent.map(move))];
    this.#saveRecent();
    this.#closed = this.#closed.map(move);
    for (const place of [...this.#history.back, ...this.#history.forward]) place.path = move(place.path);
    for (const problem of this.problems) problem.path = move(problem.path);
    try {
      const all = JSON.parse(localStorage.getItem(marksKey) ?? "{}");
      const project = all[this.workspace.root];
      if (project?.[from]) {
        project[to] = project[from];
        delete project[from];
        localStorage.setItem(marksKey, JSON.stringify(all));
      }
    } catch {
      // Damaged storage keeps nothing.
    }
    this.renderProblems();
  }

  // A file request's error message, or null when it succeeded.
  async #fileRequest(method, params) {
    try {
      if (this.#trashing?.path === (params.to ?? params.path)) await this.#commitTrash();  // the name is free once moved
      await this.#call(method, params);
      return null;
    } catch (error) {
      // A path outside the project, from the protocol's words to the user's.
      if (error.code === -32602) return "Choose a name inside the project's folder";
      return error.message ?? String(error);
    }
  }

  #resized = 0;
  #trashing = null;  // the file moved to the trash, until its toast goes: {path, root}

  /**
   * Moves `path` to the trash: at once to the eye, and with Undo while the
   * toast shows (the HIG: undo over confirmation); the move itself happens
   * when the toast goes, another file moves, the project changes, or the
   * window closes. An open file closes first, asking as Close does. Focus
   * goes to the row that takes the file's place.
   */
  async trashFile(path) {
    await this.#commitTrash();
    const open = this.workspace.documentOf(path);
    if (open && !(await this.close(open.id))) return;
    const row = [...this.tree.querySelectorAll(".row")].findIndex((r) => r.title === path);
    const inTree = this.tree.contains(document.activeElement);
    this.#trashing = { path, root: this.workspace.root };
    this.workspace.hideFile(path);
    this.#toast(`“${baseName(path)}” moved to trash`, {
      action: "Undo", onAction: () => this.#undoTrash(), onExpire: () => this.#commitTrash(),
    });
    if (inTree && this.workspace.files.length) {
      // Focus to the row now in its place.
      const entries = this.#treeEntries();
      this.#treeFocus = entries[Math.min(Math.max(row, 0), entries.length - 1)].key;
      this.renderSide();
      this.#treeRow()?.focus();
    }
  }

  async #commitTrash() {
    const pending = this.#trashing;
    if (!pending) return;
    this.#trashing = null;
    this.#hideToast();
    try {
      await window.__TAURI__?.core?.invoke("file_trash", { root: pending.root, path: pending.path });
    } catch (error) {
      this.#failed(`Could not move ${pending.path} to the trash: ${error.message ?? error}`,
        `Could not move “${baseName(pending.path)}” to the trash`);
    }
    this.workspace.unhideFile(pending.path);
    if (this.workspace.root === pending.root) await this.workspace.refreshFiles();
  }

  #undoTrash() {
    const pending = this.#trashing;
    if (!pending) return;
    this.#trashing = null;
    this.#hideToast();
    this.workspace.unhideFile(pending.path);
    if (this.workspace.root === pending.root) this.workspace.refreshFiles();
  }

  #copyText(text, done = null) {
    navigator.clipboard.writeText(text).then(() => done && this.notify(done), (error) =>
      this.#failed(`Could not copy: ${error.message ?? error}`, "Could not copy"));
  }

  #reveal(path) {
    window.__TAURI__?.opener?.revealItemInDir(`${this.workspace.root}/${path}`).catch((error) =>
      this.#failed(`Could not show ${path} in the file manager: ${error.message ?? error}`,
        "Could not show the file in the file manager"));
  }

  /** Shows the side bar with `path`'s row focused. */
  revealInSideBar(path) {
    this.showSideView("files", false);
    if (!this.workspace.files.includes(path)) return;
    // The folders above it open.
    const collapsed = this.#collapsedFolders();
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) collapsed.delete(path.slice(0, i + 1));
    this.#treeFocus = path;
    this.renderSide();
    const row = this.#treeRow();
    row?.focus();
    row?.scrollIntoView({ block: "nearest" });
  }

  // ---- The name popover (GNOME Builder's, patterns.md §20.6): a heading, the field, an inline error, one action.

  #askName({ heading, value, select, button, submit }) {
    this.#closeAsk();
    // Where focus goes back to: what had it, or the code when that leaves (the APG's dialog).
    const before = document.activeElement;
    const beforeRow = before?.closest?.(".tree .row")?.title;  // the tree is drawn again meanwhile: its row by path
    const back = () => {
      const row = beforeRow && [...this.tree.querySelectorAll(".row")].find((r) => r.title === beforeRow);
      if (row) row.focus();
      else if (before?.isConnected && before !== document.body) focusBack(before);
      else this.#focusContent();
    };
    const { field, error, fail } = this.#nameField(heading, value);  // the popover's own keys run Enter
    const action = h("button", { class: "btn primary" }, button);
    const go = async () => {
      const name = field.value.trim();
      if (!name || name.endsWith("/")) {
        fail("Type a name for the file");
        return;
      }
      action.disabled = true;
      let problem;
      try {
        problem = await submit(name);
      } catch (error) {
        problem = error.message ?? String(error);
      } finally {
        action.disabled = false;
      }
      if (problem) {
        fail(problem);
        return;
      }
      this.#closeAsk();
      // On success, focus stays where the work went: the file opened, else what had it before.
      if (!this.view.contentDOM.contains(document.activeElement)) back();
    };
    action.onclick = go;
    // Create waits for a name, as GNOME's name popovers do.
    const empty = () => { action.disabled = !field.value.trim(); };
    field.addEventListener("input", empty);
    empty();
    const box = h("div", { class: "popover", role: "dialog", "aria-modal": "true", "aria-label": heading },
      h("h2", {}, heading), field, error, h("div", { class: "actions" }, action));
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        go();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.#closeAsk();
        back();
      } else if (e.key === "Tab") {  // focus stays in the popover: the field, then its action
        e.preventDefault();
        (document.activeElement === field ? action : field).focus();
      }
    });
    this.ask_ = box;
    this.window.append(box);
    // A press outside it cancels it, as Escape does (the HIG's popovers).
    this.askOutside = (e) => {
      if (box.contains(e.target)) return;
      this.#closeAsk();
      back();
    };
    document.addEventListener("pointerdown", this.askOutside, true);
    field.focus();
    const [from, to] = select ?? [value.length, value.length];
    field.setSelectionRange(from, to);
  }

  // A name's field and the error under it, as New File's popover and New Project's dialog ask for one: the error read
  // out, the field marked invalid until it changes; `onEnter` runs on Enter, when given.
  #nameField(label, value, onEnter = null) {
    const errorId = `name-error-${this.#menuIds++}`;
    const field = h("input", { class: "field", value, "aria-label": label, spellcheck: "false",
      "aria-describedby": errorId });
    const error = h("div", { class: "error", id: errorId, role: "alert" });
    const fail = (message) => {
      error.textContent = message;
      field.setAttribute("aria-invalid", "true");
      field.focus();
    };
    field.addEventListener("input", () => {
      error.textContent = "";
      field.removeAttribute("aria-invalid");
    });
    if (onEnter) {
      field.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        onEnter();
      });
    }
    return { field, error, fail };
  }

  #closeAsk() {
    this.ask_?.remove();
    this.ask_ = null;
    if (this.askOutside) document.removeEventListener("pointerdown", this.askOutside, true);
    this.askOutside = null;
  }

  // ---- The toast (the HIG's: one at a time, at the window's foot, with at most one action; dismissible).

  #toastNow = null;  // {element, timer, remaining, started, onExpire}

  /**
   * Shows `message` for `timeout` ms, with an `action` button when given.
   * The time stops while the pointer is over the toast or it has focus; a
   * newer toast, the close button, or Escape ends it, as its time does,
   * calling `onExpire`.
   */
  #toast(message, { action = null, onAction = () => {}, onExpire = () => {}, timeout = toastMs } = {}) {
    this.#endToast();
    const close = h("button", { class: "btn flat icon-only", title: "Close", "aria-label": "Close",
      onclick: () => this.#endToast() }, icon("close"));
    const actionButton = action ? h("button", { class: "btn flat action", onclick: () => {
      this.#hideToast();
      onAction();
    } }, action) : null;
    const element = h("div", { class: "toast", role: "group", "aria-label": "Notice" },
      h("span", { class: "message" }, message), actionButton, close);
    const toast = { element, timer: null, remaining: timeout, started: 0, onExpire };
    const run = () => {
      toast.started = performance.now();
      toast.timer = setTimeout(() => this.#endToast(toast), toast.remaining);
    };
    const pause = () => {
      if (toast.timer === null) return;
      clearTimeout(toast.timer);
      toast.timer = null;
      toast.remaining = Math.max(1000, toast.remaining - (performance.now() - toast.started));
    };
    element.addEventListener("pointerenter", pause);
    element.addEventListener("focusin", pause);
    element.addEventListener("pointerleave", () => !element.contains(document.activeElement) && run());
    element.addEventListener("focusout", (e) => !element.contains(e.relatedTarget) && run());
    element.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.#endToast(toast);
        this.#focusContent();
      }
    });
    this.#toastNow = toast;
    this.window.append(element);
    // Centered on a whole pixel: a whole width with the window's parity (design-guide.md §4.4).
    const room = this.window.clientWidth;
    let width = Math.ceil(element.getBoundingClientRect().width);
    if ((room - width) % 2) width += 1;
    element.style.width = `${width}px`;
    this.announce(message);
    run();
  }

  // The toast's end: its time, a newer one, Close, or Escape. Its onExpire runs once.
  #endToast(toast = this.#toastNow) {
    if (!toast || toast !== this.#toastNow) return;
    this.#hideToast();
    toast.onExpire();
  }

  // The toast leaves without its onExpire: its action ran.
  #hideToast() {
    const toast = this.#toastNow;
    if (!toast) return;
    clearTimeout(toast.timer);
    toast.element.remove();
    this.#toastNow = null;
  }

  /** A short notice for a command that could not do what was asked (VS Code's notification; the HIG's toast). */
  notify(message, options = {}) {
    this.#toast(message, options);
  }

  // What the window could not do: in full in the console, and as a notice where the user looks, which
  // offers the console while it is out of sight (patterns.md §12).
  #failed(text, notice = text) {
    this.addLog({ kind: "error", text });
    const seen = this.layout.panel && this.panelView === "console";
    this.notify(notice, seen ? {} : { action: "Show Console", onAction: () => this.showPanelView("console") });
  }

  // Focus to the window's content: the code, the page, or the empty state's first control, as when the part
  // that had it hides.
  #focusContent() {
    if (this.page.open && this.page.current) this.tabs.querySelector(".page-tab")?.focus();
    else if (this.workspace.current?.reference) this.workspace.current.referenceView.focus();
    else if (this.workspace.current) this.view.focus();
    else (this.empty.querySelector("button") ?? this.commandCenter).focus();
  }

  /** Says `message` to assistive technology, through the one polite live region the window keeps. */
  announce(message) {
    // Emptied, then filled a moment later, so that a repeated message is announced again.
    this.liveRegion.textContent = "";
    setTimeout(() => { this.liveRegion.textContent = message; }, 50);
  }

  // ---- Context menus (patterns.md §20.7): the editor's own, by the secondary click, Shift+F10, or the Menu key.

  // A menu row for each command, disabled when it cannot run; `target` names what it acts on.
  #rows(names, target) {
    return names.map((name) => (name === "|" ? "separator"
      : { label: commandNamed(name).label, command: name, target, enabled: this.commandEnabled(name) }));
  }

  #contextMenu(at, anchor, label, items) {
    if (!items.length) return;
    this.closeMenu(false);
    this.#openMenu(anchor, { label, place: `left: ${Math.round(at.x)}px; top: ${Math.round(at.y)}px`, items },
      { context: true });
    // Inside the window: a menu near the right or bottom edge opens toward the inside.
    const box = this.menu.getBoundingClientRect();
    const room = this.window.getBoundingClientRect();
    if (box.right > room.right) this.menu.style.left = `${Math.max(0, Math.round(at.x - box.width))}px`;
    if (box.bottom > room.bottom) this.menu.style.top = `${Math.max(0, Math.round(at.y - box.height))}px`;
  }

  #codeMenu() {
    return this.#rows(["cut", "copy", "paste", "|", "undo", "redo", "|", "selectAll", "|", "toggleComment", "|",
      "evalForm", "evalLastForm", "|", "goToDefinition", "lookUp", "renameSymbol", "toggleMark", "|", "showAllCommands"]);
  }

  // The gutter's line: Toggle Mark; Fold where it folds, Unfold where it is folded.
  #gutterMenu(line) {
    const state = this.view.state;
    let folded = false;
    foldedRanges(state).between(line.from, line.to, (from) => {
      if (from >= line.from && from <= line.to) folded = true;
    });
    const at = (command) => () => {
      this.view.dispatch({ selection: { anchor: line.from } });
      this.runCommand(command);
    };
    const mark = { label: "Toggle Mark", command: "toggleMark", action: at("toggleMark") };
    if (folded) return [mark, "separator", { label: "Unfold", command: "unfold", action: at("unfold") }];
    if (foldable(state, line.from, line.to)) return [mark, "separator", { label: "Fold", command: "fold", action: at("fold") }];
    return [mark];
  }

  // A folder's row: a new file in it, and the folder collapsed or opened.
  #folderMenu(key) {
    const open = !this.#collapsedFolders().has(key);
    return [{ label: "New File…", command: "newFile", target: key.slice(0, -1), enabled: true }, "separator",
      { label: open ? "Collapse" : "Expand", action: () => this.#toggleFolder(key) }];
  }

  #fileMenu(path) {
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    return [{ label: "Open", action: () => this.openFile(path) },
      { label: "Open to the Side", action: () => this.openToSide(path) }, "separator",
      { label: "New File…", command: "newFile", target: dir, enabled: true }, "separator",
      ...this.#rows(["copyPath", "copyRelativePath", "openContainingFolder", "|", "renameFile", "trashFile"], path)
        .map((r) => (r === "separator" ? r : { ...r, enabled: true }))];
  }

  #tabMenu(doc, group) {
    // A reference is no file of the project: it has no path to copy or row to reveal, and one view to split.
    return [...this.#rows(["copyPath", "copyRelativePath", "revealInSideBar"], doc.path)
      .map((r) => ({ ...r, enabled: !doc.reference })), "separator",
    { label: "Split Right", enabled: !doc.reference, action: () => this.#splitTab(group, doc.id, "row") },
    { label: "Split Down", enabled: !doc.reference, action: () => this.#splitTab(group, doc.id, "column") }, "separator",
    ...this.#rows(["closeOthers", "closeSaved", "closeAll", "reopenClosed"], doc.id), "separator",
    { label: "Close Editor", command: "closeBuffer", action: () => this.closeIn(group, doc.id) }];
  }

  #pageTabMenu() {
    return [{ label: "Reload", action: () => this.reloadPage() }, "separator",
      { label: "Open in Window", action: () => this.openPageWindow() },
      { label: "Open in Browser", action: () => this.openPageInBrowser() }, "separator",
      { label: "Close Page", action: () => this.closePage() }];
  }

  // Copy the selected text, and Select All of `container`: the console's lines, a reference's prose.
  #selectionMenu(container) {
    const selected = selectedText();
    return [{ label: "Copy", enabled: selected !== "", action: () => this.#copyText(selected) },
      { label: "Select All", action: () => getSelection()?.selectAllChildren(container) }];
  }

  #consoleMenu() {
    return [...this.#selectionMenu(this.logView), "separator", ...this.#rows(["clearConsole"])];
  }

  #problemMenu(problem) {
    return [{ label: "Go to Problem", action: () => this.goTo(problem) },
      { label: "Copy Message", action: () => this.#copyText(problem.message) }];
  }

  // The context menu of what was clicked, or of what has focus for Shift+F10 and the Menu key; at the pointer,
  // or under the focused element (in the code, under the cursor).
  #contextFor(target, at) {
    const keyboard = at === null;
    if (target?.closest?.("input, textarea")) return false;  // a field's own menu: the find bar, Vim's prompt
    const below = (el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.bottom };
    };
    if (this.view.dom.contains(target)) {
      if (target.closest(".cm-gutters")) {
        if (keyboard) return false;
        const block = this.view.lineBlockAtHeight(at.y - this.view.documentTop);
        this.#contextMenu(at, this.view.contentDOM, "Line", this.#gutterMenu(this.view.state.doc.lineAt(block.from)));
        return true;
      }
      let where = at;
      if (keyboard) {
        const c = this.view.coordsAtPos(this.view.state.selection.main.head);
        where = c ? { x: c.left, y: c.bottom } : below(this.view.contentDOM);
      }
      this.#contextMenu(where, this.view.contentDOM, "Code", this.#codeMenu());
      return true;
    }
    if (this.referenceHost.contains(target)) {  // a reference's prose
      const view = this.workspace.current.referenceView;
      this.#contextMenu(at ?? below(view.scroller), this.referenceHost, "Reference", this.#selectionMenu(view.article));
      return true;
    }
    const row = target.closest?.(".tree .row");
    if (row) {
      this.#contextMenu(at ?? below(row), row, row.title, row.hasAttribute("data-folder")
        ? this.#folderMenu(row.title) : this.#fileMenu(row.title));
      return true;
    }
    if (this.tree.contains(target)) {
      this.#contextMenu(at ?? below(this.tree), this.tree, "Project", this.workspace.root === null ? []
        : [{ label: "New File…", command: "newFile", target: "", enabled: true }]);
      return true;
    }
    const tab = target.closest?.(".tab");
    if (tab) {
      if (tab.classList.contains("page-tab")) {
        this.#contextMenu(at ?? below(tab), tab, "Page", this.#pageTabMenu());
      } else {
        const doc = this.workspace.document(Number(tab.dataset.id));
        const group = this.groups.find((g) => g.tabs.contains(tab)) ?? this.activeGroup;
        if (doc) this.#contextMenu(at ?? below(tab), tab, baseName(doc.path), this.#tabMenu(doc, group));
      }
      return true;
    }
    const problem = target.closest?.(".problem");
    if (problem && this.problemsView.contains(problem)) {
      const p = this.problems[[...this.problemsView.querySelectorAll(".problem")].indexOf(problem)];
      if (p) this.#contextMenu(at ?? below(problem), problem, "Problem", this.#problemMenu(p));
      return true;
    }
    if (this.logView.contains(target)) {
      this.#contextMenu(at ?? below(this.logView), this.logView, "Console", this.#consoleMenu());
      return true;
    }
    return false;
  }

  // ---- File (patterns.md §19.8): Open Recent, Save As, Save All, Reopen Closed Editor, Close Folder.

  #closed = [];  // the files closed, the last first

  #recentProjects() {
    try {
      const list = JSON.parse(localStorage.getItem(recentProjectsKey) ?? "[]");
      return Array.isArray(list) ? list.filter((r) => typeof r === "string") : [];
    } catch {
      return [];
    }
  }

  #noteRecentProject(root) {
    const list = [root, ...this.#recentProjects().filter((r) => r !== root)].slice(0, 10);
    localStorage.setItem(recentProjectsKey, JSON.stringify(list));
  }

  /** Open Recent…: the folders opened, the last first, in the picker; and Clear Recent Folders. */
  openRecent() {
    this.#openPicker({
      label: "Open Recent", value: "", placeholder: "Search recent folders",
      source: (query) => {
        const rows = [];
        for (const root of this.#recentProjects()) {
          const match = query ? fuzzy(query.trim(), root) : { score: 0, hits: [] };
          if (!match) continue;
          rows.push({ label: projectName(root), detail: root, score: match.score,
            run: async () => {
              if (root === this.workspace.root || !(await this.settleChanges())) return;
              await this.openProject(root);
            } });
        }
        if (query) rows.sort((a, b) => b.score - a.score);
        else if (rows.length) {
          rows.push({ label: "Clear Recent Folders", detail: "", run: () => localStorage.removeItem(recentProjectsKey) });
        }
        return { rows, empty: "No recent folders" };
      },
    });
  }

  // ---- New Project… and Open Example… (patterns.md §27): a bundled template or example (projects.rs) copied to a
  // new folder, which opens at its entry, as GNOME Builder's Create New Project and Arduino's examples do.

  /** New Project…: a template, a name, and a location; the new folder opens. */
  newProject() {
    return this.#createProject("templates");
  }

  /** Open Example…: an example, chosen in the picker, copied to a folder of its own, which opens. */
  async openExample() {
    const examples = await this.#bundled("examples");
    if (!examples) return;
    this.#openPicker({
      label: "Open Example", value: "", placeholder: "Search examples",
      source: (query) => {
        const q = query.trim();
        const rows = [];
        for (const example of examples) {
          const match = q ? fuzzy(q, titleOf(example.name))
            ?? (example.description.toLowerCase().includes(q.toLowerCase()) ? { score: -1000, hits: [] } : null)
            : { score: 0, hits: [] };
          if (!match) continue;
          rows.push({ label: titleOf(example.name), detail: example.description, score: match.score, hits: match.hits,
            run: () => this.#createProject("examples", example) });
        }
        if (q) rows.sort((a, b) => b.score - a.score);
        return { rows, empty: "No examples match" };
      },
    });
  }

  #bundledLists = {};

  // The bundle's "templates" or "examples", each {name, description}; null, said, when they cannot be read.
  async #bundled(kind) {
    try {
      this.#bundledLists[kind] ??= await window.__TAURI__.core.invoke("project_list", { kind });
      return this.#bundledLists[kind];
    } catch (error) {
      this.#failed(`Could not list the ${kind}: ${error.message ?? error}`, `Could not list the ${kind}`);
      return null;
    }
  }

  // Where a new project's folder goes by default: the last one used, else ~/Projects, as GNOME Builder's.
  async #projectsFolder() {
    const kept = localStorage.getItem(projectsFolderKey);
    if (kept) return kept;
    try {
      const path = window.__TAURI__.path;
      return await path.join(await path.homeDir(), "Projects");
    } catch {
      return "";
    }
  }

  // The dialog of New Project (a template) or of an example's copy, then the copy, then the project open.
  async #createProject(kind, example = null) {
    const templates = example ? null : await this.#bundled("templates");
    if (!example && !templates?.length) return;
    let location = await this.#projectsFolder();
    const created = await this.#modal((close) => {
      const { field: nameField, error, fail } = this.#nameField("Folder Name", example?.name ?? "untitled", () => go());
      const where = h("span", { class: "path" });
      const showLocation = () => {
        where.textContent = location || "No location chosen";
        where.title = location;
      };
      showLocation();
      const choose = h("button", { class: "btn", onclick: async () => {
        const picked = await window.__TAURI__?.dialog?.open({ directory: true, multiple: false, title: "Choose a Location",
          defaultPath: location || undefined });
        if (typeof picked === "string") {
          location = withoutSlash(picked);
          showLocation();
          error.textContent = "";
        }
      } }, "Choose…");
      const action = h("button", { class: "btn primary" }, example ? "Copy" : "Create");
      const cancel = h("button", { class: "btn", onclick: () => close(null) }, "Cancel");
      // While the copy runs, it runs to its end: Create, Cancel, Escape, and a press outside wait for it.
      const busy = (on) => {
        action.disabled = on;
        cancel.disabled = on;
      };
      const go = async () => {
        const name = nameField.value.trim();
        if (!name || name.includes("/") || name.startsWith(".")) return fail("Type a name for the project's folder");
        if (!location) return fail("Choose a location for the project's folder");
        const from = example?.name ?? dialog.querySelector('input[name="template"]:checked').value;
        const to = joinPath(location, name);
        busy(true);
        try {
          await window.__TAURI__.core.invoke("project_copy", { kind, name: from, to });
        } catch (problem) {
          busy(false);
          const text = String(problem?.message ?? problem);
          return fail(text.includes("already exists") ? `“${name}” already exists in ${location}` : text);
        }
        localStorage.setItem(projectsFolderKey, location);
        return close(to);
      };
      action.onclick = go;
      // The templates as the HIG's boxed list of choices, one Tab stop, the arrows between them (radio buttons).
      const choices = templates && h("div", { class: "group", role: "radiogroup", "aria-label": "Template" },
        templates.map((t, i) => h("label", { class: "pref option" },
          h("input", { type: "radio", name: "template", value: t.name, checked: i === 0 }),
          h("span", { class: "text" }, h("span", { class: "name" }, titleOf(t.name)), h("span", { class: "dim" }, t.description)))));
      const heading = example ? `Copy “${titleOf(example.name)}”` : "New Project";
      const dialog = h("div", { class: "dialog wide", role: "dialog", "aria-modal": "true", "aria-labelledby": "project-heading" },
        h("div", { class: "body" }, h("h2", { id: "project-heading" }, heading),
          h("div", { class: "preferences project" },
            example ? h("p", {}, [example.description, "The example is copied to a folder of its own, which opens."]
              .filter(Boolean).join(" ")) : null,
            templates ? [h("h3", {}, "Template"), choices] : null,
            h("h3", {}, "Folder"),
            h("div", { class: "group" },
              h("label", { class: "pref" }, h("span", {}, "Name"), nameField),
              h("div", { class: "pref" }, h("span", {}, "Location"), h("span", { class: "where" }, where, choose))),
            error)),
        h("div", { class: "actions" }, cancel, action));
      return { dialog, first: nameField, busy: () => cancel.disabled };
    }, null);
    if (!created) return;
    // The new folder opens once the open project's changes are settled; kept, it waits to be opened.
    if (await this.settleChanges()) await this.#openCreated(created);
    else this.#offerOpen(created);
  }

  async #openCreated(root) {
    if (!(await this.openProject(root))) {  // not opened (Cancel at the piece's stop)
      this.#offerOpen(root);
      return;
    }
    if (this.workspace.entry) await this.openFile(this.workspace.entry);
  }

  // A new folder that did not open: where it is, and Open, which settles the open project's changes first.
  #offerOpen(root) {
    this.notify(`“${projectName(root)}” is in ${parentOf(root)}`, { action: "Open", onAction: async () => {
      if (await this.settleChanges()) await this.#openCreated(root);
    } });
  }

  /** Save As…: the document written to a new path in the project, its tab then that file's. */
  saveAs(id) {
    const doc = this.workspace.document(id);
    if (!doc) return;
    const slash = doc.path.lastIndexOf("/");
    const dot = doc.path.lastIndexOf(".");
    this.#askName({
      heading: "Save As", value: doc.path, select: [slash + 1, dot > slash ? dot : doc.path.length], button: "Save",
      submit: async (to) => {
        if (to === doc.path) return (await this.save(id)) ? null : "Could not save";
        // Made first, so a file there already, listed or not (a hidden one, one made since), is refused, not replaced.
        const exists = await this.#fileRequest("file.create", { path: to });
        if (exists) return exists;
        const written = doc.state.doc;
        let answer;
        try {
          answer = await this.#call("file.write", { path: to, text: written.toString() });
        } catch (error) {
          return error.message ?? String(error);
        }
        this.workspace.savedAs(id, to, written, answer?.mtime);
        this.#keepMarks(to, doc.state);
        await this.workspace.refreshFiles();
        return null;
      },
    });
  }

  /** Saves every file with unsaved changes; false when one could not be written. */
  async saveAll() {
    let saved = true;
    for (const doc of this.workspace.dirtyDocuments) {
      if (doc.reference) continue;
      saved = (await this.save(doc.id)) && saved;
    }
    return saved;
  }

  /** Reopens the file closed last that is still in the project. */
  async reopenClosed() {
    while (this.#closed.length) {
      const path = this.#closed.shift();
      if (this.workspace.files.includes(path)) return this.openFile(path);
    }
    return false;
  }

  // A piece plays and the project is about to change: ask before its sound stops, then stop it with its fade.
  async #stopForProject(what) {
    if (!this.playing || this.workspace.root === null) return true;
    const choice = await this.ask({
      heading: "Stop the Playing Piece?",
      body: `${what} stops “${this.workspace.name}”.`,
      responses: [["Cancel", "cancel"], ["Stop", "stop", "primary"]],
    });
    if (choice !== "stop") return false;
    await this.stop();
    return true;
  }

  /** Close Folder: the project closes, its unsaved changes settled first, its piece stopped, its page closed. */
  async closeFolder() {
    if (this.workspace.root === null || !(await this.settleChanges())) return;
    if (!(await this.#stopForProject("Closing the folder"))) return;
    await this.#commitTrash();
    if (this.page.open) this.closePage();
    await this.#closePageWindow();
    this.workspace.closeProject();
    this.#closed = [];
  }

  // The project's files for Find in Files: each open file as it is in the editor, the others as on disk.
  async #projectTexts() {
    const ws = this.workspace;
    const found = [];
    for (const path of ws.files) {
      const open = ws.documentOf(path);
      if (open) {
        found.push({ path, text: open.state.doc.toString() });
        continue;
      }
      try {
        const { text } = await this.#call("file.read", { path });
        found.push({ path, text });
      } catch {
        // A file that is not text is not searched.
      }
    }
    return found;
  }

  /** Find in Files…: the side bar's Search view, with the selection in its field. */
  findInFiles(doc) {
    if (this.workspace.root === null) return;
    const selected = doc ? doc.state.sliceDoc(doc.state.selection.main.from, doc.state.selection.main.to) : "";
    this.showSideView("search", false);
    this.search.focus(selected.includes("\n") ? "" : selected);
    if (selected && !selected.includes("\n")) this.search.run();
  }

  /**
   * Saves the document with `id`; false when nothing was written. A file
   * changed on disk since it was read asks whether to reload it or
   * overwrite it. Updates the plan after, when asked to.
   */
  async save(id, { overwrite = false } = {}) {
    const doc = this.workspace.document(id);
    if (!doc || doc.reference) return false;
    try {
      await this.workspace.save(id, { overwrite });
    } catch (error) {
      if (error.code === -32003) return this.#saveConflict(id);
      if (error.code === -32004) return this.#saveDeleted(id);
      this.#failed(`Could not save ${doc.path}: ${error.message}`, `Could not save “${baseName(doc.path)}”`);
      return false;
    }
    if (this.run.updateOnSave && this.playing) this.play({ onSave: true });
    return true;
  }

  // The file changed on disk since it was read (patterns.md §13): keep the editor's version or the disk's.
  async #saveConflict(id) {
    const doc = this.workspace.document(id);
    if (!doc) return false;
    const choice = await this.ask({
      heading: `“${baseName(doc.path)}” Changed on Disk`,
      body: "Another program changed the file since it was opened. Overwrite replaces that version with yours; Reload discards your changes.",
      responses: [["Cancel", "cancel"], ["Reload", "reload", "destructive"], ["Overwrite", "overwrite", "primary"]],
    });
    if (choice === "overwrite") return this.save(id, { overwrite: true });
    if (choice === "reload" && (await this.workspace.reread(id, { force: true })) === "missing") {
      this.notify(`“${baseName(doc.path)}” is no longer on disk`);
    }
    return false;
  }

  // The file was deleted on disk since it was read: write it again, or leave it.
  async #saveDeleted(id) {
    const doc = this.workspace.document(id);
    if (!doc) return false;
    const choice = await this.ask({
      heading: `“${baseName(doc.path)}” Was Deleted`,
      body: "Another program deleted the file since it was opened. Save writes the editor's version again.",
      responses: [["Cancel", "cancel"], ["Save", "save", "primary"]],
    });
    return choice === "save" ? this.save(id, { overwrite: true }) : false;
  }

  #diskChecked = 0;
  #watched = undefined;  // the root the watcher was given last, or null; undefined while it is not working

  // The project's watcher (watch.rs): the open project's files, watched while it is open, once a root.
  #watchProject() {
    const root = this.workspace.root;
    if (root === this.#watched) return;
    this.#watched = root;
    window.__TAURI__?.core?.invoke("project_watch", { root }).catch((error) => {
      this.#watched = undefined;  // the window's focus checks the files instead (#checkDisk)
      this.addLog({ kind: "error", text: `Changes made outside the editor show when its window is focused: ${error.message ?? error}` });
    });
  }

  // The watcher's batch: its project's root, and each path a change on disk touched with whether it is there now, or
  // null when the platform missed changes. A late batch of the last project is not this one's. The list is read again
  // only when a path came or went (not for a save's echo); a folder's path (moved, deleted) touches its files.
  async #diskChanged({ root, paths } = {}) {
    if (this.workspace.root === null || root !== this.workspace.root) return;
    const files = this.workspace.files;
    const listed = (path) => files.includes(path) || files.some((f) => f.startsWith(`${path}/`));
    const listing = paths === null || paths.some(({ path, exists }) => exists !== listed(path));
    const under = (doc) => paths.some(({ path }) => doc.path === path || doc.path.startsWith(`${path}/`));
    await Promise.all([listing ? this.workspace.refreshFiles() : null,
      this.#reread(paths === null ? this.workspace.documents : this.workspace.documents.filter(under))]);
  }

  // On the window's focus, while the watcher is not working (it could not start): the file list again, and each
  // open file as it is on disk.
  async #checkDisk() {
    if (this.workspace.root === null || this.#watched !== undefined) return;
    if (performance.now() - this.#diskChecked < 1000) return;
    this.#diskChecked = performance.now();
    await Promise.all([this.workspace.refreshFiles(), this.#reread(this.workspace.documents)]);
  }

  // Open files as they are on disk, read together: a clean file takes the disk's text, as gedit and GNOME Builder
  // do; one with unsaved changes keeps them, and Save asks. A file being saved is left to its save: the change is
  // its own. A file that cannot be read now (not text, no permission, no client) is left as it is.
  async #reread(documents) {
    const docs = documents.filter((doc) => !doc.saving);
    const results = await Promise.all(docs.map((doc) => this.workspace.reread(doc.id)));
    docs.forEach((doc, n) => {
      const result = results[n];
      if (result === "unread") return;
      if (result === "reloaded") doc.changedOnDisk = false;
      if (result === "changed" && !doc.changedOnDisk) {
        doc.changedOnDisk = true;
        this.notify(`“${baseName(doc.path)}” changed on disk; saving asks which to keep`);
      }
      const missing = result === "missing";
      if (missing === doc.missing) return;
      doc.missing = missing;  // a deleted file shows as unsaved: only its tab has its text
      if (missing) this.notify(`“${baseName(doc.path)}” was deleted on disk`);
      this.renderTabs();
      this.renderTitle();
    });
  }

  /** Closes the document with `id`, asking first when it has unsaved changes (patterns.md §13). */
  async close(id) {
    const doc = this.workspace.document(id);
    if (!doc) return;
    if (this.workspace.isDirty(doc)) {
      const choice = await this.ask({
        heading: "Save Changes?",
        body: `Unsaved changes to “${baseName(doc.path)}” will be lost.`,
      });
      if (choice === "cancel") return false;
      if (choice === "save" && !(await this.save(id))) return false;
    }
    if (!doc.reference) this.#closed = [doc.path, ...this.#closed.filter((p) => p !== doc.path)].slice(0, 20);
    this.workspace.close(id);  // the last tab's focus goes to the empty state (renderEditor)
    return true;
  }

  /**
   * Closes the open files, each asking as Close does, and stops at a
   * Cancel: all of them, all but the one `except` names, or the saved ones.
   */
  async closeAll({ except = null, saved = false } = {}) {
    const ws = this.workspace;
    const closing = ws.documents.filter((doc) => doc.id !== except && !(saved && ws.isDirty(doc)));
    // One question for all their changes, as Quit asks it.
    if (!(await this.settleChanges(closing.filter((doc) => ws.isDirty(doc))))) return false;
    for (const doc of closing) {
      if (!doc.reference) this.#closed = [doc.path, ...this.#closed.filter((p) => p !== doc.path)].slice(0, 20);
      ws.close(doc.id);
    }
    return true;
  }

  /**
   * Before the documents close together (a new project, the window):
   * asks once about every unsaved one; false when the user cancels or a
   * save fails.
   */
  async settleChanges(dirty = this.workspace.dirtyDocuments) {
    if (dirty.length === 0) return true;
    const ids = dirty.map((d) => d.id);
    const choice = await this.ask(dirty.length === 1
      ? { heading: "Save Changes?", body: `Unsaved changes to “${baseName(dirty[0].path)}” will be lost.` }
      : { heading: `Save Changes to ${dirty.length} Files?`, body: "Their unsaved changes will be lost." });
    if (choice === "cancel") return false;
    if (choice === "discard") return true;
    for (const id of ids) {
      if (!(await this.save(id))) return false;
    }
    return true;
  }

  // ---- Running (design-guide.md §5.1; tauri-editor.md §4.5.1).

  get connected() {
    return Boolean(this.sidecar && this.status?.connected);
  }

  /** True while a plan plays: Play reads Update. */
  get playing() {
    return this.connected && this.status.plan > 0;
  }

  /** The open .lisp documents' text, unsaved edits included, by path. */
  #sources() {
    const sources = {};
    for (const doc of this.workspace.documents) {
      if (doc.path.endsWith(".lisp")) sources[doc.path] = doc.state.doc.toString();
    }
    return sources;
  }

  async #request(method, params) {
    try {
      return await this.#call(method, params);
    } catch (error) {
      const what = { "run.play": "play", "run.eval": "evaluate", "run.stop": "stop",
        "server.connect": "reach espresso-server" }[method] ?? method;
      this.#failed(`${method}: ${error.message}`, `Could not ${what}: ${error.message}`);
      return null;
    }
  }

  /**
   * Writes the page drawn from the piece's layout to ui/index.html, which is the project's own page from then on,
   * to edit by hand (dsl-ui.md §8); asks before it replaces one.
   */
  async savePage() {
    if (this.workspace.root === null) return;
    const path = "ui/index.html";
    let drawn;
    try {
      drawn = await this.#call("page.render", {
        sources: this.#sources(), file: this.workspace.entry ?? this.workspace.current?.path,
      });
    } catch (error) {
      this.#failed(`page.render: ${error.message}`, `Could not save the page: ${error.message}`);
      return;
    }
    if ((this.workspace.files ?? []).includes(path)) {
      const choice = await this.ask({
        heading: "Replace ui/index.html?",
        body: "The project's page is replaced by the page drawn from its layout.",
        responses: [["Cancel", "cancel"], ["Replace", "replace", "destructive"]],
      });
      if (choice !== "replace") return;
    }
    try {
      await this.#call("file.write", { path, text: drawn.html });
    } catch (error) {
      this.#failed(`file.write: ${error.message}`, `Could not save the page: ${error.message}`);
      return;
    }
    await this.workspace.refreshFiles();
    await this.openFile(path);
    this.notify("Saved the page as ui/index.html, the project's page from now on");
  }

  /** Plays the project's entry, or updates the playing piece; `onSave`, for Update on Save, leaves the page be. */
  async play({ onSave = false } = {}) {
    if (this.workspace.root === null) return;
    if (!this.connected) {
      this.notify("Not connected to espresso-server");
      return;
    }
    const updating = this.playing;
    this.problems = [];
    this.#problemsChanged();
    const result = await this.#request("run.play", {
      sources: this.#sources(), file: this.workspace.entry ?? this.workspace.current?.path, fade: this.run.fade,
      quantize: this.run.quantize,
    });
    // A failed Play or Update says so where the user looks, not only in a hidden console (patterns.md §12).
    if (result?.errors > 0) {
      // Counted as Problems lists them: the errors with a place. Without one (no file to play), the console says why.
      const located = this.problems.filter((p) => p.severity !== "warning").length;
      const verb = updating ? "Not updated" : "Not played";
      const rest = updating ? "; the playing plan goes on" : "";
      const n = `${located} error${located === 1 ? "" : "s"}`;
      const view = located === 0 ? "console" : "problems";
      const seen = this.layout.panel && this.panelView === view;
      this.notify(located === 0 ? verb + rest : `${verb}: ${n}${rest}`, seen ? {}
        : { action: { console: "Show Console", problems: "Show Problems" }[view], onAction: () => this.showPanelView(view) });
    } else if (result) {
      this.announce(updating ? "Updated" : "Playing");
    }
  }

  async stop() {
    if (!this.playing) return;
    await this.#request("run.stop", { fade: this.run.fade });
  }

  /**
   * Evaluates the form at the cursor: with "form", the top-level form it is
   * in; with "last", the datum that ends before it. The form's lines are
   * marked for a moment.
   */
  async evaluate(which) {
    const doc = this.workspace.current;
    if (!doc) return;
    if (!this.connected) {
      this.notify("Not connected to espresso-server");
      return;
    }
    const text = doc.state.doc.toString();
    const head = doc.state.selection.main.head;
    const range = which === "form" ? formAt(text, head) : formBefore(text, head);
    if (!range) {
      this.notify("No complete form at the cursor");
      return;
    }
    const line = doc.state.doc.lineAt(range.from);
    const column = [...line.text.slice(0, range.from - line.from)].length + 1;
    this.#dispatchTo(doc.id, markEvaluated(range));
    setTimeout(() => this.#dispatchTo(doc.id, markEvaluated(null)), markMs);
    await this.#request("run.eval", {
      text: text.slice(range.from, range.to), file: doc.path, line: line.number, column,
      sources: this.#sources(), fade: this.run.fade, quantize: this.run.quantize,
    });
  }

  /**
   * Starts the editor's server, or keeps it when it runs with the Audio
   * page's settings (main.rs, server_start). When another server has the
   * port, the editor uses that one and leaves it alone, and tries its own
   * again the next time (Retry, an Audio change).
   */
  async #startServer() {
    const invoke = window.__TAURI__?.core?.invoke;
    if (!invoke) return;
    let started;
    try {
      started = await invoke("server_start", { audio: this.#audioSettings() });
    } catch (error) {
      this.#serverEnded({ code: null, line: String(error) });
      return;
    }
    if (started.state === "running") {
      this.ownServer = true;
      this.serverStopped = null;
    } else if (/cannot listen/.test(started.line)) {
      if (this.ownServer !== false) {  // said once, when it starts being so
        this.addLog({ kind: "server", text: `server: another espresso-server has ${this.serverAddress || "the port"}; the editor uses it` });
        this.notify("Another espresso-server has the port; the editor plays on it");
      }
      this.ownServer = false;
    } else {
      this.#serverEnded(started);
      return;
    }
    this.renderServer();
  }

  // The Audio page's settings as main.rs reads them: null for each default.
  #audioSettings() {
    const a = this.preferences.audio ?? {};
    return { output: a.output || null, input: a.input || null, sampleRate: Number(a.sampleRate) || null,
      blockSize: Number(a.blockSize) || null };
  }

  /**
   * Keeps an Audio page change and restarts the editor's server with it, with the server's fade; the piece stops.
   * Another server, which the editor plays on but did not start, keeps its own settings.
   */
  async setAudio(changes) {
    this.preferences.audio = { ...this.preferences.audio, ...changes };
    this.#keepPreferences();
    if (this.ownServer === false || !window.__TAURI__) return;
    await this.#startServer();
    if (this.ownServer) {
      await this.#request("server.connect", {});
      this.notify("The server restarted with the new audio settings");
    }
  }

  // The editor's server ended without being asked: the banner says so until Retry starts it again.
  #serverEnded({ code, line }) {
    this.serverStopped = { code, line };
    const status = code === null || code === undefined ? "" : ` (status ${code})`;
    this.addLog({ kind: "error", text: `server: espresso-server stopped${status}${line ? `: ${line}` : ""}` });
    this.renderServer();
  }

  /** Starts the editor's server again when it stopped, and asks the link to reach it (the banner's Retry). */
  async retry() {
    if (!this.sidecar || this.connecting) return;
    this.connecting = true;
    this.renderBanner();
    await this.#startServer();
    await this.#request("server.connect", {});
    this.connecting = false;
    this.renderBanner();
  }

  #setRun(changes) {
    Object.assign(this.run, changes);
    localStorage.setItem(runKey, JSON.stringify(this.run));
    this.renderMenuBar();
  }

  // ---- The picker (design-guide.md §5.9, patterns.md §9.2): files; ">" commands, ":" a line, "@" a definition.

  // The picker, an open menu closed first; focus goes back where it was when it closes (#restoreFocus).
  #openPicker(options) {
    if (this.menu) this.closeMenu(false);
    if (!this.picker.isOpen) this.focusBefore = document.activeElement;
    this.picker.open(options);
  }

  /** Opens the picker with `value` in its field: "" for files, ">" for commands, ":" for a line. */
  openPicker(value) {
    const label = value.startsWith(">") ? "Show All Commands" : value.startsWith(":") ? "Go to Line" : "Go to File";
    this.#openPicker({
      label, value, source: (query) => this.#pickerRows(query),
      placeholder: "Search files by name (append : to go to line or @ to go to definition)",
    });
  }

  #pickerRows(query) {
    if (query.startsWith(">")) return this.#commandRows(query.slice(1).trim());
    if (query.startsWith(":")) return this.#lineRows(query.slice(1).trim());
    if (query.startsWith("@")) return this.#definitionRows(query.slice(1).trim());
    return this.#fileRows(query.trim());
  }

  // Files, the recently opened first; "name:12" opens a file at its line 12.
  #fileRows(query) {
    const ws = this.workspace;
    if (ws.root === null) return { rows: [], empty: "Open a folder to go to its files" };
    const [, name, line] = /^(.*?)(?::(\d+))?$/.exec(query);
    const where = (path) => {
      const slash = path.lastIndexOf("/");
      return slash < 0 ? ws.name : path.slice(0, slash);
    };
    const open = (path) => async () => {
      if (!(await this.openFile(path))) return;
      if (line) this.#goToLine(Number(line), 1);
    };
    const row = (path, hits, group) => ({
      icon: "file", label: baseName(path), detail: where(path), hits, group, run: open(path),
    });
    if (!name) {
      const recent = this.recent.filter((p) => ws.files.includes(p));
      const rest = ws.files.filter((p) => !recent.includes(p));
      return { rows: [...recent.map((p) => row(p, [], "Recently Opened")), ...rest.map((p) => row(p, [], "Files"))]
        .slice(0, pickerRows) };
    }
    const found = [];
    for (const path of ws.files) {
      const base = baseName(path);
      const onName = fuzzy(name, base);
      const onPath = onName ?? fuzzy(name, path);
      if (!onPath) continue;
      const recency = this.recent.indexOf(path);
      found.push({ path, hits: onName?.hits ?? [], score: onPath.score + (onName ? 10 : 0) + (recency < 0 ? 0 : 1) });
    }
    found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return { rows: found.slice(0, pickerRows).map((f) => row(f.path, f.hits)), empty: "No matching files" };
  }

  // The command table, each with its binding in the key scheme.
  #commandRows(query) {
    const rows = [];
    // Only what can run now, as VS Code's palette shows it.
    for (const { name, label } of commandTable.filter((c) => this.commandEnabled(c.name))) {
      const match = query ? fuzzy(query, label) : { score: 0, hits: [] };
      if (!match) continue;
      rows.push({ label, hits: match.hits, score: match.score, keys: keyCaps(this.label(name)),
        run: () => this.runCommand(name) });
    }
    if (query) rows.sort((a, b) => b.score - a.score);
    return { rows, empty: "No matching commands" };
  }

  // ":12" or ":12:5", a line and a column of the current file.
  #lineRows(query) {
    const doc = this.workspace.current;
    if (!doc) return { rows: [], empty: "Open a file to go to a line" };
    const lines = doc.state.doc.lines;
    const head = doc.state.selection.main.head;
    const at = doc.state.doc.lineAt(head);
    const [, line, column] = /^(\d*)(?::(\d+))?$/.exec(query) ?? [];
    const prompt = `Current line: ${at.number}, column ${head - at.from + 1}. Type a line number between 1 and ${lines}.`;
    if (!line) return { rows: [], empty: prompt };
    const n = Math.min(Math.max(Number(line), 1), lines);
    const c = column ? Number(column) : 1;
    return { rows: [{ label: column ? `Go to line ${n}, column ${c}` : `Go to line ${n}`, run: () => this.#goToLine(n, c) }] };
  }

  // The names the current file defines, from the highlighter's definition names (lisp.js).
  #definitionRows(query) {
    const doc = this.workspace.current;
    if (!doc) return { rows: [], empty: "Open a file to go to a definition" };
    const text = doc.state.doc.toString();
    const rows = [];
    for (const t of tokenize(text)) {
      if (t.category !== "definitionName") continue;
      const name = text.slice(t.from, t.to);
      const match = query ? fuzzy(query, name) : { score: 0, hits: [] };
      if (!match) continue;
      rows.push({ label: name, hits: match.hits, score: match.score, detail: `line ${doc.state.doc.lineAt(t.from).number}`,
        run: () => this.#moveTo(t.from) });
    }
    if (query) rows.sort((a, b) => b.score - a.score);
    return { rows: rows.slice(0, pickerRows), empty: "No definitions" };
  }

  #goToLine(line, column) {
    this.#moveTo(offsetOf(this.view.state, line, column));
  }

  #moveTo(offset) {
    this.#remember();
    this.view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
    this.view.focus();
  }

  // ---- Editing commands (editing.js) and the clipboard.

  #edit(command) {
    const applied = command(this.view);
    this.view.focus();
    return applied;
  }

  // Cut, Copy, and Paste from a menu or the picker; their keys are the webview's own (schemes.js, `shown`).
  async #clipboard(kind) {
    const view = this.view;
    if (this.workspace.current?.reference) {  // a reference's prose: what is selected in it
      const text = selectedText();
      if (kind === "copy" && text) this.#copyText(text);
      return;
    }
    try {
      if (kind === "paste") {
        const text = await navigator.clipboard.readText();
        view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste" });
      } else {
        const { state } = view;
        const text = state.selection.ranges.map((r) => state.sliceDoc(r.from, r.to)).join("\n");
        if (text) {
          await navigator.clipboard.writeText(text);
          if (kind === "cut") view.dispatch(view.state.replaceSelection(""), { userEvent: "delete.cut" });
        }
      }
    } catch (error) {
      this.#failed(`Could not use the clipboard: ${error.message ?? error}`, "Could not use the clipboard");
    }
    view.focus();
  }

  // ---- Back and Forward (patterns.md §22.5): the places a jump left, as VS Code and GNOME's browsers keep them.

  #history = { back: [], forward: [] };
  #travelling = false;

  // The cursor's place in the current file, before a jump: a file opened, a line, a definition, a problem.
  #remember() {
    const doc = this.workspace.current;
    if (this.#travelling || !doc) return;
    const place = { path: doc.path, offset: doc.state.selection.main.head };
    const last = this.#history.back.at(-1);
    if (last?.path === place.path && last.offset === place.offset) return;
    this.#history.back.push(place);
    if (this.#history.back.length > 50) this.#history.back.shift();
    this.#history.forward = [];
  }

  async #travel(direction) {
    const [from, to] = direction < 0 ? ["back", "forward"] : ["forward", "back"];
    const place = this.#history[from].pop();
    const doc = this.workspace.current;
    if (!place) return;
    if (doc) this.#history[to].push({ path: doc.path, offset: doc.state.selection.main.head });
    this.#travelling = true;
    try {
      if (!(await this.openFile(place.path))) return;
      const offset = Math.min(place.offset, this.view.state.doc.length);
      this.view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
      this.view.focus();
    } finally {
      this.#travelling = false;
    }
  }

  // ---- Go to Definition: the name at the cursor, defined in this file, another open file, the project's, or
  // the standard library's, whose source opens read-only.

  /** Opens the definition of the name at the cursor; says so in the console when there is none. */
  async goToDefinition() {
    const doc = this.workspace.current;
    if (!doc) return false;
    const text = doc.state.doc.toString();
    const head = doc.state.selection.main.head;
    const at = tokenize(text).find((t) => t.from <= head && head <= t.to && /^[^\s()[\]"';]/.test(text[t.from]));
    if (!at) return false;
    const name = text.slice(at.from, at.to);
    const definedIn = (source) => tokenize(source).find((t) => t.category === "definitionName"
      && source.slice(t.from, t.to) === name)?.from;
    const here = definedIn(text);
    if (here !== undefined) {
      this.#moveTo(here);
      return true;
    }
    const others = this.workspace.documents.filter((d) => d !== doc && d.path.endsWith(".lisp"));
    for (const other of others) {
      const offset = definedIn(other.state.doc.toString());
      if (offset !== undefined) return this.#openAt(other.path, offset);
    }
    const unopened = (this.workspace.files ?? []).filter((p) => p.endsWith(".lisp") && !this.workspace.documentOf(p));
    for (const path of unopened) {
      const read = await this.#request("file.read", { path });
      const offset = read && definedIn(read.text);
      if (offset !== undefined && offset !== null) return this.#openAt(path, offset);
    }
    const library = this.#libraryDefinitions.find((d) => d.name === name);
    const source = library && this.language?.library?.find((f) => f.path.replace(/\.lisp$/, "") === library.path);
    if (source) {
      const offset = definedIn(source.text);
      if (offset !== undefined) return this.#openLibraryAt(source, offset);
    }
    const builtIn = formNames().includes(name) || this.language?.builtins?.includes(name)
      || this.language?.primitives?.some((p) => p.name === name);
    this.notify(library ? `${name} is defined in the standard library (${library.path})`
      : builtIn ? `${name} is built into the language` : `No definition of ${name} in the project`);
    return false;
  }

  // A standard library file (the sidecar's `language`), read-only in a tab of its own, at `offset`: the library is
  // built into the client, so its source is shown, never edited or saved.
  #openLibraryAt(file, offset) {
    this.#remember();
    const doc = this.workspace.openText(file.path, file.text);
    this.workspace.select(doc.id);
    if (this.page.current) this.showDocument(doc.id);
    this.renderEditor();
    this.view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
    this.view.focus();
    return true;
  }

  // ---- Look Up (lookUp.js): the reference's entry for the name at the cursor, or the selected name.

  #lookUpData = null;  // the references' entries and the examples, read once

  async #lookUpEntries() {
    if (this.#lookUpData) return this.#lookUpData;
    const read = async (file, json = false) => {
      try {
        const response = await fetch(new URL(file, import.meta.url));
        if (!response.ok) return json ? {} : "";
        return json ? response.json() : response.text();
      } catch {
        return json ? {} : "";
      }
    };
    this.#lookUpData = {
      language: entriesOf(await read("docs/language.md"), "language", slug),
      library: entriesOf(await read("docs/library.md"), "library", slug),
      examples: await read("examples.json", true),
    };
    return this.#lookUpData;
  }

  /** Opens Look Up's box at the name at the cursor or the selection; says so when the name has no entry. */
  async lookUp() {
    const doc = this.workspace.current;
    if (!doc) return false;
    const view = this.view;
    const { state } = view;
    const selection = state.selection.main;
    let { from, to } = selection;
    if (selection.empty) {
      const text = state.doc.toString();
      const at = tokenize(text).find((t) => t.from <= from && from <= t.to && /^[^\s()[\]"';]/.test(text[t.from]));
      if (!at || ["comment", "string", "number", "unitLiteral"].includes(at.category)) return false;
      ({ from, to } = at);
    }
    const name = state.sliceDoc(from, to).trim();
    if (!name) return false;
    const { language, library, examples } = await this.#lookUpEntries();
    const primitive = this.language?.primitives?.find((p) => p.name === name);
    const inLibrary = this.#libraryDefinitions.find((d) => d.name === name);
    // The project's definition of the name: in this file, or in another of the project's .lisp files, open or not.
    let inProject = null;
    let projectText = state.doc.toString();
    if (definitions(projectText).some((d) => d.name === name)) {
      inProject = { ...definitions(projectText).find((d) => d.name === name), path: "" };
    } else if (!doc.reference) {
      for (const file of await this.#projectTexts()) {
        if (!file.path.endsWith(".lisp") || file.path === doc.path) continue;
        const found = definitions(file.text).find((d) => d.name === name);
        if (found) {
          inProject = { ...found, path: file.path };
          projectText = file.text;
          break;
        }
      }
    }
    // The line that defines `name` in `source`.
    const definingLine = (source) => {
      const at = tokenize(source).find((t) => t.category === "definitionName" && source.slice(t.from, t.to) === name);
      return at ? source.slice(source.lastIndexOf("\n", at.from) + 1, source.indexOf("\n", at.from) >>> 0).trim() : null;
    };
    // The language's own names: the reference's tables also name attributes and the like, which a
    // project's definitions of the same name are not.
    const ownName = formNames().includes(name) || this.language?.builtins?.includes(name) || primitive
      || name in examples;
    let entry = null;
    if (inProject) {  // the project's own definition shadows the language's name
      entry = { name, kind: `${inProject.kind}${inProject.path ? `, ${inProject.path}` : ""}`,
        signature: definingLine(projectText) };
    } else if (language.has(name) && ownName) {
      const kind = formNames().includes(name) ? "form" : primitive ? "primitive" : "builtin";
      entry = { ...language.get(name), kind };
    } else if (primitive) {
      entry = { name, kind: "primitive", signature: primitiveSignature(primitive), reference: "language",
        section: "pipes-and-primitives" };
    } else if (ownName) {
      // A name the reference introduces in prose, not in a table: `pipe` under Pipes and primitives.
      entry = { name, kind: formNames().includes(name) || name === "pipe" ? "form" : "builtin", reference: "language",
        section: name === "pipe" ? "pipes-and-primitives" : null };
    } else if (library.has(name) && inLibrary) {
      entry = { ...library.get(name), kind: `${inLibrary.kind}, ${inLibrary.path}` };
    } else if (inLibrary) {  // a library definition its reference does not describe: the line that defines it
      const source = this.language?.library?.find((f) => f.path.replace(/\.lisp$/, "") === inLibrary.path)?.text;
      entry = { name, kind: `${inLibrary.kind}, ${inLibrary.path}`, signature: source ? definingLine(source) : null,
        reference: "library", section: slug(inLibrary.path) };
    }
    if (!entry) {
      this.notify(`No reference entry for ${name}`);
      return false;
    }
    entry.example = examples[name]?.example;
    // A name the reference introduces in prose takes its signature and meaning from the examples.
    entry.signature ??= examples[name]?.signature;
    entry.meaning ??= examples[name]?.meaning;
    const close = () => this.view.dispatch({ effects: setLookUp.of(null) });
    const actions = [];
    if (entry.reference) {
      actions.push({ label: `Open in ${references[entry.reference].title}`,
        run: () => { close(); this.showReference(entry.reference, entry.section); } });
    }
    if (entry.example) actions.push({ label: "Copy Example", run: () => { close(); this.#copyText(entry.example, "Example copied"); } });
    if (inLibrary || inProject) actions.push({ label: "Go to Definition", run: () => { close(); this.goToDefinition(); } });
    view.dispatch({ effects: setLookUp.of({ from, to, dom: lookUpBox(entry, actions, highlighted) }) });
    return true;
  }

  async #openAt(path, offset) {
    this.#remember();
    if (!(await this.openFile(path))) return false;
    this.view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
    this.view.focus();
    return true;
  }

  // ---- Rename Symbol (rename.js): a name the project defines, renamed in every file of the project.

  /** Asks for a new name for the name at the cursor, and renames its uses in the project's .lisp files. */
  async renameSymbol() {
    const doc = this.workspace.current;
    if (!doc || doc.reference || !doc.path.endsWith(".lisp")) return false;
    const text = this.view.state.doc.toString();
    const head = this.view.state.selection.main.head;
    const at = tokenize(text).find((t) => t.from <= head && head <= t.to);
    const name = at ? text.slice(at.from, at.to) : "";
    if (at && ["specialForm", "objectForm"].includes(at.category)) {
      this.notify(`${name} is a form of the language; only the project's own names can be renamed`);
      return false;
    }
    if (!at || !["symbol", "call", "definitionName"].includes(at.category)) {
      this.notify("Place the cursor on a name to rename it");
      return false;
    }
    const files = (await this.#projectTexts()).filter((f) => f.path.endsWith(".lisp"));
    const definedIn = (n) => files.find((f) => definitions(f.text).some((d) => d.name === n));
    if (!definedIn(name)) {
      this.notify(`${name} is not defined in the project; only the project's own names can be renamed`);
      return false;
    }
    this.#askName({
      heading: `Rename “${name}”`, value: name, select: [0, name.length], button: "Rename",
      submit: async (to) => {
        if (to === name) return null;
        if (!isName(to)) return `“${to}” is not a name`;
        const taken = definedIn(to);
        if (taken) return `${to} is already defined in ${taken.path}`;
        const language = formNames().includes(to) || this.language?.builtins?.includes(to)
          || this.language?.primitives?.some((p) => p.name === to) || this.#libraryDefinitions.some((d) => d.name === to);
        if (language) return `${to} is a name of the language or its library`;
        const edits = files.map((f) => ({ ...f, changes: usesOf(f.text, name).map((r) => ({ ...r, insert: to })) }));
        const { changes, files: changed } = await this.#applyEdits(edits, "input.rename");
        this.notify(`Renamed ${name} to ${to}: ${counted(changes, "use")} in ${counted(changed, "file")}`);
        return null;
      },
    });
    return true;
  }

  // Applies edits [{path, text, changes}] to the project's files: each file's changes, made against `text`, in one
  // undoable step. A file not open opens without taking the current tab, unsaved after the change, as the editor's
  // other changes are; a file changed since `text` was read is left as it is. Answers the changes and files changed.
  async #applyEdits(edits, userEvent) {
    let changes = 0;
    let files = 0;
    for (const { path, text, changes: list } of edits) {
      if (list.length === 0) continue;
      const target = this.workspace.documentOf(path) ?? await this.workspace.openFile(path, { select: false });
      if (target.state.doc.toString() !== text) continue;
      this.#dispatchTo(target.id, { changes: list, userEvent });
      changes += list.length;
      files += 1;
    }
    return { changes, files };
  }

  // Puts the current file first among the recently opened, remembered for the project.
  #noteRecent() {
    const ws = this.workspace;
    const path = ws.current?.path;
    if (!path || this.recent[0] === path) return;
    this.recent = [path, ...this.recent.filter((p) => p !== path)].slice(0, 20);
    this.#saveRecent();
  }

  #saveRecent() {
    if (this.workspace.root === null) return;
    const all = this.#savedRecent();
    all[this.workspace.root] = this.recent;
    localStorage.setItem(recentKey, JSON.stringify(all));
  }

  #savedRecent() {
    try {
      return JSON.parse(localStorage.getItem(recentKey) ?? "{}");
    } catch {
      return {};
    }
  }

  // ---- Completion (complete.js): the language from the sidecar, and the definitions of the other files.

  async #learnLanguage() {
    const language = await this.#request("language", {});
    if (!language) return;
    this.language = language;
    this.#libraryDefinitions = language.library.flatMap((f) =>
      definitions(f.text).map((d) => ({ ...d, path: f.path.replace(/\.lisp$/, "") })));
  }

  // The definitions of the open .lisp files but the one in `state`, and the library's.
  #otherDefinitions(state) {
    const found = [];
    for (const doc of this.workspace.documents) {
      if (doc.state.doc === state.doc || !doc.path.endsWith(".lisp")) continue;
      let defs = this.#definitionCache.get(doc.state.doc);
      if (!defs) {
        defs = definitions(doc.state.doc.toString()).map((d) => ({ ...d, path: doc.path }));
        this.#definitionCache.set(doc.state.doc, defs);
      }
      found.push(...defs);
    }
    return [...found, ...this.#libraryDefinitions];
  }

  // ---- The piece's page (patterns.md §18, editor-refactor.md §4h.1).

  get pageUrl() {
    return this.page.port ? `http://127.0.0.1:${this.page.port}/` : "";
  }

  // The active plan's page port changed: the first page of a project opens by itself; a page whose tab the user
  // closed stays closed, through Play and Update, until Show Page or the Page button; one that comes back reloads.
  #pageChanged(port) {
    if (port === this.page.port) return;
    this.page.port = port;
    this.renderTop();  // the Page button shows while a page is served
    if (port && this.page.pending) {
      this.#openPage(this.page.pending);
      return;
    }
    if (port && this.page.windowUrl) this.#pageWindowTo(this.pageUrl);  // its window follows the new port
    this.renderTabs();
    this.renderEditor();
  }

  // The page's tab opened by itself: in front, or behind the code, which keeps the front and the keys.
  #openPage(where) {
    this.page.pending = null;
    if (where === "behind") {
      this.page.open = true;
      this.renderTabs();
      this.announce("The piece's page is open in its tab");
      return;
    }
    const typing = this.view.contentDOM.contains(document.activeElement);
    this.showPage();
    // Keys go on somewhere they act: the page's tab, from which Ctrl+Page Up goes back to the code.
    if (typing) this.tabs.querySelector(".page-tab")?.focus();
    this.announce("The piece's page opened");
  }

  /** Opens the page's tab and shows it. */
  showPage() {
    this.page.open = true;
    this.page.current = true;
    this.renderTabs();
    this.renderEditor();
    this.renderStatus();
  }

  /** Shows the document with `id`, leaving the page's tab. */
  showDocument(id) {
    const wasPage = this.page.current;
    this.page.current = false;
    this.workspace.select(id);
    if (wasPage) this.renderAll();
  }

  closePage() {
    this.page.open = false;
    this.page.shown = false;
    this.pageFrame.removeAttribute("src");
    this.renderAll();  // focus on the page goes to the content, on its tab to the current tab (renderEditor, renderTabs)
  }

  reloadPage() {
    if (this.pageUrl) this.pageFrame.src = this.pageUrl;
  }

  /** The page in a window of its own, for a second screen; again, the same window comes forward. */
  async openPageWindow(at) {
    const webview = window.__TAURI__?.webviewWindow;
    if (!webview || !this.pageUrl) return;
    const open = await webview.WebviewWindow.getByLabel("page");
    if (open && this.page.windowUrl === this.pageUrl) {
      await open.setFocus();
      return;
    }
    if (open) await this.#pageWindowTo(this.pageUrl);
    else this.#makePageWindow(at);
  }

  // The page's own window, at `at` when given; while it is open, the page counts as open.
  #makePageWindow(at) {
    const webview = window.__TAURI__?.webviewWindow;
    if (!webview) return;
    const created = new webview.WebviewWindow("page", { url: this.pageUrl, title: `Page — ${this.workspace.name}`,
      width: 900, height: 640, ...(at ?? {}) });
    this.page.windowUrl = this.pageUrl;
    created.once("tauri://error", (e) => {
      this.page.windowUrl = null;
      this.#failed(`Could not open the page's window: ${e.payload}`, "Could not open the page's window");
    });
    created.once("tauri://destroyed", () => {
      this.page.windowUrl = null;
    });
  }

  // The page's window closed, when its project closes or another opens: it shows the stopped piece's page, and on
  // the same port it would reach the next piece's.
  async #closePageWindow() {
    const open = await window.__TAURI__?.webviewWindow?.WebviewWindow.getByLabel("page");
    this.page.windowUrl = null;
    await open?.close().catch(() => {});
  }

  // The page's window on another page (a new port, another project): closed, and made again at the new address.
  async #pageWindowTo(url) {
    const open = await window.__TAURI__?.webviewWindow?.WebviewWindow.getByLabel("page");
    if (!open || this.page.windowUrl === url) return;
    await open.close().catch(() => {});
    this.page.windowUrl = null;
    this.#makePageWindow();
  }

  /** The page in the system's browser. */
  async openPageInBrowser() {
    if (!this.pageUrl) return;
    try {
      await window.__TAURI__?.shell?.open(this.pageUrl);
    } catch (error) {
      this.#failed(`Could not open the browser: ${error.message ?? error}`, "Could not open the browser");
    }
  }

  #pageTab(current) {
    const name = `Page · ${this.workspace.name || "Espresso"}`;
    return h("div", {
      class: `tab page-tab${current ? " current" : ""}`, role: "tab", "aria-selected": String(current),
      tabindex: current ? "0" : "-1", title: this.pageUrl || "No page playing",
      onclick: () => {
        if (this.page.group) this.#focusGroup(this.page.group);
        this.showPage();
      },
      onauxclick: (e) => {
        if (e.button === 1) this.closePage();
      },
      onpointerdown: (e) => this.#dragTab(e, this.page.group ?? this.activeGroup, "page"),
      onkeydown: (e) => this.#tabKey(e, "page"),
    },
    icon("globe"), h("span", { class: "label", "data-label": name }, name),
    h("span", { class: "slot" }, h("button", {
      class: "close", title: this.#titled("Close", "closeBuffer"), "aria-label": `Close ${name}`, tabindex: "-1",
      onclick: (e) => {
        e.stopPropagation();
        this.closePage();
      },
    }, icon("close"))));
  }

  /** The page in a window of its own at `at`, the screen position where its tab was dropped; its tab leaves this window. */
  tearOffPage(at) {
    this.openPageWindow(at);
    this.closePage();
  }

  // The page's tab pulled out of the tab strip opens the page in a window of its own, as a browser's tab does.
  /**
   * A tab dragged (VS Code's): onto a group's tab strip or the middle of its editor, it moves to that group; to an
   * editor's edge, a new group splits there with it. The page's tab dragged off its strip, onto no other group, opens
   * the page in a window of its own.
   */
  #dragTab(down, from, id) {
    if (down.button !== 0 || down.target.closest(".close")) return;
    const tab = down.currentTarget;
    const page = id === "page";
    const strip = from.tabs.getBoundingClientRect();
    let ghost = null;
    let drop = null;
    let tearing = false;
    const hint = h("div", { class: "drop-hint", "aria-hidden": "true" });
    try {
      tab.setPointerCapture(down.pointerId);  // the pointer is followed past the window's edge
    } catch {
      // A pointer the page did not see go down: the window's listeners follow it anyway.
    }
    const targetAt = (x, y) => {
      const under = document.elementFromPoint(x, y);
      const to = this.groups.find((g) => g.el === under?.closest?.(".group"));
      // The page's tab over its own group tears off instead (below).
      if (!to || (page && to === from)) return null;
      const box = to.host.getBoundingClientRect();
      if (to.tabs.contains(under)) return { to, edge: null, box };
      const fx = (x - box.left) / box.width;
      const fy = (y - box.top) / box.height;
      const edge = fx < 0.25 ? "left" : fx > 0.75 ? "right" : fy < 0.25 ? "top" : fy > 0.75 ? "bottom" : null;
      return !edge && to === from ? null : { to, edge, box };
    };
    const move = (e) => {
      if (!ghost && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < dragThreshold) return;
      if (!ghost) {
        ghost = h("div", { class: "tab-ghost", "aria-hidden": "true" }, page ? icon("globe") : null,
          h("span", {}, tab.textContent));
        this.window.append(ghost, hint);
        tab.classList.add("dragging");
      }
      drop = targetAt(e.clientX, e.clientY);
      tearing = page && !drop && Boolean(this.pageUrl) && (e.clientY < strip.top - tearDistance
        || e.clientY > strip.bottom + tearDistance || e.clientX < 0 || e.clientX > window.innerWidth);
      ghost.classList.toggle("tearing", tearing);
      ghost.style.transform = `translate(${e.clientX + 10}px, ${e.clientY + 10}px)`;
      hint.hidden = !drop;
      if (drop) {
        const { box, edge } = drop;
        const half = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5] }[edge]
          ?? [0, 0, 1, 1];
        Object.assign(hint.style, { left: `${box.left + half[0] * box.width}px`, top: `${box.top + half[1] * box.height}px`,
          width: `${half[2] * box.width}px`, height: `${half[3] * box.height}px` });
      }
    };
    const end = (e) => {
      for (const type of ["pointermove", "pointerup", "pointercancel"]) {
        window.removeEventListener(type, type === "pointermove" ? move : end, true);
      }
      hint.remove();
      if (!ghost) return;
      ghost.remove();
      tab.classList.remove("dragging");
      if (e.type !== "pointerup") return;
      if (tearing) {
        this.tearOffPage({ x: e.screenX - 40, y: e.screenY - 14 });
        return;
      }
      if (!drop) return;
      let { to } = drop;
      if (drop.edge) {
        const group = this.#makeGroup();
        this.#place(to, group, drop.edge === "left" || drop.edge === "right" ? "row" : "column",
          drop.edge === "left" || drop.edge === "top");
        to = group;
      }
      this.#moveEditor(id, from, to);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", end, true);
    window.addEventListener("pointercancel", end, true);
  }

  // The bar, and the frame while a page plays or the empty state while none does.
  #renderPage() {
    const url = this.pageUrl;
    this.pageAddress.textContent = url || "No page playing";
    for (const button of this.pageView.querySelectorAll(".bar button")) button.disabled = !url;
    this.pageFrame.hidden = !url;
    this.pageEmpty.hidden = Boolean(url);
    if (url && this.pageFrame.getAttribute("src") !== url) this.pageFrame.src = url;
    if (!url) this.pageFrame.removeAttribute("src");
  }

  // ---- The panel.

  // Below 1000 px the side bar lies over the code, closed until asked for (patterns.md §26; the HIG's adaptive sidebar).
  narrow = matchMedia("(max-width: 1000px)");
  sideOpen = false;

  // The panel's height: the user's (the splitter's), within the window: at least two bars, and room left for the code.
  #fitPanel() {
    const room = this.content.clientHeight;
    const least = 2 * 36;
    const most = Math.max(least, room - 36 - least);
    const height = Math.round(Math.min(Math.max(this.layout.panelHeight ?? 280, least), room ? most : Infinity));
    this.content.style.setProperty("--panelHeight", `${height}px`);
    this.splitter?.setAttribute("aria-valuenow", String(height));
    this.splitter?.setAttribute("aria-valuemax", String(most));
    return height;
  }

  // The splitter (a separator the pointer drags and the arrows move, the APG's window splitter).
  #makeSplitter() {
    const splitter = h("div", { class: "splitter", role: "separator", "aria-orientation": "horizontal", tabindex: "0",
      "aria-label": "Panel Height", "aria-valuemin": "72", title: "Drag to Resize the Panel" });
    const set = (height) => {
      this.layout.panelHeight = Math.round(height);
      this.layout.panelHeight = this.#fitPanel();
      localStorage.setItem(layoutKey, JSON.stringify(this.layout));
    };
    splitter.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      const startY = e.clientY;
      const startHeight = this.panel.getBoundingClientRect().height;
      const move = (m) => set(startHeight - (m.clientY - startY));
      const up = () => {
        splitter.removeEventListener("pointermove", move);
        splitter.removeEventListener("pointerup", up);
      };
      splitter.addEventListener("pointermove", move);
      splitter.addEventListener("pointerup", up);
    });
    splitter.addEventListener("keydown", (e) => {
      const by = { ArrowUp: 24, ArrowDown: -24 }[e.key];
      if (by === undefined) return;
      e.preventDefault();
      set(this.panel.getBoundingClientRect().height + by);
    });
    return splitter;
  }

  // The side bar's row that takes focus: the roving one, else the first.
  #treeRow() {
    return this.tree.querySelector('[tabindex="0"]') ?? this.tree.querySelector(".row");
  }

  // What takes focus in the side bar: the tree's row, or the search field.
  #sideFocus() {
    return this.sideView === "search" ? this.search.field : this.#treeRow();
  }

  /** Whether the side bar shows: as a column, or over the code in a narrow window. */
  get sideShown() {
    return this.narrow.matches ? this.sideOpen : this.layout.side;
  }

  /** Shows the side bar, as a column or over the code, when it is hidden. */
  #showSide() {
    if (!this.sideShown) this.toggle("side");
  }

  /** Shows or hides a part of the window: "side", "panel", "top", "tabs", or "status". */
  toggle(region) {
    const part = { side: this.side, panel: this.panel, top: this.top, tabs: this.tabs, status: this.statusBar }[region];
    const overlay = region === "side" && this.narrow.matches;
    this.#focusOutOf(part, () => {
      if (overlay) {
        this.sideOpen = !this.sideOpen;
      } else {
        this.layout[region] = !this.layout[region];
        if (region === "panel" && !this.layout.panel) this.maximized = false;
        localStorage.setItem(layoutKey, JSON.stringify(this.layout));
      }
      this.renderLayout();
    });
    // The side bar shown over the code takes focus; shown from a control that is gone now (the empty state's Show
    // Side Bar), its files do.
    if (region === "side" && this.sideShown && (overlay || focusLost())) this.#sideFocus()?.focus();
    else if (overlay && !this.sideShown) this.#focusContent();
  }

  // Runs `change`; focus that was in `part` and is lost, or in `part` now hidden, goes to the window's content.
  #focusOutOf(part, change) {
    const had = part.contains(document.activeElement);
    change();
    if (had && (focusLost() || part.hidden)) this.#focusContent();
  }

  toggleMaximized() {
    this.maximized = !this.maximized;
    this.renderLayout();
  }

  /**
   * Shows the side bar's "files" or "search" view, opening the side bar; with `focus`, its tree's row or the
   * search field takes focus.
   */
  showSideView(name, focus = true) {
    this.sideView = name;
    this.layout.sideView = name;
    localStorage.setItem(layoutKey, JSON.stringify(this.layout));
    this.#showSide();
    this.renderSideView();
    if (focus) this.#sideFocus()?.focus();
  }

  renderSideView() {
    for (const tab of this.sideTabs) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === this.sideView));
      tab.tabIndex = tab.dataset.view === this.sideView ? 0 : -1;
    }
    this.filesView.hidden = this.sideView !== "files";
    this.search.element.hidden = this.sideView !== "search";
  }

  /** Shows the panel's "console" or "problems" view, opening the panel. */
  showPanelView(name) {
    this.panelView = name;
    if (!this.layout.panel) this.toggle("panel");
    this.renderPanelView();
  }

  /** Shows `problem` in Problems, its row focused (a hover's View Problem). */
  viewProblem(problem) {
    this.showPanelView("problems");
    this.problemsView.querySelectorAll(".msg")[this.problems.indexOf(problem)]?.focus();
  }

  /** Opens a problem's file with the cursor at its place. */
  async goTo(location) {
    this.#remember();
    if (!(await this.openFile(location.path))) return;
    const offset = offsetOf(this.view.state, location.line, location.column);
    this.view.dispatch({ selection: { anchor: offset }, scrollIntoView: true });
    this.view.focus();
  }

  addLog(entry) {
    if (entry.kind === "server" && !this.serverReported) {
      this.serverReported = true;
      this.renderServer();
    }
    this.log.push(entry);
    const trimmed = this.log.length > logLimit;
    if (trimmed) this.log.splice(0, this.log.length - logLimit);
    // A new line is added to the log, not the log drawn again, so assistive technology reads the new line only.
    if (!this.filter.trim() && this.logView.querySelector(".msg")) {
      if (trimmed) this.logView.firstElementChild?.remove();
      this.logView.append(this.#logEntry(entry));
      this.logView.scrollTop = this.logView.scrollHeight;
    } else {
      this.renderLog();
    }
    // A compiler warning comes as a line with a place, "loops.lisp:14:5: warning: …": a problem of its own severity.
    const warning = entry.kind === "info" && entry.location && messageOf(entry).startsWith("warning: ");
    if ((entry.kind === "error" || warning) && entry.location) {
      // The same error again (an evaluation repeated) is one problem, not two.
      const problem = { ...entry.location, message: warning ? messageOf(entry).slice("warning: ".length) : messageOf(entry),
        severity: warning ? "warning" : "error" };
      const known = this.problems.some((p) => p.path === problem.path && p.line === problem.line
        && p.column === problem.column && p.message === problem.message);
      if (!known) {
        this.problems.push(problem);
        this.#problemsChanged();
      }
    }
  }

  clearLog() {
    this.log = [];
    this.renderLog();
  }

  // Shows the problems in Problems, the status bar, and every open document.
  #problemsChanged() {
    ++this.#problemsVersion;
    this.renderProblems();
    this.renderStatus();
    this.#showProblemsInDocuments();
  }

  #showProblemsInDocuments() {
    for (const doc of this.workspace.documents) {
      if (doc.problemsShown === this.#problemsVersion) continue;
      doc.problemsShown = this.#problemsVersion;
      const own = this.problems.filter((p) => p.path === doc.path);
      this.#dispatchTo(doc.id, (state) => showProblems(state, own, (p) => this.viewProblem(p)));
    }
  }

  // Applies a transaction to a document's state: through the view when it
  // shows the document, else to the state the workspace keeps.
  #dispatchTo(id, spec) {
    const doc = this.workspace.document(id);
    if (!doc) return;
    const make = typeof spec === "function" ? spec : () => spec;
    if (id === this.workspace.currentId && this.view.state === doc.state) {
      this.view.dispatch(make(this.view.state));
    } else {
      this.workspace.update(id, doc.state.update(make(doc.state)).state);
    }
  }

  // ---- The window's close (patterns.md §13.2).

  #guardClose() {
    const tauriWindow = window.__TAURI__?.window?.getCurrentWindow();
    if (!tauriWindow) return;
    let settled = false;
    tauriWindow.onCloseRequested(async (event) => {
      if (settled || (this.workspace.dirtyDocuments.length === 0 && !this.#trashing && !this.#playsElsewhere())) return;
      event.preventDefault();
      if (this.scrim) return;  // a dialog is open (Save Changes? already, or another): it is answered first
      await this.#commitTrash();
      if (await this.settleChanges()) {
        settled = true;
        await this.#stopElsewhere();
        await tauriWindow.destroy();
      }
    });
  }

  // Whether a piece this editor sent plays on a server it did not start, which quitting does not stop by itself
  // (the editor's own server stops with it, with its fade).
  #playsElsewhere() {
    return this.ownServer === false && this.playing;
  }

  // Before the window closes: stops such a piece with the run's crossfade, and waits for the fade to end.
  async #stopElsewhere() {
    if (!this.#playsElsewhere()) return;
    await this.stop().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, Math.round(this.run.fade * 1000) + 50));
  }

  // ---- Commands by name (tui.md §8.1), for the key schemes and the menus.

  #commands = {
    openFolder: () => this.openFolder(),
    newProject: () => this.newProject(),
    openExample: () => this.openExample(),
    save: (doc) => doc && this.save(doc.id),
    saveAndQuit: async (doc) => {
      if (doc && !(await this.save(doc.id))) return;
      this.quit();
    },
    quit: () => this.quit(),
    quitWithoutSaving: () => this.quit({ force: true }),
    closeBuffer: (doc) => (this.page.current ? this.closePage() : doc && this.closeIn(this.activeGroup, doc.id)),
    showPage: () => this.showPage(),
    savePage: () => this.savePage(),
    fold: (doc) => doc && foldCode(this.view),
    unfold: (doc) => doc && unfoldCode(this.view),
    foldAll: (doc) => doc && foldAll(this.view),
    unfoldAll: (doc) => doc && unfoldAll(this.view),
    nextBuffer: () => this.cycleBuffer(1),
    previousBuffer: () => this.cycleBuffer(-1),
    play: () => this.play(),
    update: () => this.play(),
    stop: () => this.stop(),
    evalForm: () => this.evaluate("form"),
    evalLastForm: () => this.evaluate("last"),
    toggleFileList: () => this.toggle("side"),
    toggleConsole: () => this.toggle("panel"),
    toggleTopBar: () => this.toggle("top"),
    toggleTabBar: () => this.toggle("tabs"),
    toggleStatusBar: () => this.toggle("status"),
    clearConsole: () => this.clearLog(),
    showProblems: () => this.showPanelView("problems"),
    nextProblem: (doc) => doc && nextDiagnostic(this.view),
    previousProblem: (doc) => doc && previousDiagnostic(this.view),
    showConsole: () => this.showPanelView("console"),
    back: () => this.#travel(-1),
    forward: () => this.#travel(1),
    goToDefinition: (doc) => doc && this.goToDefinition(),
    lookUp: (doc) => doc && this.lookUp(),
    cut: (doc) => doc && this.#clipboard("cut"),
    copy: (doc) => doc && this.#clipboard("copy"),
    paste: (doc) => doc && this.#clipboard("paste"),
    // The editing commands (editing.js), on the code.
    ...Object.fromEntries([
      "undo", "redo", "selectAll", "selectNone", "toggleComment", "toggleBlockComment", "expandSelection",
      "shrinkSelection", "addCursorAbove", "addCursorBelow", "duplicate", "moveLineUp", "moveLineDown", "deleteLine",
      "indentMore", "indentLess", "joinLines", "sortLines", "upperCase", "lowerCase", "titleCase",
    ].map((name) => [name, (doc) => doc && this.#edit(editing[name])])),
    // Format Document indents by Lisp's rules, so it acts on Lisp files only.
    formatDocument: (doc) => doc && doc.path.endsWith(".lisp") && this.#edit(editing.formatDocument),
    addNextOccurrence: (doc) => doc && this.#edit(editing.selectNextOccurrence),
    selectAllOccurrences: (doc) => doc && this.#edit(editing.selectSelectionMatches),
    goToMatchingBracket: (doc) => doc && this.#edit(editing.cursorMatchingBracket),
    toggleMark: (doc) => doc && this.#edit(toggleMark),
    nextMark: (doc) => doc && this.#edit(nextMark),
    previousMark: (doc) => doc && this.#edit(previousMark),
    showMarks: () => this.showMarks(),
    clearMarks: () => this.clearMarks(),
    // View and Help (patterns.md §19.8, §23.5).
    zoomIn: () => this.setCodeSize(this.preferences.codeSize + 1),
    zoomOut: () => this.setCodeSize(this.preferences.codeSize - 1),
    resetZoom: () => this.setCodeSize(codeSizes.normal),
    toggleWordWrap: () => this.setWrap(!this.preferences.wrap),
    toggleFullscreen: () => this.toggleFullscreen(),
    preferences: () => this.showPreferences(),
    showLanguageReference: () => this.showReference("language"),
    showLibraryReference: () => this.showReference("library"),
    toggleUpdateOnSave: () => this.#setRun({ updateOnSave: !this.run.updateOnSave }),
    // Files (patterns.md §20.7, §23.5): each acts on the file a context menu names, else the tree's
    // focused row while the tree has focus, else the current file.
    newFile: (doc, dir) => this.newFile(dir),
    // F2 in the code renames the name at the cursor; elsewhere, and from the menus, the file (VS Code's).
    renameFile: (doc, path) => (!path && this.#keyFromCode("F2") ? this.renameSymbol()
      : this.#withFile(path, (p) => this.renameFile(p))),
    renameSymbol: (doc) => doc && this.renameSymbol(),
    trashFile: (doc, path) => this.#withFile(path, (p) => this.trashFile(p)),
    copyPath: (doc, path) => this.#withFile(path, (p) => this.#copyText(`${this.workspace.root}/${p}`)),
    copyRelativePath: (doc, path) => this.#withFile(path, (p) => this.#copyText(p)),
    openContainingFolder: (doc, path) => this.#withFile(path, (p) => this.#reveal(p)),
    revealInSideBar: (doc, path) => this.#withFile(path, (p) => this.revealInSideBar(p)),
    closeOthers: (doc, id) => this.closeAll({ except: id ?? doc?.id }),
    closeSaved: () => this.closeAll({ saved: true }),
    closeAll: () => this.closeAll(),
    openRecent: () => this.openRecent(),
    saveAs: (doc) => doc && this.saveAs(doc.id),
    saveAll: () => this.saveAll(),
    reopenClosed: () => this.reopenClosed(),
    closeFolder: () => this.closeFolder(),
    findInFiles: (doc) => this.findInFiles(doc),
    showSearch: () => this.showSideView("search"),
    showFiles: () => this.showSideView("files"),
    moveEditorToNextGroup: () => this.moveEditorToGroup(1),
    moveEditorToPreviousGroup: () => this.moveEditorToGroup(-1),
    splitEditor: () => this.splitEditor("row"),
    splitEditorDown: () => this.splitEditor("column"),
    closeGroup: () => this.closeGroup(),
    focusNextPart: () => this.#focusPart(1),
    focusPreviousPart: () => this.#focusPart(-1),
    switchBuffer: () => this.openPicker(""),
    showAllCommands: () => this.openPicker(">"),
    goToLine: (doc) => doc && this.openPicker(":"),
    // On a reference, its own find (reference.js); on the code, CodeMirror's.
    searchForward: (doc) => (doc?.reference ? doc.referenceView.openFind() : doc && openFind(this.view)),
    searchBackward: (doc) => (doc?.reference ? doc.referenceView.findStep(-1)
      : doc && (openFind(this.view), findPrevious(this.view))),
    searchNext: (doc) => (doc?.reference ? doc.referenceView.findStep(1) : doc && findNext(this.view)),
    searchPrevious: (doc) => (doc?.reference ? doc.referenceView.findStep(-1) : doc && findPrevious(this.view)),
    replace: (doc) => doc && openFind(this.view, { replace: true }),
    changeKeyScheme: () => this.#toggleMenu(this.schemeItem, () => this.#schemeMenu()),
    showShortcuts: () => this.showShortcuts(),
    showAbout: () => this.showAbout(),
  };

  // ---- The menu bar (menubar.js, patterns.md §19.8): the command table's menus, kept current.

  menuBar = new MenuBar((name) => this.#runFromMenu(name));
  #menuQueued = false;
  #lastRun = { command: null, at: 0, from: null };  // the last command a key or the menu bar ran

  /** Brings the menu bar up to the window's state, once for all the renders of one turn. */
  renderMenuBar() {
    if (this.#menuQueued) return;
    this.#menuQueued = true;
    queueMicrotask(() => {
      this.#menuQueued = false;
      this.menuBar.show(this.menuModel()).catch((error) =>
        this.addLog({ kind: "error", text: `Could not build the menu bar: ${error.message ?? error}` }));
    });
  }

  /** Whether the command `name` can run now: the menus disable it otherwise. */
  commandEnabled(name) {
    const doc = Boolean(this.workspace.current);
    const project = this.workspace.root !== null;
    const documents = this.workspace.documents.length;
    const lisp = doc && this.workspace.current.path.endsWith(".lisp");
    // The editor groups' commands (split-editor.md): a reference is one element, and stays in its group.
    const splittable = this.page.current || (doc && !this.workspace.current.reference);
    const movable = this.page.current || doc;
    const needs = {
      save: doc, closeBuffer: doc || this.page.current, searchForward: doc, replace: doc, searchNext: doc, searchPrevious: doc,
      goToLine: doc, goToDefinition: doc, lookUp: doc, fold: doc, unfold: doc, foldAll: doc, unfoldAll: doc,
      nextProblem: doc && this.problems.length > 0, previousProblem: doc && this.problems.length > 0,
      switchBuffer: project, play: this.connected && project && !this.playing,
      update: this.connected && project && this.playing, stop: this.playing,
      evalForm: doc && this.connected, evalLastForm: doc && this.connected,
      back: this.#history.back.length > 0, forward: this.#history.forward.length > 0,
      newFile: project, renameFile: doc, trashFile: doc, copyPath: doc, copyRelativePath: doc,
      openContainingFolder: doc, revealInSideBar: doc, closeAll: documents > 0, closeOthers: documents > 1,
      closeSaved: this.workspace.documents.some((d) => !this.workspace.isDirty(d)),
      nextMark: doc && markedLines(this.workspace.current.state).length > 0,
      previousMark: doc && markedLines(this.workspace.current.state).length > 0,
      clearMarks: doc && markedLines(this.workspace.current.state).length > 0,
      showMarks: project,
      saveAs: doc, saveAll: this.workspace.dirtyDocuments.length > 0, closeFolder: project, findInFiles: project,
      reopenClosed: this.#closed.length > 0, openRecent: this.#recentProjects().length > 0,
      splitEditor: splittable, splitEditorDown: splittable, closeGroup: this.groups.length > 1,
      moveEditorToNextGroup: movable, moveEditorToPreviousGroup: movable,
      // Lisp's own: Rename Symbol and Format Document act on a .lisp file.
      renameSymbol: lisp, formatDocument: lisp,
    };
    // A reference (Help) is prose and no file of the project: what acts on a file or on the code does not act on it.
    const kind = actsOn(name);
    if (this.workspace.current?.reference && (kind === "file" || kind === "code")) return false;
    return needs[name] ?? (commandNamed(name)?.editor ? doc : true);
  }

  /** The menu bar for the window's state (menubar.js, menuModel). */
  menuModel(mac = isMac) {
    const checks = { toggleFileList: this.sideShown, toggleConsole: this.layout.panel, toggleTopBar: this.layout.top,
      toggleTabBar: this.layout.tabs, toggleStatusBar: this.layout.status,
      toggleUpdateOnSave: this.run.updateOnSave, toggleWordWrap: this.preferences.wrap,
      toggleFullscreen: this.fullscreen };
    // Linux: GTK takes a menu's key before the webview sees it. Cut, Copy, and Paste keep the webview's; so does a key
    // a text field uses (Ctrl with X, C, V, A, Z, or Y) bound to a command that is no editing (nano's ^X, Quit), so a
    // field cuts with it. Undo, Redo, and Select All keep theirs: from a field, the menu does the field's (#fieldEdit).
    const unaccelerated = new Set(["cut", "copy", "paste"]);
    const fieldKey = (name, binding) => unaccelerated.has(name)
      || (binding && fieldOwnsChord(bindingChord(binding)) && !commandNamed(name)?.editor);
    return menuModel({
      accessKeys: !schemes[this.scheme].altEdits,
      label: (name) => (mac ? { quit: "Quit Espresso", preferences: "Settings…" }[name] : undefined),
      accelerator: (name) => {
        const binding = bindingOf(this.scheme, name);
        return !mac && fieldKey(name, binding) ? null : acceleratorOf(binding);
      },
      enabled: (name) => this.commandEnabled(name),
      checked: (name) => checks[name],
    }, mac);
  }

  // Whether `from` (a key, or the menu bar) ran `command` a moment ago: one key press seen by both.
  #ranJustNow(command, from) {
    const last = this.#lastRun;
    return last.command === command && last.from === from && performance.now() - last.at < 150;
  }

  // A menu item's command. A key the menu bar took (GTK takes them first) runs once: not again when the
  // webview sees it too. An editing command with a field focused does the field's work, or nothing.
  #runFromMenu(name) {
    if (this.scrim) return;  // a dialog is answered first, as GTK's modal dialogs block the window's menus
    if (this.#ranJustNow(name, "key")) return;
    this.#lastRun = { command: name, at: performance.now(), from: "menu" };
    // An editing item with a field focused does the field's work; elsewhere (a tab, a row) it acts on the code,
    // or, Undo just after Move to Trash in the side bar, undoes the move.
    const field = document.activeElement?.matches?.("input, textarea") ? document.activeElement : null;
    if (commandNamed(name)?.editor && field) {
      this.#fieldEdit(field, name);
      return;
    }
    if (name === "undo" && this.#trashing && this.tree.contains(document.activeElement)) {
      this.#undoTrash();
      return;
    }
    this.runCommand(name);
  }

  // An editing command in a text field, as its own keys do it.
  async #fieldEdit(field, name) {
    if (name === "paste") {
      try {
        const text = await navigator.clipboard.readText();
        field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      } catch (error) {
        this.#failed(`Could not use the clipboard: ${error.message ?? error}`, "Could not use the clipboard");
      }
      return;
    }
    if (["undo", "redo", "selectAll", "cut", "copy"].includes(name)) document.execCommand(name);
  }

  /** The names of the commands the window runs. */
  commandNames() {
    return new Set(Object.keys(this.#commands));
  }

  /** Runs the command `name`; false when there is no such command. */
  runCommand(name, target) {
    const command = this.#commands[name];
    if (!command) return false;
    // A command on a file named by its target (a side bar row, a tab) acts whatever is current.
    if (target === undefined && this.workspace.current?.reference && !this.commandEnabled(name)) return false;
    // A command on the code, with the page in front, shows the code first, so it acts where it is seen.
    const onText = ["code", "text"].includes(actsOn(name));
    if (this.page.current && this.workspace.current && !this.workspace.current.reference && onText) {
      this.showDocument(this.workspace.currentId);
    }
    command(this.workspace.current, target);
    return true;
  }

  /** How the key scheme writes `command`'s binding: "⌘S", "C-x C-s", ":w", "^O"; "" when it has none. */
  label(command) {
    return bindingLabel(this.scheme, command);
  }

  /** A control's tooltip: its name, then its key when the scheme binds one. */
  #titled(name, command) {
    const keys = this.label(command);
    return keys ? `${name} (${keys})` : name;
  }

  setScheme(name) {
    if (!schemes[name]) return;
    this.scheme = name;
    localStorage.setItem(schemeKey, name);
    this.#chords = chordTable(name);
    for (const doc of this.workspace.documents) this.#dispatchTo(doc.id, () => useScheme(name));
    this.#watchMode();
    this.renderAll();
  }

  // Follows Vim's mode in the view, whose Vim instance is new with each state it shows.
  #watchMode() {
    this.vimMode = "normal";
    if (this.scheme === "vim") {
      watchVimMode(this.view, (mode) => {
        this.vimMode = mode;
        this.renderStatus();
      });
    }
  }

  /** Shows the open document `step` places on, round the tabs. */
  cycleBuffer(step) {
    // The tabs in their order: the files, then the page's when it is open.
    const tabs = [...this.workspace.documents.map((d) => d.id), ...(this.page.open ? ["page"] : [])];
    const i = tabs.indexOf(this.page.current ? "page" : this.workspace.currentId);
    if (tabs.length < 2 || i < 0) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    if (next === "page") this.showPage();
    else this.showDocument(next);
  }

  /** Closes the window, which first settles unsaved changes; with `force`, without asking. */
  async quit({ force = false } = {}) {
    const tauriWindow = window.__TAURI__?.window?.getCurrentWindow();
    if (!tauriWindow) return;
    if (force) {
      await this.#commitTrash();
      await this.#stopElsewhere();
    }
    (force ? tauriWindow.destroy() : tauriWindow.close()).catch((error) =>
      this.#failed(`Could not close the window: ${error.message ?? error}`, "Could not close the window"));
  }

  // The window's chords in the key scheme, whatever has focus; Escape closes a menu. Keys that
  // type (no Ctrl, Alt, or Cmd, and not an F key) act only from the editor's text.
  #onKey(e) {
    if (e.key === "Escape" && this.menu) {
      e.preventDefault();
      e.stopPropagation();
      this.closeMenu(true);
      return;
    }
    if (this.scrim) return;
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey)) {
      if (this.#contextFor(document.activeElement, null)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // Alt+1…9 shows the first nine tabs (the HIG's tabs; ⌘1…9 on macOS, where Option with a digit types a
    // character, such as [ or |, on many layouts). Only a key that gives the digit: a layout's character is typed.
    const tabKey = isMac ? e.metaKey && !e.altKey : e.altKey && !e.metaKey;
    if (tabKey && !e.ctrlKey && !e.shiftKey && /^[1-9]$/.test(e.key)) {
      const tab = [...this.tabs.querySelectorAll(".tab")][Number(e.key) - 1];
      if (tab) {
        e.preventDefault();
        if (tab.classList.contains("page-tab")) this.showPage();
        else this.showDocument(Number(tab.dataset.id));
      }
      return;
    }
    // Ctrl+Enter on a file in the side bar: Open to the Side (VS Code's), before the code's Evaluate Form.
    const treeRow = e.target?.closest?.(".tree .row");
    if (treeRow && e.key === "Enter" && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      this.openToSide(treeRow.title);
      return;
    }
    // Ctrl+1…9 focuses the first nine editor groups, the next one making a group (VS Code's); Emacs keeps its digit
    // arguments.
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && /^[1-9]$/.test(e.key) && this.scheme !== "emacs"
        && !this.#chords.has(eventChord(e))) {
      const n = Number(e.key) - 1;
      if (n < this.groups.length) {
        e.preventDefault();
        this.#focusGroup(this.groups[n]);
        this.#focusInGroup(this.groups[n]);
      } else if (n === this.groups.length && this.commandEnabled("splitEditor")) {
        e.preventDefault();
        this.splitEditor("row");
      }
      return;
    }
    const command = this.#chords.get(eventChord(e));
    if (!command) return;
    // A key that types, or an editing command's key, acts only from the code, so a field keeps its own; so does a
    // field's Ctrl with X, C, V, A, Z, or Y, whatever the scheme binds to it (nano's ^X, Quit).
    const types = !(e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key));
    if (document.activeElement?.matches?.("input, textarea") && fieldOwnsChord(eventChord(e))) return;
    if ((types || commandNamed(command)?.editor) && !this.view.contentDOM.contains(document.activeElement)) return;
    e.preventDefault();
    e.stopPropagation();
    if (this.#ranJustNow(command, "menu")) return;  // the menu bar took the key first
    this.#lastRun = { command, at: performance.now(), from: "key" };
    this.runCommand(command);
  }

  // Focus Next and Previous Part (VS Code's F6; Ctrl+F6 here, as F6 stops): the side bar, the tabs, the code or the
  // page, the panel, the status bar, in turn.
  #focusPart(direction) {
    const parts = [
      this.sideShown && !this.side.hidden
        ? this.#sideFocus() : null,
      this.layout.tabs ? this.tabs.querySelector('.tab[tabindex="0"]') ?? this.tabs.querySelector(".tab") : null,
      this.page.current ? this.pageFrame : this.workspace.current?.reference ? this.workspace.current.referenceView.scroller
        : this.workspace.current ? this.view.contentDOM : this.empty.querySelector("button"),
      this.layout.panel ? this.panelTabs.find((t) => t.tabIndex === 0) : null,
      this.layout.status ? this.statusBar.querySelector("button") : null,
    ].filter(Boolean);
    if (parts.length === 0) return;
    const here = parts.findIndex((p) => p === document.activeElement || p.closest?.(".tree, .tabs, .editor, .panel, .status")
      ?.contains(document.activeElement));
    const next = parts[((here < 0 ? (direction > 0 ? -1 : 0) : here) + direction + parts.length) % parts.length];
    next.focus();
  }

  // ---- The workspace's changes.

  #edited(state, update) {
    const group = this.groups.find((g) => g.view === update.view);
    const doc = group && this.workspace.document(group.currentId);
    if (!doc) return;
    const passOn = !update.changes.empty && !update.transactions.some((tr) => tr.annotation(synced));
    const primary = this.#primaryOf(doc);
    if (primary !== group && !doc.reference) {
      // A mirror's edit: into the document, with its history, and the other mirrors.
      group.mirrors.set(doc.id, state);
      if (!passOn) return;
      const spec = { changes: update.changes, annotations: synced.of(true) };
      if (primary && primary.view.state === doc.state) primary.view.dispatch(spec);
      else this.workspace.update(doc.id, doc.state.update(spec).state);
      this.#mirror(doc, update.changes, group);
      return;
    }
    const marked = doc.state.field(marksField, false) !== state.field(marksField, false);
    this.workspace.update(doc.id, state);
    if (marked) this.#keepMarks(doc.path, state);
    if (passOn) this.#mirror(doc, update.changes, group);
  }

  // ---- Preferences (patterns.md §23.5): applied at once, kept by the webview.

  #keepPreferences() {
    localStorage.setItem(preferencesKey, JSON.stringify(this.preferences));
    this.renderMenuBar();
  }

  /** Zoom: the code's size, from 8 to 32 px, its line in proportion and on a whole pixel. */
  setCodeSize(size) {
    this.preferences.codeSize = Math.min(Math.max(Math.round(size), codeSizes.least), codeSizes.most);
    this.#keepPreferences();
    this.#applyCodeSize();
    this.#applyInterfaceSize();
  }

  #applyCodeSize() {
    const size = this.preferences.codeSize;
    this.window.style.setProperty("--codeSize", `${size}px`);
    this.window.style.setProperty("--codeLine", `${Math.round((size * 22) / 14)}px`);
    this.view.requestMeasure();
  }

  /**
   * Interface Size: the whole window's scale (the webview's zoom), for large text; GNOME's text scaling does not
   * reach a webview's pixels (WCAG 1.4.4).
   */
  /** Preferences' Theme: Carbon, or one of the standard editor themes of editor.css (`themes`). */
  setTheme(name) {
    this.preferences.theme = themes.some(([n]) => n === name) ? name : "carbon";
    this.#keepPreferences();
    this.#applyTheme();
  }

  #applyTheme() {
    const theme = this.preferences.theme ?? "carbon";
    if (theme === "carbon") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }

  setInterfaceSize(scale) {
    this.preferences.interfaceSize = Number(scale);
    this.#keepPreferences();
    this.#applyInterfaceSize();
  }

  #applyInterfaceSize() {
    const scale = this.preferences.interfaceSize ?? 1;
    window.__TAURI__?.webview?.getCurrentWebview?.().setZoom(scale).catch((error) =>
      this.#failed(`Could not scale the window: ${error.message ?? error}`, "Could not scale the window"));
  }

  /** Word Wrap, in every open file. */
  setWrap(on) {
    this.preferences.wrap = on;
    this.#keepPreferences();
    for (const doc of this.workspace.documents) if (!doc.reference) this.#dispatchTo(doc.id, () => useWrap(on));
  }

  async toggleFullscreen() {
    const tauriWindow = window.__TAURI__?.window?.getCurrentWindow();
    if (!tauriWindow) return;
    try {
      this.fullscreen = !(await tauriWindow.isFullscreen());
      await tauriWindow.setFullscreen(this.fullscreen);
    } catch (error) {
      this.#failed(`Could not change full screen: ${error.message ?? error}`, "Could not change full screen");
    }
    this.renderMenuBar();
  }

  /** Help's references (docs/, reference.js): `name`'s prose in a tab of its own, at its `section` when given. */
  async showReference(name, section = null) {
    const { file, title } = references[name];
    try {
      let doc = this.workspace.documents.find((d) => d.reference && d.path === title);
      if (!doc) {
        const response = await fetch(new URL(`docs/${file}`, import.meta.url));
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        const text = await response.text();
        const referenceView = new ReferenceView(text, { title, copy: (example) => this.#copyText(example, "Example copied"),
          follow: (target) => this.#followLink(target) });
        doc = this.workspace.openText(title, text, { referenceView });
      }
      this.workspace.select(doc.id);
      if (this.page.current) this.showDocument(doc.id);
      this.renderEditor();
      if (!section || !doc.referenceView.show(section)) doc.referenceView.focus();
    } catch (error) {
      this.#failed(`Could not open the ${title}: ${error.message ?? error}`, `Could not open the ${title}`);
    }
  }

  // A reference's link: to the other reference, or outside, in the browser.
  #followLink(target) {
    if (target.reference) this.showReference(target.reference, target.section);
    else if (target.url) {
      window.__TAURI__?.shell?.open(target.url).catch((error) =>
        this.#failed(`Could not open ${target.url}: ${error.message ?? error}`, "Could not open the browser"));
    }
  }

  // The HIG's preferences: groups of rows, each applied as it changes; no OK or Apply.
  showPreferences() {
    const row = (title, control) => h("label", { class: "pref" }, h("span", {}, title), control);
    const select = (options, value, onchange) => {
      const el = h("select", { class: "choice", onchange: (e) => onchange(e.target.value) },
        options.map(([v, label]) => h("option", { value: String(v), selected: String(v) === String(value) }, label)));
      return el;
    };
    const toggle = (on, onchange) => h("input", { type: "checkbox", class: "switch", role: "switch", checked: on,
      onchange: (e) => onchange(e.target.checked) });
    const sizeLabel = h("span", { class: "value" }, `${this.preferences.codeSize} px`);
    const step = (by, label) => h("button", { class: "btn flat icon-only", "aria-label": label, title: label,
      onclick: (e) => {
        e.preventDefault();
        this.setCodeSize(this.preferences.codeSize + by);
        sizeLabel.textContent = `${this.preferences.codeSize} px`;
      } }, icon(by < 0 ? "minus" : "plus"));
    const content = h("div", { class: "preferences" },
      h("h3", {}, "Editor"),
      h("div", { class: "group" },
        row("Theme", select(themes, this.preferences.theme ?? "carbon", (v) => this.setTheme(v))),
        row("Key Scheme", select(schemeNames.map((n) => [n, schemes[n].label]), this.scheme, (v) => this.setScheme(v))),
        row("Interface Size", select([[1, "100%"], [1.25, "125%"], [1.5, "150%"], [1.75, "175%"], [2, "200%"]],
          this.preferences.interfaceSize ?? 1, (v) => this.setInterfaceSize(v))),
        row("Word Wrap", toggle(this.preferences.wrap, (on) => this.setWrap(on))),
        // Two buttons and a value: a group named by its title, not a label (which would name one button).
        h("div", { class: "pref", role: "group", "aria-labelledby": "pref-code-size" },
          h("span", { id: "pref-code-size" }, "Code Size"),
          h("span", { class: "stepper" }, step(-1, "Smaller"), sizeLabel, step(1, "Larger")))),
      h("h3", {}, "Play"),
      h("div", { class: "group" },
        row("Crossfade", select(fades, this.run.fade, (v) => this.#setRun({ fade: Number(v) }))),
        row("Quantize", select(grids, this.run.quantize, (v) => this.#setRun({ quantize: v }))),
        row("Update on Save", toggle(this.run.updateOnSave, (on) => this.#setRun({ updateOnSave: on })))),
      ...this.#audioGroup(row, select));
    return this.#notice("Preferences", "preferences-heading", content, "wide");
  }

  // Preferences' Audio group: the editor's server's devices, sample rate, and block size. The devices come from the
  // server (main.rs, audio_devices) once the dialog opens; a saved device the server no longer lists stays a choice.
  #audioGroup(row, select) {
    const a = this.preferences.audio;
    const theirs = this.ownServer === false;
    // The input's default is the output device's inputs, or the system's input with the system's output.
    const devices = (key, list) => {
      const names = [...(list ?? [])];
      if (a[key] && !names.includes(a[key])) names.push(a[key]);
      return [["", key === "input" ? "Default" : "System Default"], ...names.map((n) => [n, n])];
    };
    const output = select(devices("output", this.audioDevices?.outputs), a.output, (v) => this.setAudio({ output: v }));
    const input = select(devices("input", this.audioDevices?.inputs), a.input, (v) => this.setAudio({ input: v }));
    const rate = select([[0, "48 kHz (Default)"], [44100, "44.1 kHz"], [48000, "48 kHz"], [88200, "88.2 kHz"],
      [96000, "96 kHz"]], a.sampleRate, (v) => this.setAudio({ sampleRate: Number(v) }));
    const block = select([[0, "256 Samples (Default)"], [64, "64 Samples"], [128, "128 Samples"], [256, "256 Samples"],
      [512, "512 Samples"], [1024, "1024 Samples"]], a.blockSize, (v) => this.setAudio({ blockSize: Number(v) }));
    const controls = [output, input, rate, block];
    for (const c of controls) c.disabled = theirs;
    if (!theirs && !this.audioDevices) {
      window.__TAURI__?.core?.invoke("audio_devices").then((found) => {
        this.audioDevices = found;
        const fill = (el, key, list) => el.replaceChildren(...devices(key, list).map(([v, label]) =>
          h("option", { value: v, selected: v === a[key] }, label)));
        fill(output, "output", found.outputs);
        fill(input, "input", found.inputs);
      }).catch((error) => this.addLog({ kind: "error", text: String(error) }));
    }
    return [h("h3", {}, "Audio"),
      theirs ? h("p", { class: "dim" }, "The editor plays on another espresso-server, which keeps its own audio settings.")
        : h("p", { class: "dim" }, "A change restarts the server, which stops the piece."),
      h("div", { class: "group" },
        row("Output Device", output), row("Input Device", input), row("Sample Rate", rate), row("Block Size", block))];
  }

  // ---- Marks (patterns.md §21.7), kept per project as each marked line's number and text.

  #keptMarks() {
    try {
      return JSON.parse(localStorage.getItem(marksKey) ?? "{}")[this.workspace?.root] ?? {};
    } catch {
      return {};
    }
  }

  #keepMarks(path, state) {
    let all = {};
    try {
      all = JSON.parse(localStorage.getItem(marksKey) ?? "{}");
    } catch {
      all = {};
    }
    const project = all[this.workspace.root] ?? {};
    const kept = savedMarks(state);
    if (kept.length) project[path] = kept;
    else delete project[path];
    all[this.workspace.root] = project;
    localStorage.setItem(marksKey, JSON.stringify(all));
    this.renderMenuBar();
  }

  // Every mark of the project: the open files' as they are, the others' as kept.
  #allMarks() {
    const found = [];
    const kept = this.#keptMarks();
    for (const doc of this.workspace.documents) {
      for (const n of markedLines(doc.state)) found.push({ path: doc.path, line: n, text: doc.state.doc.line(n).text });
    }
    for (const [path, lines] of Object.entries(kept)) {
      if (this.workspace.documentOf(path)) continue;
      for (const { line, text } of lines) found.push({ path, line, text });
    }
    return found.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  }

  /** Show Marks: the project's marks in the picker, each with its file, line, and text. */
  showMarks() {
    this.#openPicker({
      label: "Marks", value: "", placeholder: "Search marks by file or text",
      source: (query) => {
        const rows = [];
        for (const m of this.#allMarks()) {
          const name = `${baseName(m.path)}:${m.line}`;
          const match = query ? fuzzy(query.trim(), `${name} ${m.text.trim()}`) : { score: 0, hits: [] };
          if (!match) continue;
          rows.push({ label: name, detail: m.text.trim(), score: match.score,
            run: () => this.goTo({ path: m.path, line: m.line, column: 1 }) });
        }
        if (query) rows.sort((a, b) => b.score - a.score);
        return { rows: rows.slice(0, pickerRows), empty: "No marks: Toggle Mark sets one on the cursor's line" };
      },
    });
  }

  /** Clears the current file's marks, with Undo while the toast shows. */
  async clearMarks() {
    const doc = this.workspace.current;
    if (!doc) return;
    const before = savedMarks(doc.state);
    if (before.length === 0) return;
    this.view.dispatch({ effects: setMarks.of([]) });
    const id = doc.id;
    this.#toast("Marks cleared", { action: "Undo", onAction: () => {
      const again = this.workspace.document(id);
      if (!again) return;
      this.#dispatchTo(id, (state) => ({ effects: setMarks.of(restoredMarks(state.doc, before)) }));
      this.#keepMarks(again.path, this.workspace.document(id).state);
    } });
  }

  #changed(what) {
    if (what === "state") {
      this.renderStatus();
      return;
    }
    if (what === "dirty") {
      this.renderTabs();
      this.renderTitle();
      this.renderStatus();
      return;
    }
    if (what === "project") {
      this.recent = this.#savedRecent()[this.workspace.root] ?? [];
      this.#watchProject();
      // What pointed into the last project goes with it: its problems, matches, places, closed files, a name asked.
      this.problems = [];
      this.#problemsChanged();
      this.search.clear();
      this.#history = { back: [], forward: [] };
      this.#closed = [];
      this.#closeAsk();
    }
    if (what === "project" || what === "documents") this.#showProblemsInDocuments();
    if (what === "documents" || what === "current") this.#noteRecent();
    if (what === "project" || what === "documents" || what === "current") this.#syncGroups(what);
    this.renderAll();
  }

  // The groups' tabs after the workspace changed (split-editor.md): closed documents leave every group, a group's
  // current tab going to its neighbour; a document opened or chosen shows in the focused group.
  #syncGroups(what) {
    const ws = this.workspace;
    const open = new Set(ws.documents.map((d) => d.id));
    for (const group of this.groups) {
      for (const id of group.docIds.filter((i) => !open.has(i))) this.#removeTab(group, id);
    }
    const held = new Set(this.groups.flatMap((g) => g.docIds));
    const active = this.activeGroup;
    for (const doc of ws.documents) if (!held.has(doc.id)) active.docIds.push(doc.id);
    const chosen = ws.currentId;
    if (chosen !== null && !active.docIds.includes(chosen)) {
      // Chosen while another group shows it: here too (VS Code's), unless a close left it current.
      if (what === "current") active.docIds.push(chosen);
      else ws.currentId = active.currentId;
    }
    active.currentId = ws.currentId;
    this.#closeEmptyGroups();
  }

  // ---- Rendering.

  renderAll() {
    this.renderLayout();
    this.renderTop();
    this.renderBanner();
    this.renderSide();
    this.renderTabs();
    this.renderEditor();
    this.renderLog();
    this.renderProblems();
    this.renderStatus();
    this.renderTitle();
    this.renderPanelView();
    this.renderSideView();
  }

  renderPanelView() {
    for (const tab of this.panelTabs) {
      tab.setAttribute("aria-selected", String(tab.dataset.view === this.panelView));
      tab.tabIndex = tab.dataset.view === this.panelView ? 0 : -1;
    }
    this.logView.hidden = this.panelView !== "console";
    this.problemsView.hidden = this.panelView !== "problems";
    this.filterField.hidden = this.panelView !== "console";
    this.clearButton.hidden = this.panelView !== "console";
  }

  /** Everything that shows the server: Play and Stop, the banner, the status bar. */
  renderServer() {
    this.renderTop();
    this.renderBanner();
    this.renderStatus();
  }

  renderLayout() {
    this.renderMenuBar();
    const narrow = this.narrow.matches;
    this.mainArea.classList.toggle("no-side", !this.layout.side);
    this.mainArea.classList.toggle("side-open", narrow && this.sideOpen);
    this.side.hidden = narrow ? !this.sideOpen : !this.layout.side;
    this.#fitPanel();
    this.content.classList.toggle("no-panel", !this.layout.panel);
    this.content.classList.toggle("max-panel", this.layout.panel && this.maximized);
    this.panel.hidden = !this.layout.panel;
    this.top.hidden = !this.layout.top;
    this.tabs.hidden = !this.layout.tabs;
    this.statusBar.hidden = !this.layout.status;
    this.window.classList.toggle("no-top", !this.layout.top);
    this.window.classList.toggle("no-status", !this.layout.status);
    this.content.classList.toggle("no-tabs", !this.layout.tabs);
    this.sideToggle.setAttribute("aria-pressed", String(this.sideShown));
    this.panelToggle.setAttribute("aria-pressed", String(this.layout.panel));
    this.sideToggle.title = this.#titled("Side Bar", "toggleFileList");
    this.splitToggle.title = this.#titled("Split Editor", "splitEditor");
    this.panelToggle.title = this.#titled("Panel", "toggleConsole");
    this.panelClose.title = this.#titled("Close Panel", "toggleConsole");
    const label = this.maximized ? "Restore Panel" : "Maximize Panel";
    this.maxButton.replaceChildren(icon(this.maximized ? "down" : "max"));
    this.maxButton.title = label;
    this.maxButton.setAttribute("aria-label", label);
    this.renderEditor();  // the empty state names the side bar only while it shows
  }

  // §2: Play reads Update while a plan plays; both run buttons need a server.
  renderTop() {
    this.renderMenuBar();
    const playing = this.playing;
    const enabled = this.connected && this.workspace.root !== null;
    const label = playing && enabled ? "Update" : "Play";  // Update only where Play can update
    this.playLabel.textContent = label;
    // A disabled Play says why (patterns.md §2).
    const entry = this.workspace.entry;  // which file Play plays, named where Play is
    this.playButton.title = enabled ? this.#titled(entry ? `${label} ${baseName(entry)}` : label, "play")
      : this.workspace.root === null ? "Open a Folder to Play"
        : this.sidecar ? "Not Connected to espresso-server" : "espresso-client Is Not Running";
    this.stopButton.title = this.#titled("Stop", "stop");
    this.playButton.disabled = !enabled;
    this.optionsButton.disabled = this.playButton.disabled;  // one control: both halves alike
    this.stopButton.disabled = !playing;
    this.pageButton.hidden = !this.page.port;
    this.pageButton.title = this.#titled("Show Page", "showPage");
    this.commandCenter.replaceChildren(icon("search"), h("span", {}, this.workspace.name || "Espresso"));
    this.commandCenter.title = this.#titled("Go to File", "switchBuffer");
    this.commandCenter.setAttribute("aria-label", `Go to File: ${this.workspace.name || "Espresso"}`);
  }

  // §5.10: a missing or lost server is a state, shown across the window until it answers.
  renderBanner() {
    // The client is not running: nothing reaches the server or the files until it starts again.
    if (this.clientDown) {
      this.banner.hidden = false;
      this.banner.replaceChildren(icon("warning"),
        h("span", {}, `espresso-client stopped: ${this.clientStopped}`),
        h("button", { class: "btn", disabled: this.connecting, onclick: () => this.restartClient() },
          this.connecting ? "Restarting…" : "Restart"));
      return;
    }
    const stopped = this.serverStopped !== null && !this.connected;
    const absent = stopped || (this.serverReported && !this.connected && this.sidecar !== null);
    this.banner.hidden = !absent;
    if (!absent) return;
    const at = this.serverAddress ? ` at ${this.serverAddress}` : "";
    const message = stopped ? `espresso-server stopped${this.serverStopped.line ? `: ${this.serverStopped.line}` : ""}`
      : this.wasConnected ? `No reply from espresso-server${at}` : `Not connected to espresso-server${at}`;
    this.banner.replaceChildren(icon("warning"),
      h("span", {}, message),
      h("button", { class: "btn", disabled: this.connecting, onclick: () => this.retry() },
        this.connecting ? "Connecting…" : "Retry"));
  }

  // §3: the project's files, the current one marked, the entry tagged.
  renderSide() {
    const ws = this.workspace;
    this.sideTitle.textContent = this.opening ? `Opening ${this.opening}…` : ws.name || "No Folder Open";
    this.sideTitle.title = ws.root ?? "";
    if (ws.root === null) {
      this.tree.replaceChildren();
      return;
    }
    if (ws.files.length === 0) {
      this.tree.replaceChildren(h("div", { class: "none" }, "The folder is empty"),
        h("button", { class: "btn flat", style: "margin: 0 var(--gapTight)", onclick: () => this.newFile("") }, "New File…"));
      return;
    }
    const current = ws.current?.path;
    const entries = this.#treeEntries();
    if (!entries.some((e) => e.key === this.#treeFocus)) this.#treeFocus = entries[0].key;
    const rows = entries.map((entry) => {
      const folder = entry.kind === "folder";
      return h("div", {
        class: `row${entry.key === current ? " current" : ""}`,
        role: "treeitem",
        "aria-level": String(entry.level + 1),
        "aria-expanded": folder ? String(entry.open) : null,
        "aria-selected": String(entry.key === current),
        "data-folder": folder ? "" : null,
        style: `--level: ${entry.level}`,
        tabindex: entry.key === this.#treeFocus ? "0" : "-1",
        title: entry.key,
        onclick: (e) => {
          this.#treeFocus = entry.key;
          if (folder) this.#toggleFolder(entry.key);
          else if (e.altKey) this.openToSide(entry.key);  // VS Code's Alt+click: Open to the Side
          else this.openFile(entry.key);
        },
        onkeydown: (e) => this.#treeKey(e, entry),
      },
      icon(folder ? (entry.open ? "down" : "right") : "file"),
      h("span", { class: "name" }, entry.name),
      entry.key === ws.entry ? h("span", { class: "tag" }, "entry") : null);
    });
    this.#keepingFocus(this.tree, ".row", (row) => row.title, () => this.tree.replaceChildren(...rows));
  }

  // The project's collapsed folders, as keys ("lib/").
  #collapsedFolders() {
    const root = this.workspace.root ?? "";
    if (!this.#collapsed.has(root)) this.#collapsed.set(root, new Set());
    return this.#collapsed.get(root);
  }

  // The tree's rows, top to bottom: at each level the folders, then the files, by name; a collapsed folder's rows
  // left out. Each is {kind, key, name, level, open}.
  #treeEntries() {
    const top = { folders: new Map(), files: [] };
    for (const path of this.workspace.files) {
      let node = top;
      for (const part of path.split("/").slice(0, -1)) {
        if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] });
        node = node.folders.get(part);
      }
      node.files.push(path);
    }
    const collapsed = this.#collapsedFolders();
    const entries = [];
    const walk = (node, prefix, level) => {
      for (const name of [...node.folders.keys()].sort()) {
        const key = `${prefix}${name}/`;
        const open = !collapsed.has(key);
        entries.push({ kind: "folder", key, name, level, open });
        if (open) walk(node.folders.get(name), key, level + 1);
      }
      for (const path of [...node.files].sort()) entries.push({ kind: "file", key: path, name: baseName(path), level });
    };
    walk(top, "", 0);
    return entries;
  }

  // Collapses an open folder, or opens a collapsed one (`open` forces either), and keeps its row focused.
  #toggleFolder(key, open = this.#collapsedFolders().has(key)) {
    const collapsed = this.#collapsedFolders();
    if (open) collapsed.delete(key);
    else collapsed.add(key);
    this.#treeFocus = key;
    const hadFocus = this.tree.contains(document.activeElement);
    this.renderSide();
    if (hadFocus) this.#treeRow()?.focus();
  }

  // The tree's keys (the APG's tree view): Up and Down, Home and End move; Right opens a folder or enters it, Left
  // collapses it or goes to the folder above; Enter or Space opens a file or toggles a folder.
  #treeKey(e, entry) {
    if (e.key === "Escape" && this.narrow.matches && this.sideOpen) {
      e.preventDefault();
      this.toggle("side");
      return;
    }
    const folder = entry.kind === "folder";
    if (e.key === "Delete" && !folder) {
      e.preventDefault();
      this.trashFile(entry.key);
      return;
    }
    // Undo, with the tree's focus, takes back a move to the trash while its toast shows.
    if (this.#trashing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      this.#undoTrash();
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (folder) this.#toggleFolder(entry.key);
      else this.openFile(entry.key);
      return;
    }
    const entries = this.#treeEntries();
    const i = entries.findIndex((x) => x.key === entry.key);
    let to;
    if (e.key === "ArrowRight") {
      if (folder && !entry.open) {
        e.preventDefault();
        this.#toggleFolder(entry.key, true);
        return;
      }
      if (folder && entries[i + 1]?.level > entry.level) to = i + 1;
    } else if (e.key === "ArrowLeft") {
      if (folder && entry.open) {
        e.preventDefault();
        this.#toggleFolder(entry.key, false);
        return;
      }
      const parent = entry.key.replace(/[^/]+\/?$/, "");
      if (parent) to = entries.findIndex((x) => x.key === parent);
    } else {
      to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: entries.length - 1 }[e.key];
    }
    if (to === undefined || to < 0 || to >= entries.length) return;
    e.preventDefault();
    this.#treeFocus = entries[to].key;
    const rows = this.tree.querySelectorAll(".row");
    rows[i].tabIndex = -1;
    rows[to].tabIndex = 0;
    rows[to].focus();
  }

  // §4: tabs; an unsaved tab's dot stands in its close button's place.
  renderTabs() {
    this.renderMenuBar();
    this.splitToggle.disabled = !this.commandEnabled("splitEditor");  // a file or the page to split
    const ws = this.workspace;
    // Two open files of one name: each tab names its folder too, dim (VS Code's).
    const counts = new Map();
    for (const d of ws.documents) counts.set(baseName(d.path), (counts.get(baseName(d.path)) ?? 0) + 1);
    for (const group of this.groups) this.#renderStrip(group, counts);
    // Then each strip's current tab in view, and a cue at its end when more tabs than fit are open: the reads after
    // all the writes, so the window lays out once.
    for (const { tabs } of this.groups) {
      tabs.querySelector(".tab.current")?.scrollIntoView({ inline: "nearest", block: "nearest" });
      tabs.classList.toggle("overflows", tabs.scrollWidth > tabs.clientWidth + 1);
    }
  }

  // One group's tab strip: its documents, then the page's tab when the page is in this group.
  #renderStrip(group, counts) {
    const ws = this.workspace;
    const pageHere = this.page.open && (this.page.group ?? this.activeGroup) === group;
    const pageShown = pageHere && this.page.shown;
    group.el.classList.toggle("focused", group === this.activeGroup);
    const tabs = group.docIds.map((id) => ws.document(id)).filter(Boolean).map((doc) => {
      const current = doc.id === group.currentId && !pageShown;
      const dirty = ws.isDirty(doc);
      const name = baseName(doc.path);
      const close = h("button", {
        class: "close", title: this.#titled("Close", "closeBuffer"), "aria-label": `Close ${name}`, tabindex: "-1",
        onclick: (e) => {
          e.stopPropagation();
          this.closeIn(group, doc.id);
        },
      }, icon("close"));
      return h("div", {
        class: `tab${current ? " current" : ""}${dirty ? " unsaved" : ""}`, "data-id": doc.id,
        role: "tab",
        "aria-selected": String(current),
        tabindex: current ? "0" : "-1",
        title: dirty ? `${doc.path} (unsaved)` : doc.path,
        onclick: () => {
          this.#focusGroup(group);
          this.showDocument(doc.id);
        },
        onauxclick: (e) => {
          if (e.button === 1) this.closeIn(group, doc.id);
        },
        onpointerdown: (e) => this.#dragTab(e, group, doc.id),
        onkeydown: (e) => this.#tabKey(e, doc.id),
      },
      h("span", { class: "label", "data-label": name }, name,
        counts.get(name) > 1 && doc.path.includes("/")
          ? h("span", { class: "dim" }, ` ${doc.path.slice(0, doc.path.lastIndexOf("/"))}`) : null),
      h("span", { class: "slot" },
        dirty ? h("span", { role: "img", "aria-label": "Unsaved Changes", title: "Unsaved Changes" }, icon("dot", "dot")) : null,
        close));
    });
    if (pageHere) tabs.push(this.#pageTab(pageShown));
    this.#keepingFocus(group.tabs, ".tab", (tab) => tab.dataset.id ?? "page", () => group.tabs.replaceChildren(...tabs));
  }

  // The tab strip's keys, the page's tab among the files' (the APG's tabs): the arrows show the next tab,
  // Delete closes the focused one.
  #tabKey(e, id) {
    const tabs = [...this.tabs.querySelectorAll(".tab")];
    const i = tabs.findIndex((t) => (id === "page" ? t.classList.contains("page-tab") : Number(t.dataset.id) === id));
    if (e.key === "Delete") {
      e.preventDefault();
      if (id === "page") this.closePage();
      else this.close(id);
      return;
    }
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined || to < 0 || to >= tabs.length) return;
    e.preventDefault();
    const target = tabs[to];
    if (target.classList.contains("page-tab")) this.showPage();
    else this.showDocument(Number(target.dataset.id));
    const page = target.classList.contains("page-tab");
    (page ? this.tabs.querySelector(".page-tab") : this.tabs.querySelector(`.tab[data-id="${target.dataset.id}"]`))?.focus();
  }

  // §5, §11: the current document, or the empty state. A part that had focus and goes (a closed reference, the
  // page left) leaves it in the window's content.
  renderEditor() {
    const parts = this.groups.flatMap((g) => [g.view.dom, g.referenceHost]).concat(this.pageView);
    const had = parts.find((part) => part.contains(document.activeElement));
    for (const group of this.groups) this.#drawEditor(group);
    if (had && (focusLost() || had.hidden)) this.#focusContent();
  }

  // A group's current document, its page, or its empty state.
  #drawEditor(group) {
    const doc = this.workspace.document(group.currentId);
    const page = this.page.open && this.page.shown && this.page.group === group;
    if (this.page.open && (this.page.group ?? this.activeGroup) === group && this.pageView.parentNode !== group.host) {
      group.host.append(this.pageView);
    }
    const reference = doc?.reference ? doc.referenceView : null;
    group.view.dom.hidden = !doc || page || Boolean(reference);
    group.empty.hidden = Boolean(doc) || page;
    if (this.pageView.parentNode === group.host) this.pageView.hidden = !page;
    group.referenceHost.hidden = !reference || page;
    if (reference && !page && group.referenceHost.firstChild !== reference.element) {
      group.referenceHost.replaceChildren(reference.element);
    }
    // A closed reference's view leaves the window; an open one's stays, its place kept, while another tab shows.
    const held = group.referenceHost.firstChild;
    if (held && !group.docIds.some((id) => this.workspace.document(id)?.referenceView?.element === held)) {
      group.referenceHost.replaceChildren();
    }
    if (page) {
      this.#renderPage();
      return;
    }
    if (doc) {
      const state = this.#stateIn(group, doc);
      if (group.view.state !== state) {
        // The same document from a mirror to its own state (#takePrimary): the view keeps its place.
        const same = group.shownId === doc.id;
        const top = group.view.scrollDOM.scrollTop;
        group.view.setState(state);
        if (same) group.view.scrollDOM.scrollTop = top;
        if (group === this.activeGroup) this.#watchMode();
      }
      group.shownId = doc.id;
      return;
    }
    const empty = group.empty;
    const noProject = this.workspace.root === null;
    const shortcuts = (noProject
      ? [["Open Folder…", "openFolder"], ["Show All Commands", "showAllCommands"], ["Toggle Side Bar", "toggleFileList"]]
      : [["Go to File…", "switchBuffer"], ["Show All Commands", "showAllCommands"], ["Toggle Side Bar", "toggleFileList"],
        ["Toggle Panel", "toggleConsole"]])
      .map(([label, command]) => [label, this.label(command)]).filter(([, keys]) => keys);
    empty.replaceChildren(h("div", { class: "center" },
      h("img", { src: new URL("./mark.png", import.meta.url).href, height: "112", alt: "" }),
      h("div", { class: "heading" },
        h("h1", {}, noProject ? "No Folder Open" : "No File Open"),
        h("p", {}, noProject ? "Open a project folder to edit and play its files"
          : this.sideShown ? `Open a file of ${this.workspace.name} from the side bar, or go to one by name`
            : `Show the side bar to open a file of ${this.workspace.name}, or go to one by name`)),
      noProject ? h("div", { class: "starts" },
        h("button", { class: "btn primary", onclick: () => this.openFolder() }, "Open Folder…"),
        h("button", { class: "btn", onclick: () => this.newProject() }, "New Project…"),
        h("button", { class: "btn", onclick: () => this.openExample() }, "Open Example…"))
        : this.workspace.files.length === 0
          ? h("button", { class: "btn primary", onclick: () => this.newFile("") }, "New File…")
          : this.sideShown ? null : h("button", { class: "btn primary", onclick: () => this.toggle("side") }, "Show Side Bar"),
      // The folders opened before, as VS Code's Welcome and GNOME Text Editor's Open list them.
      noProject && this.#recentProjects().length ? h("div", { class: "recent", role: "list", "aria-label": "Recent Folders" },
        h("div", { class: "group" }, "Recent Folders"),
        this.#recentProjects().slice(0, 5).map((root) => h("button", { class: "row", role: "listitem", title: root,
          onclick: () => this.openProject(root) }, h("span", { class: "name" }, projectName(root)),
        h("span", { class: "dim" }, root)))) : null,
      h("div", { class: "watermark" },
        shortcuts.flatMap(([label, keys]) => [h("span", { class: "label" }, label),
          h("span", {}, keyCaps(keys).map((k) => h("kbd", {}, k)))]))));
  }

  // Draws `container` again with `draw`, focus staying on the item (`selector`) with the same key, `key(item, index)`:
  // a redraw for a save, a watcher's batch, or a server's status does not drop the keyboard's place.
  #keepingFocus(container, selector, key, draw) {
    const focused = container.contains(document.activeElement) ? document.activeElement.closest(selector) : null;
    const had = focused ? key(focused, [...container.querySelectorAll(selector)].indexOf(focused)) : null;
    draw();
    if (had === null) return;
    const again = [...container.querySelectorAll(selector)].find((el, i) => key(el, i) === had)
      ?? container.querySelector(`${selector}[tabindex="0"]`) ?? container.querySelector(selector);
    if (again) again.focus();
    else this.#focusContent();
  }

  // §7: the console's entries, an error's place a link to it, through the filter.
  renderLog() {
    const filter = this.filter.trim().toLowerCase();
    const shown = filter ? this.log.filter((e) => e.text.toLowerCase().includes(filter)) : this.log;
    if (shown.length === 0) {
      this.logView.replaceChildren(h("div", { class: "none" }, filter ? "No messages match the filter" : "No messages"));
      return;
    }
    // Scrolled up to read, the console stays there; at its end, it follows new lines.
    const atEnd = this.logView.scrollTop + this.logView.clientHeight >= this.logView.scrollHeight - 4;
    const top = this.logView.scrollTop;
    this.logView.replaceChildren(...shown.map((entry) => this.#logEntry(entry)));
    this.logView.scrollTop = atEnd ? this.logView.scrollHeight : top;
  }

  #logEntry(entry) {
    const place = entry.location && where(entry.location);
    const text = place && entry.text.startsWith(place)
      ? [h("a", { href: "#", title: `Go to ${place}`, onclick: (e) => {
        e.preventDefault();
        this.goTo(entry.location);
      } }, place), entry.text.slice(place.length)]
      : [entry.text];
    return h("div", { class: `msg ${entry.kind}` }, icon(entry.kind === "error" ? "error" : entry.kind === "warning" ? "warning" : "info"), h("span", {}, text));
  }

  // §7: Problems, each row a link to its place; the tab's badge counts them.
  #announcedProblems = 0;

  renderProblems() {
    const count = this.problems.length;
    this.problemsBadge.hidden = count === 0;
    this.problemsBadge.textContent = String(count);
    this.panelTabs[1].setAttribute("aria-label", `Problems (${count})`);
    if (count === 0) {
      this.problemsView.replaceChildren(h("div", { class: "none" }, "No problems"));
      return;
    }
    const problemKey = (row, index) => index;  // a problem by its place in the list
    const rows = this.problems.map((problem) => {
      const severity = problem.severity ?? "error";
      return h("div", {
        class: `msg ${severity} problem`, role: "option", "aria-selected": "false", title: `Go to ${where(problem)}`,
        "aria-label": `${severity === "warning" ? "Warning" : "Error"}: ${problem.message}, ${where(problem)}`,
        onclick: () => this.goTo(problem),
      }, icon(severity), h("span", {}, problem.message), h("span", { class: "where" }, where(problem)));
    });
    this.#keepingFocus(this.problemsView, ".problem", problemKey, () => {
      this.problemsView.replaceChildren(...rows);
      rove([...this.problemsView.querySelectorAll(".problem")]);
    });
    if (count !== this.#announcedProblems) this.announce(`${count} ${count === 1 ? "problem" : "problems"}`);
    this.#announcedProblems = count;
  }

  // §8: the server on the left, problems after it; the editor's position and key scheme on the right.
  renderStatus() {
    this.renderMenuBar();
    const s = this.status;
    const items = [];
    if (this.connected) {
      this.serverItem = h("button", {
        class: "item", "data-item": "server", title: "Server Status", "aria-haspopup": "dialog",
        onclick: () => this.#toggleMenu(this.serverItem, () => this.#serverMenu()),
      }, h("span", { class: "ok" }, icon("dot")), `${serverName(s)} · CPU ${Math.round(busiest(s) * 100)}%`);
      items.push(this.serverItem);
      items.push(h("div", { class: "item hide-narrow", title: "Tempo and Position" },
        `${tempoText(s)} · ${beatText(s)}`));
      items.push(h("div", { class: "item hide-narrow", title: "The Plan Playing: Each Play or Update That Compiles Sends a New One" }, s.plan === 0 ? "No Plan" : `Plan ${s.plan}`));
    } else if (this.clientDown) {
      items.push(h("div", { class: "item" }, h("span", { class: "warn" }, icon("warning")), "espresso-client stopped"));
    } else if (!this.serverReported) {
      items.push(h("div", { class: "item" }, icon("ring"), "Connecting…"));
    } else if (this.wasConnected) {
      items.push(h("div", { class: "item" }, h("span", { class: "warn" }, icon("warning")), "espresso-server · No reply"));
    } else {
      items.push(h("div", { class: "item" }, icon("ring"), "Not connected"));
    }
    if (this.workspace.root !== null) {
      const warnings = this.problems.filter((p) => p.severity === "warning").length;
      const errors = this.problems.length - warnings;
      const counts = `${errors} ${errors === 1 ? "error" : "errors"}, ${warnings} ${warnings === 1 ? "warning" : "warnings"}`;
      items.push(h("button", {
        class: "item", "data-item": "problems", title: this.#titled("Problems", "showProblems"), "aria-label": counts,
        onclick: () => this.showPanelView("problems"),
      }, icon("error"), String(errors), icon("warning"), String(warnings)));
    }
    items.push(h("div", { class: "grow" }));
    const doc = this.workspace.current;
    // A reference says it is read-only, where the editor's state shows (the HIG names read-only a state to show).
    if (doc?.reference) items.push(h("div", { class: "item", "data-item": "readonly", title: "This Reference Cannot Be Edited" }, "Read-Only"));
    if (doc && !doc.reference) {
      const head = doc.state.selection.main.head;
      const line = doc.state.doc.lineAt(head);
      items.push(h("button", { class: "item", "data-item": "position", title: this.#titled("Go to Line", "goToLine"),
        onclick: () => this.runCommand("goToLine") }, `Ln ${line.number}, Col ${head - line.from + 1}`));
    }
    const scheme = schemes[this.scheme].label + (this.scheme === "vim" ? ` · ${this.vimMode.toUpperCase()}` : "");
    this.schemeItem = h("button", {
      class: "item hide-narrow", "data-item": "scheme", title: "Key Scheme", "aria-haspopup": "menu",
      onclick: () => this.#toggleMenu(this.schemeItem, () => this.#schemeMenu()),
    }, scheme);
    items.push(this.schemeItem);
    // The bar is drawn again with each status: focus, and an open menu's button, stay with their item.
    const focused = this.statusBar.contains(document.activeElement) ? document.activeElement.dataset.item : null;
    const anchored = this.menu && this.statusBar.contains(this.menuAnchor) ? this.menuAnchor.dataset.item : null;
    this.statusBar.replaceChildren(...items);
    const named = (key) => this.statusBar.querySelector(`[data-item="${key}"]`);
    if (focused && named(focused)) named(focused).focus();
    if (anchored && named(anchored)) {
      this.menuAnchor = named(anchored);
      this.menuAnchor.setAttribute("aria-expanded", "true");
    }
  }

  renderTitle() {
    const ws = this.workspace;
    const doc = ws.current;
    const title = doc ? `${ws.isDirty(doc) ? "● " : ""}${baseName(doc.path)} — ${ws.name}`
      : ws.name ? `${ws.name} — Espresso` : "Espresso";
    if (document.title === title) return;
    document.title = title;
    window.__TAURI__?.window?.getCurrentWindow().setTitle(title).catch(() => {});
  }

  // ---- Menus (patterns.md §2, §8.3): opened from their button, closed by Escape or a press outside.

  // §5.1: the crossfade and quantize a run uses, and whether a save updates the plan.
  #optionsMenu() {
    const radio = ([value, label], key) => ({
      label, checked: this.run[key] === value, role: "menuitemradio", action: () => this.#setRun({ [key]: value }),
    });
    return {
      label: "Play options", place: "top: 34px; left: 12px",
      items: [
        { head: "Crossfade" }, ...fades.map((f) => radio(f, "fade")),
        "separator",
        { head: "Quantize" }, ...grids.map((g) => radio(g, "quantize")),
        "separator",
        { label: "Update on Save", checked: this.run.updateOnSave, role: "menuitemcheckbox",
          action: () => this.#setRun({ updateOnSave: !this.run.updateOnSave }) },
      ],
    };
  }

  // §5.8: the server's counters, as SuperCollider's server menu shows them (patterns.md §8.3).
  #serverMenu() {
    const s = this.status;
    const row = (label, value) => ({ label, value });
    return {
      label: "Server", place: "left: 4px; bottom: 24px",
      items: [
        { head: s.server, small: [this.serverAddress, `${s.threads} ${s.threads === 1 ? "thread" : "threads"}`].filter(Boolean).join(" · ") },
        "separator",
        row("Load", `${Math.round(busiest(s) * 100)}%`),
        row("Missed Deadlines", String(s.missed)),
        row("Xruns", String(s.xruns)),
        row("Drops", String(s.drops)),
        row("Overflows", String(s.overflows)),
        row("Plan", s.plan === 0 ? "None" : String(s.plan)),
      ],
    };
  }

  // §5.8: the key scheme, on the status bar's right (tui.md §8.2).
  #schemeMenu() {
    return {
      label: "Key scheme", place: "right: 4px; bottom: 24px",
      items: schemeNames.map((name) => ({
        label: schemes[name].label, checked: this.scheme === name, role: "menuitemradio",
        action: () => this.setScheme(name),
      })),
    };
  }

  #toggleMenu(anchor, build) {
    const same = this.menuAnchor === anchor;
    if (this.menu) this.closeMenu(same);
    if (!same) this.#openMenu(anchor, build());
  }

  #openMenu(anchor, { label, place, items }, { context = false } = {}) {
    this.menuFocusBefore = document.activeElement;
    const actionable = items.filter((i) => i !== "separator" && i.head === undefined && i.value === undefined);
    // Access keys, as GTK's menus have them (the HIG's Menus): the letter chooses its item; Alt shows them.
    const keyed = isMac ? actionable.map((i) => i.label) : withAccessKeys(actionable.map((i) => i.label));
    const keyOf = new Map(actionable.map((item, n) => [item, keyed[n]]));
    const labelled = (item) => {
      const text = keyOf.get(item) ?? item.label;
      const at = text.indexOf("&");
      if (at < 0) return [text];
      return [text.slice(0, at), h("span", { class: "key" }, text[at + 1]), text.slice(at + 2)];
    };
    const rows = [];
    let group = null;  // a radio set under its heading (the APG's menu: role=group, named by the heading)
    for (const item of items) {
      if (item === "separator") {
        group = null;
        rows.push(h("div", { class: "sep", role: "separator" }));
        continue;
      }
      if (item.head !== undefined) {
        const id = `menu-head-${this.#menuIds++}`;
        rows.push(h("div", { class: "head", id, role: "presentation" }, item.head, item.small ? h("small", {}, item.small) : null));
        group = h("div", { role: "group", "aria-labelledby": id });
        rows.push(group);
        continue;
      }
      let row;
      if (item.value !== undefined) {
        row = h("div", { class: "row info", role: actionable.length ? "presentation" : "listitem" },
          h("span", {}, item.label), h("span", { class: "v" }, item.value));
      } else {
        const checkable = item.checked !== undefined;
        const action = item.action ?? (() => this.runCommand(item.command, item.target));
        const keys = item.command ? this.label(item.command) : "";
        const access = keyOf.get(item)?.match(/&(.)/)?.[1].toLowerCase();
        row = h("button", {
          class: `row${checkable ? " checkable" : ""}`, role: item.role ?? "menuitem", tabindex: "-1",
          disabled: item.enabled === false, "aria-checked": checkable ? String(item.checked) : null,
          "aria-keyshortcuts": access ? access : null, "data-key": access ?? null,
          onclick: () => {
            this.closeMenu(true);  // focus back where the menu was opened from, so the action acts there
            action();
          },
          // The pointer's row takes focus, so one row is lit, as the picker's is.
          onpointermove: (e) => {
            if (document.activeElement !== e.currentTarget && !e.currentTarget.disabled) e.currentTarget.focus();
          },
        },
        checkable ? h("span", { class: "check" }, item.checked ? icon("check") : null) : null,
        h("span", { class: "grow" }, labelled(item)), h("span", { class: "v" }, keys));
      }
      (group ?? { append: (r) => rows.push(r) }).append(row);
    }
    // Nothing to choose (the server's counters): a popover with a list, not a menu (the HIG's Popovers).
    const role = actionable.length ? "menu" : "dialog";
    const menu = h("div", { class: "menu", role, "aria-label": label, style: place, tabindex: "-1" },
      role === "dialog" ? h("div", { role: "list", "aria-label": label }, rows) : rows);
    this.menu = menu;
    menu.addEventListener("keydown", (e) => {
      const buttons = [...menu.querySelectorAll("button.row:not([disabled])")];
      if (e.key === "Alt") menu.classList.add("keys");
      if (e.key === "Tab") {  // the APG's menu: Tab closes it
        e.preventDefault();
        this.closeMenu(true);
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        const chosen = buttons.find((b) => b.dataset.key === e.key.toLowerCase());
        if (chosen) {
          e.preventDefault();
          chosen.click();
        }
        return;
      }
      const i = buttons.indexOf(document.activeElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
      if (to === undefined || buttons.length === 0) return;
      e.preventDefault();
      buttons[(to + buttons.length) % buttons.length].focus();
    });
    menu.addEventListener("keyup", (e) => {
      if (e.key === "Alt") menu.classList.remove("keys");
    });
    this.menuAnchor = anchor;
    this.menuIsContext = context;  // a context menu's anchor is what it acts on, not a button that expands
    if (!context) anchor.setAttribute("aria-expanded", "true");
    this.menuTarget = context ? anchor : null;
    this.menuTarget?.classList.add("context-target");
    this.window.append(this.menu);
    // Opened by the pointer, the menu itself has focus and no row is lit until one is pointed at or keyed to.
    const byPointer = window.event instanceof MouseEvent && (window.event.detail > 0 || window.event.type === "contextmenu");
    (byPointer ? this.menu : this.menu.querySelector("button.row:not([disabled])") ?? this.menu).focus({ preventScroll: true });
    // A press outside the menu closes it.
    this.menuOutside = (e) => {
      if (!this.menu.contains(e.target) && !anchor.contains(e.target)) this.closeMenu(false);
    };
    document.addEventListener("pointerdown", this.menuOutside, true);
  }

  #menuIds = 0;

  closeMenu(refocus) {
    if (!this.menu) return;
    this.menuTarget?.classList.remove("context-target");
    this.menuTarget = null;
    this.menu.remove();
    this.menu = null;
    document.removeEventListener("pointerdown", this.menuOutside, true);
    const anchor = this.menuAnchor;
    this.menuAnchor = null;
    if (!this.menuIsContext) anchor.setAttribute("aria-expanded", "false");
    // Back to the anchor (a row, a tab, a button, the code), else where focus was when the menu opened.
    if (refocus && anchor.isConnected) focusBack(anchor);
    const before = this.menuFocusBefore;
    this.menuFocusBefore = null;
    if (refocus && (focusLost() || !this.window.contains(document.activeElement)) && before?.isConnected) focusBack(before);
  }

  // ---- Dialogs (design-guide.md §5.11): the alert, Keyboard Shortcuts, and About.

  /**
   * Shows `dialog` over the window until `close(value)` is called, which
   * resolves the promise. Focus stays in the dialog and starts on `first`;
   * Escape and a press outside it close it with `cancel`.
   */
  #modal(build, cancel) {
    return new Promise((resolve) => {
      if (this.menu) this.closeMenu(false);
      if (this.picker.isOpen) this.picker.close(true);
      const before = document.activeElement;
      let scrim = null;
      let closed = false;
      // Each dialog closes once, and only itself: the window shows one at a time (#runFromMenu, #guardClose).
      const close = (value) => {
        if (closed) return;
        closed = true;
        scrim.remove();
        if (this.scrim === scrim) this.scrim = null;
        if (before?.isConnected) focusBack(before);
        resolve(value);
      };
      const { dialog, first, busy = () => false } = build(close);
      const dismiss = () => {
        if (!busy()) close(cancel);  // not while the dialog's work runs (a project's copy)
      };
      scrim = h("div", { class: "scrim" }, dialog);
      this.scrim = scrim;
      scrim.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        }
        if (e.key === "Tab") {
          // Every control the dialog holds, in order (the APG's dialog pattern); a radio group is one stop.
          const focusable = [...dialog.querySelectorAll(
            "button, input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])")]
            .filter((el) => !el.disabled && el.offsetParent !== null)
            .filter((el) => !(el.type === "radio" && !el.checked
              && dialog.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`)));
          const i = focusable.indexOf(document.activeElement);
          e.preventDefault();
          focusable[(i + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length]?.focus();
        }
      });
      scrim.addEventListener("pointerdown", (e) => {
        if (e.target === scrim) dismiss();
      });
      this.window.append(scrim);
      first.focus();
    });
  }

  /**
   * The HIG's alert: a heading, its consequence, and responses, Cancel
   * first; the last response is the default. Answers the chosen response's
   * name, or "cancel". The responses are Cancel, Discard, and Save unless
   * given.
   */
  ask({ heading, body, responses = [["Cancel", "cancel"], ["Discard", "discard", "destructive"], ["Save", "save", "primary"]] }) {
    return this.#modal((close) => {
      const buttons = responses.map(([label, choice, kind = ""]) =>
        h("button", { class: `btn ${kind}`, onclick: () => close(choice) }, label));
      const dialog = h("div", { class: "dialog", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "alert-heading",
        "aria-describedby": "alert-body" },
        h("div", { class: "body" }, h("h2", { id: "alert-heading" }, heading), h("p", { id: "alert-body" }, body)),
        h("div", { class: "actions" }, buttons));
      return { dialog, first: buttons.at(-1) };
    }, "cancel");
  }

  // A dialog of `content` under `heading`, with Close.
  #notice(heading, id, content, className = "") {
    return this.#modal((close) => {
      const done = h("button", { class: "btn primary", onclick: () => close() }, "Close");
      const dialog = h("div", { class: `dialog ${className}`, role: "dialog", "aria-modal": "true", "aria-labelledby": id },
        h("div", { class: "body" }, h("h2", { id }, heading), content),
        h("div", { class: "actions" }, done));
      return { dialog, first: done };
    });
  }

  /** Keyboard Shortcuts: every command the key scheme binds, with its keys (tui.md §8.1). */
  showShortcuts() {
    // By the menu bar's menus, general keys first under General (patterns.md §25.4).
    const groups = menuOrder.map((menu) => [menu, commandTable
      .filter((c) => (c.general ? "General" : c.menu) === menu)
      .map((c) => [c.label, bindingLabels(this.scheme, c.name)])
      .filter(([, keys]) => keys.length)]).filter(([, rows]) => rows.length);
    return this.#notice("Keyboard Shortcuts", "shortcuts-heading", h("div", {},
      h("p", {}, `The ${schemes[this.scheme].label} key scheme`),
      h("div", { class: "shortcuts", tabindex: "0", role: "table", "aria-label": "Shortcuts" },
        groups.map(([menu, rows]) => h("div", { role: "rowgroup", "aria-label": menu },
          h("div", { class: "group", role: "row" }, h("span", { role: "columnheader" }, menu)),
          rows.map(([title, keys]) => h("div", { class: "row", role: "row" },
            h("span", { role: "cell" }, title),
            h("span", { role: "cell", class: "bindings" }, keys.flatMap((label, n) =>
              [n > 0 ? h("span", { class: "or" }, "or") : null, ...keyCaps(label).map((k) => h("kbd", {}, k))])))))))),
      "wide");
  }

  /** About: the editor's versions and its license. */
  showAbout() {
    const hello = this.hello;
    // The HIG's writing: no period ending a single line, and the version first, in the user's terms.
    return this.#notice("Espresso", "about-heading", h("div", {},
      h("p", {}, hello ? `Version ${hello.client}` : "The client is not running"),
      hello ? h("p", { class: "dim" }, `Protocol ${hello.protocol} · IR metadata ${hello.metadata}`) : null,
      h("p", {}, "Licensed under the GNU Affero General Public License, version 3 or later")));
  }
}

/** A console error's message without the place it starts with: "loops.lisp:82:44: x" is "x". */
export function messageOf(entry) {
  const place = `${where(entry.location)}: `;
  return entry.text.startsWith(place) ? entry.text.slice(place.length) : entry.text;
}

/** The server's name without its version: "espresso-server". */
/** A bundled template's or example's folder name as people read it: "midi-instrument" → "MIDI Instrument". */
export function titleOf(slug) {
  const words = { midi: "MIDI", osc: "OSC", fft: "FFT" };
  return slug.split("-").map((w) => words[w] ?? w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

// "1 file", "2 files"; `plural` for a word that takes more than an s.
function counted(n, noun, plural = `${noun}s`) {
  return `${n} ${n === 1 ? noun : plural}`;
}

function serverName(s) {
  return s.server.split(" ")[0] || "server";
}

/** The busiest thread's load, from 0 to 1 (`interpreterLink.h`, busiest). */
function busiest(s) {
  return Math.max(s.load, ...(s.threadLoads ?? []));
}

/** The tempo as the status bar shows it, to one decimal place: "120 BPM". */
export function tempoText(s) {
  if (!s.connected || s.bpm === null) return "— BPM";
  return `${Number(s.bpm.toFixed(1))} BPM`;
}

/** The beat position as "Bar B · Beat N", both from 1, or "—" while no plan plays. */
export function beatText(s) {
  if (!s.connected || s.plan === 0 || s.beat === null) return "—";
  const perBar = s.beatsPerBar > 0 ? s.beatsPerBar : 4;
  const beats = Math.floor(s.beat);
  return `Bar ${Math.floor(beats / perBar) + 1} · Beat ${(beats % perBar) + 1}`;
}

const app = new App(document.getElementById("app"));
window.espressoEditor = app;  // for the tests
app.start().catch((error) => app.addLog({ kind: "error", text: `The editor could not start: ${error.message ?? error}` }));
