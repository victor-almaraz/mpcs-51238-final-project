// Look Up (m10.md step 11): the reference's entry for the name at the cursor,
// in a box at the name, as an IDE's quick documentation shows it: what the
// name is, its signature and meaning from docs/language.md or docs/library.md
// (or a primitive's parameters), an example of its use (examples.json, each
// one compiled by the client's tests), and where to read more.

import { StateEffect, StateField } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { marked } from "marked";
import { h } from "./dom.js";

/** Shows `{pos, dom}` as the look-up box, or closes it with null. */
export const setLookUp = StateEffect.define();

/** The look-up box: open until Escape, an edit, or the cursor leaving its name. */
export const lookUpField = StateField.define({
  create: () => null,
  update(open, tr) {
    for (const e of tr.effects) if (e.is(setLookUp)) return e.value;
    if (!open) return null;
    if (tr.docChanged) return null;
    const head = tr.state.selection.main.head;
    return head >= open.from && head <= open.to ? open : null;
  },
  provide: (field) => showTooltip.from(field, (open) => open && {
    pos: open.from, above: false, strictSide: false, arrow: false,
    create: () => ({ dom: open.dom }),
  }),
});

/** Escape closes the box, before the editor's own Escape. */
export const lookUpKeys = EditorView.domEventHandlers({
  keydown(event, view) {
    if (event.key !== "Escape" || !view.state.field(lookUpField, false)) return false;
    view.dispatch({ effects: setLookUp.of(null) });
    event.preventDefault();
    return true;
  },
});

export const lookUp = [lookUpField, lookUpKeys];

// The plain names a table's first cell names: `(name ...)`, a list of
// names, or one name, each in backticks.
function namesOfCell(cell) {
  const names = [];
  for (const [, code] of cell.matchAll(/`([^`]+)`/g)) {
    const call = code.match(/^\(([^\s()]+)/);
    if (call) names.push(call[1]);
    else if (/^[^\s()'"]+( [^\s()'"]+)*$/.test(code)) names.push(...code.split(" "));
  }
  return names;
}

/**
 * The entries of a reference's Markdown, by name: each row of a table whose
 * first cell names it, and each paragraph that starts with a call to it in
 * backticks, `(name ...)`, with the heading it is under, as `slug` names it.
 * [{name, signature, meaning, reference, section}]
 */
export function entriesOf(markdown, reference, slug) {
  const entries = new Map();
  let section = null;
  for (const line of markdown.split("\n")) {
    const heading = line.match(/^#{2,4} (.+)/);
    if (heading) {
      section = slug(heading[1]);
      continue;
    }
    const row = line.match(/^\| (`[^|]*`) \| (.+) \|$/);
    if (row) {
      for (const name of namesOfCell(row[1])) {
        if (!entries.has(name)) {
          entries.set(name, { name, signature: row[1].replace(/`/g, ""), meaning: row[2].split(" | ")[0], reference, section });
        }
      }
      continue;
    }
    const paragraph = line.match(/^`(\(([^\s()`]+)[^`]*\))` (.+)/);
    if (paragraph && !entries.has(paragraph[2])) {
      entries.set(paragraph[2], { name: paragraph[2], signature: paragraph[1], meaning: paragraph[3], reference, section });
    }
  }
  return entries;
}

/** A primitive's signature, from the sidecar's `language`: its name and parameters with their defaults. */
export function primitiveSignature(primitive) {
  const params = primitive.params.map((p) => `:${p.name}${p.default !== undefined ? ` ${p.default}` : ""}`);
  const ports = [...primitive.inputs, ...primitive.outputs].map((p) => `:${p.name}`);
  return `(${[primitive.name, ...params, ...ports].join(" ")})`;
}

/**
 * The box's content for `entry` ({name, kind, signature, meaning, example,
 * reference, section}): its actions are `actions` ([{label, run}]), and
 * `highlighted` draws its code.
 */
export function lookUpBox(entry, actions, highlighted) {
  const meaning = entry.meaning ? h("div", { class: "meaning" }) : null;
  if (meaning) meaning.innerHTML = marked.parseInline(entry.meaning);
  return h("div", { class: "cm-lookUp", role: "dialog", "aria-label": `${entry.name}: ${entry.kind}` },
    h("div", { class: "head" }, h("span", { class: "name" }, entry.name), h("span", { class: "kind" }, entry.kind)),
    entry.signature ? h("pre", { class: "signature" }, ...highlighted(entry.signature)) : null,
    meaning,
    entry.example ? h("div", { class: "label" }, "Example") : null,
    entry.example ? h("pre", { class: "example" }, ...highlighted(entry.example)) : null,
    actions.length ? h("div", { class: "actions" },
      ...actions.map((a) => h("button", { class: "action", onclick: a.run }, a.label))) : null);
}
