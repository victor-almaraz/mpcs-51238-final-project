// Find in Files (patterns.md §23.5): the side bar's Search view, beside
// Files, as VS Code's sits beside its Explorer. A field with Match Case,
// Match Whole Word, and Regular Expression, searched as it is typed; then the
// matches by file, each file's folding its lines, each line with its matches
// marked; Enter or a click opens one where it is. The toggle before the field
// shows the replace field: Replace All puts its text in place of every match,
// in every file, as unsaved changes.

import { h, rove, roving } from "./dom.js";
import { icon } from "./icons.js";

const resultLimit = 1000;
const typingDelay = 300;  // ms after the last key before the search runs (VS Code's search.searchOnTypeDebouncePeriod)

/**
 * The matches of `query` in `text`: [{line, column, from, to, text}], at most `limit`; null when `regex` is set and
 * `query` is not a regular expression.
 */
export function matchesIn(text, query, { caseSensitive = false, regex = false, wholeWord = false } = {}, limit = resultLimit) {
  if (!query) return [];
  let pattern;
  try {
    pattern = patternOf(query, { caseSensitive, regex, wholeWord }, "g");
  } catch {
    return null;  // not a regular expression
  }
  const found = [];
  const lines = text.split("\n");
  for (let n = 0; n < lines.length && found.length < limit; ++n) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(lines[n]); m && found.length < limit; m = pattern.exec(lines[n])) {
      if (m[0] === "") {
        pattern.lastIndex += 1;  // an empty match moves on
        continue;
      }
      found.push({ line: n + 1, column: m.index + 1, from: m.index, to: m.index + m[0].length, text: lines[n] });
    }
  }
  return found;
}

/**
 * The replacements of every match of `query` in `text` by `replacement`, as
 * changes [{from, to, insert}] with offsets in `text`; with `regex`, `$1` and
 * the like in `replacement` name the match's groups. Null when `query` is not
 * a regular expression.
 */
export function replacementsIn(text, query, replacement, options = {}) {
  const found = matchesIn(text, query, options, Infinity);
  if (found === null) return null;
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const one = options.regex ? patternOf(query, options, "") : null;
  return found.map((m) => {
    const from = starts[m.line - 1] + m.from;
    const matched = m.text.slice(m.from, m.to);
    return { from, to: from + matched.length, insert: one ? matched.replace(one, replacement) : replacement };
  });
}

// The search's regular expression: `query` as written (`regex`) or as plain text; with `wholeWord`, only where it
// begins and ends a word. Throws when `query` is not a regular expression.
function patternOf(query, { caseSensitive = false, regex = false, wholeWord = false }, flags) {
  const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(wholeWord ? `\\b(?:${source})\\b` : source, flags + (caseSensitive ? "" : "i"));
}

/**
 * The view: `texts()` answers the project's files as [{path, text}];
 * `goTo({path, line, column})` opens a match; `replaceAll(edits)` applies
 * [{path, text, changes}], the changes of each file read as `text`.
 */
export class SearchView {
  #options = { caseSensitive: false, regex: false, wholeWord: false };
  #runs = 0;
  #typing = null;
  #folded = new Set();  // the paths whose matches are folded away

