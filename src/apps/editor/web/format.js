// Format Document (m10.md step 11): re-indents Lisp source by the rules its
// examples and standard library are written in, and trims trailing space.
// Line breaks, comments, and everything within a line stay as written.
//
// A line inside a list is indented
// - under the list's first element, for a vector `[` or a list whose head is
//   not a name (a `let`'s bindings);
// - two columns past the bracket, for a defining or binding form, whose
//   remaining elements are its body (BODY_FORMS), and for a page group after
//   its label (GROUP_FORMS);
// - under the first argument, for any other call whose first argument is on
//   the call's first line (`:start` under `sampler` in `(make sampler :buffer`);
// - two columns past the bracket otherwise.
// A line that starts inside a string keeps its indentation.

/** Defining and binding forms, whose elements after the head (and the names they define) are a body, indented by two. */
export const BODY_FORMS = new Set([
  "define", "defpiece", "defclass", "defmethod", "defgeneric", "let", "fn", "module",
]);

/**
 * Page groups: after a label, their children are a body, indented by two;
 * a group whose first child follows its head aligns the rest under it.
 */
export const GROUP_FORMS = new Set(["page", "panel", "synth-panel", "pedalboard", "tab"]);

const OPEN = "([";
const CLOSE = ")]";
const ATOM_END = /[\s()[\]";]/;

/** `text` re-indented. */
export function formatLisp(text) {
  const lines = text.split("\n");
  const out = [];
  // Open lists: {column, bracket, head, argColumn, elements} (columns in the output).
  const stack = [];
  let inString = false;
  for (const raw of lines) {
    let line;
    if (inString) {
      line = raw.replace(/[ \t]+$/, "");  // a string's continuation keeps its indentation
    } else {
      const body = raw.replace(/^[ \t]+/, "").replace(/[ \t]+$/, "");
      line = body === "" ? "" : " ".repeat(indentFor(stack, body)) + body;
    }
    out.push(line);
    inString = scan(line, stack, inString);
  }
  return out.join("\n");
}

/**
 * The indentation, in columns, of a line that starts with `body` after
 * `before`, the text up to the start of that line; null inside a string.
 */
export function indentationAt(before, body = "") {
  const stack = [];
  let inString = false;
  for (const line of before.split("\n").slice(0, -1)) inString = scan(line, stack, inString);
  return inString ? null : indentFor(stack, body.replace(/^[ \t]+/, ""));
}

// The indentation of a line that starts with `body`, inside the lists of `stack`.
function indentFor(stack, body) {
  const top = stack.at(-1);
  if (!top) return 0;
  if (top.bracket === "[" || top.head === null) return top.column + 1;
  if (top.head === "") return top.column + 1;  // `(` alone on its line: its head comes next, one column in
  if (BODY_FORMS.has(top.head)) return top.column + 2;
  if (GROUP_FORMS.has(top.head)) return top.argIsList ? top.argColumn : top.column + 2;
  if (top.argColumn !== null) return top.argColumn;
  return top.column + 2;
}

// Reads `line`, updating the open lists, and returns whether it ends inside a string.
function scan(line, stack, inString) {
  let i = 0;
  if (inString) {
    i = stringEnd(line, 0);
    if (i < 0) return true;
  }
  while (i < line.length) {
    const c = line[i];
    if (c === ";") break;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (OPEN.includes(c)) {
      noteElement(stack, i, null, true);
      stack.push({ column: i, bracket: c, head: c === "[" ? null : "", argColumn: null, elements: 0 });
      i++;
      continue;
    }
    if (CLOSE.includes(c)) {
      stack.pop();
      i++;
      continue;
    }
    if (c === '"') {
      noteElement(stack, i);
      const end = stringEnd(line, i + 1);
      if (end < 0) return true;
      i = end;
      continue;
    }
    // An atom, or a quote before a datum.
    if (c === "'" || c === "`" || c === ",") {
      i++;
      continue;
    }
    let j = i;
    while (j < line.length && !ATOM_END.test(line[j])) j++;
    noteElement(stack, i, line.slice(i, j));
    i = j;
  }
  // A list's first line ends: its later lines no longer align with an argument it did not reach.
  for (const open of stack) open.lineDone = true;
  return false;
}

// An element of the innermost list starts at `column`: its head when first, its first argument when second.
function noteElement(stack, column, atom = null, list = false) {
  const top = stack.at(-1);
  if (!top) return;
  top.elements += 1;
  if (top.elements === 1) {
    if (top.bracket === "(") top.head = atom;  // null when the head is a list, a string, or a vector
  } else if (top.elements === 2 && !top.lineDone) {
    top.argColumn = column;
    top.argIsList = list;
  }
}

// The index after the string's closing quote, from `from` inside it; -1 when the line ends inside it.
function stringEnd(line, from) {
  for (let i = from; i < line.length; i++) {
    if (line[i] === "\\") i++;
    else if (line[i] === '"') return i + 1;
  }
  return -1;
}