  constructor({ texts, goTo, replaceAll }) {
    this.texts = texts;
    this.goTo = goTo;
    this.replaceAll = replaceAll;
    this.field = h("input", { class: "field", type: "search", placeholder: "Find in files", "aria-label": "Find in Files",
      spellcheck: "false",
      oninput: () => {
        clearTimeout(this.#typing);
        this.#typing = setTimeout(() => this.run(), typingDelay);
      },
      onkeydown: (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          clearTimeout(this.#typing);
          this.run();
        }
      } });
    const option = (key, label, text) => h("button", { class: "opt", title: label, "aria-label": label,
      "aria-pressed": "false",
      onclick: (e) => {
        this.#options[key] = !this.#options[key];
        e.currentTarget.setAttribute("aria-pressed", String(this.#options[key]));
        this.run();
      } }, text);
    this.count = h("span", { class: "count", role: "status" });
    this.replacement = h("input", { class: "field", type: "text", placeholder: "Replace", "aria-label": "Replace",
      spellcheck: "false",
      onkeydown: (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.replace();
        }
      } });
    this.replaceButton = h("button", { class: "btn", onclick: () => this.replace() }, "Replace All");
    this.replaceRow = h("div", { class: "query replace", hidden: true },
      h("div", { class: "input" }, this.replacement), this.replaceButton);
    this.replaceToggle = h("button", { class: "toggle", title: "Toggle Replace", "aria-label": "Toggle Replace",
      "aria-expanded": "false", "aria-controls": "search-replace",
      onclick: () => this.showReplace(this.replaceRow.hidden) }, icon("right"));
    this.replaceRow.id = "search-replace";
    // The matches as a listbox in groups by file, one Tab stop, the arrows between them (the APG's listbox).
    this.results = h("div", { class: "results", role: "listbox", "aria-label": "Matches" });
    roving(this.results, ".hit", (hit) => hit.click());
    this.element = h("div", { class: "search", hidden: true },
      h("div", { class: "query" }, this.replaceToggle, h("div", { class: "input" }, this.field,
        option("caseSensitive", "Match Case", "Aa"), option("wholeWord", "Match Whole Word", "ab"),
        option("regex", "Regular Expression", ".*"))),
      this.replaceRow, this.count, this.results);
  }

  /** Shows or hides the replace field and Replace All. */
  showReplace(shown) {
    this.replaceRow.hidden = !shown;
    this.replaceToggle.setAttribute("aria-expanded", String(shown));
    this.replaceToggle.replaceChildren(icon(shown ? "down" : "right"));
    if (shown) this.replacement.focus();
  }

  /** Empties the matches, which named another project's files; the field keeps its text. */
  clear() {
    ++this.#runs;  // a search in flight lists nothing
    this.results.replaceChildren();
    this.count.textContent = "";
  }

  /** Focuses the field, with `text` in it when given. */
  focus(text) {
    if (text) this.field.value = text;
    this.field.focus();
    this.field.select();
  }

  /** Replace All: every match in the project takes the replace field's text; then the search runs again. */
  async replace() {
    const query = this.field.value;
    if (!query || !this.replaceAll) return;
    const edits = [];
    for (const { path, text } of await this.texts()) {
      const changes = replacementsIn(text, query, this.replacement.value, this.#options);
      if (changes === null) {
        this.count.textContent = "Not a regular expression";
        return;
      }
      if (changes.length) edits.push({ path, text, changes });
    }
    await this.replaceAll(edits);
    await this.run();
  }

  /** Searches the project for the field's text and lists the matches. */
  async run() {
    const query = this.field.value;
    const run = ++this.#runs;
    if (!query) {
      this.results.replaceChildren();
      this.count.textContent = "";
      return;
    }
    const files = await this.texts();
    if (run !== this.#runs) return;  // a newer search took its place
    const groups = [];
    let total = 0;
    for (const { path, text } of files) {
      const found = matchesIn(text, query, this.#options, resultLimit - total);
      if (found === null) {
        this.count.textContent = "Not a regular expression";
        this.results.replaceChildren();
        return;
      }
      if (found.length) groups.push({ path, found });
      total += found.length;
      if (total >= resultLimit) break;
    }
    this.count.textContent = total === 0 ? "No results"
      : `${total}${total >= resultLimit ? "+" : ""} result${total === 1 ? "" : "s"} in ${groups.length} file${groups.length === 1 ? "" : "s"}`;
    this.count.classList.toggle("none", total === 0);
    this.results.replaceChildren(...groups.map(({ path, found }) => {
      const slash = path.lastIndexOf("/");
      const folded = this.#folded.has(path);
      return h("div", { role: "group", "aria-label": path, class: folded ? "folded" : "" },
        h("div", { class: "file", role: "presentation", title: path,
          onclick: () => {
            if (this.#folded.has(path)) this.#folded.delete(path);
            else this.#folded.add(path);
            this.run();
          } },
        icon(folded ? "right" : "down"),
        h("span", { class: "name" }, path.slice(slash + 1)),
        h("span", { class: "dim" }, slash > 0 ? path.slice(0, slash) : ""),
        h("span", { class: "tally" }, String(found.length))),
        ...(folded ? [] : found).map((m) => h("div", { class: "hit", role: "option", "aria-selected": "false",
        "aria-label": `${path}, line ${m.line}: ${m.text.trim()}`,
        onclick: () => this.goTo({ path, line: m.line, column: m.column }) },
      h("span", { class: "text" }, m.text.slice(0, m.from).trimStart(), h("mark", {}, m.text.slice(m.from, m.to)),
        m.text.slice(m.to)))));
    }));
    rove([...this.results.querySelectorAll(".hit")]);
  }
}
