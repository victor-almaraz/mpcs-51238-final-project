// Rename Symbol (m10.md step 11): where a name the project defines is used
// in a file, so that every use can take a new name. A use is a token of the
// name read as a name: a call, a reference, a definition, an export or an
// import. Strings, comments, keywords (`:name`), quoted symbols ('name,
// which name slots and choices), a module's own name, and a class's slot
// names are not uses. A `let`, `fn`, `define`, or
// method that binds a local of the same name shadows it, and the uses inside
// it are the local's, so they keep their name.

import { listTree } from "./lisp.js";

const USES = new Set(["symbol", "call", "definitionName"]);

/** Whether `text` can be a name: not a number, keyword, or quoted datum, and without delimiters. */
export function isName(text) {
  return /^[^\s()[\]"';:#`,0-9+\-.][^\s()[\]"';`,]*$/.test(text) || /^[+\-*/<>=!?]+$/.test(text);
}

// The names a parameter list binds: `x`, `(x class)`, and those after `&optional`, `&rest`, and `&key`.
function parameterNames(list) {
  if (!list?.children) return [];
  return list.children.flatMap((p) => (p.children ? (p.children[0]?.text ? [p.children[0].text] : []) : [p.text]))
    .filter((n) => n && !n.startsWith("&"));
}

/** The ranges ({from, to}) of the uses of `name` in `text`. */
export function usesOf(text, name) {
  const ranges = [];
  const visit = (node) => {
    if (!node.children) {
      if (node.text === name && USES.has(node.category)) ranges.push({ from: node.from, to: node.to });
      return;
    }
    const [head, second, ...rest] = node.children;
    const op = head?.children ? null : head?.text;
    if (op === "module") {  // its name is a module's; only its export list names definitions
      for (const form of rest) visit(form);
      return;
    }
    if (op === "defclass") {  // the class, its superclasses, and each slot's options; not the slots' names
      if (second) visit(second);
      const [supers, slots] = rest;
      if (supers) visit(supers);
      for (const slot of slots?.children ?? []) for (const option of slot.children?.slice(1) ?? []) visit(option);
      return;
    }
    if (op === "let" && second?.children) {
      // Bindings in order: a value sees the bindings before it; once one binds `name`, the rest is the local's.
      for (const binding of second.children) {
        const [bound, value] = binding.children ?? [binding];
        if (value) visit(value);
        if (bound?.text === name) return;
      }
      for (const form of rest) visit(form);
      return;
    }
    if (op === "fn" && second?.children) {
      if (parameterNames(second).includes(name)) return;
      for (const form of rest) visit(form);
      return;
    }
    if ((op === "define" || op === "defpiece") && second?.children) {  // (define (f params...) body...)
      const [defined, ...params] = second.children;
      if (defined && !defined.children) visit(defined);
      if (parameterNames({ children: params }).includes(name)) return;
      for (const form of rest) visit(form);
      return;
    }
    if ((op === "defmethod" || op === "defgeneric") && second) {
      visit(second);
      const params = rest.find((n) => n.children);
      if (params && parameterNames(params).includes(name)) return;
      for (const form of rest) visit(form);
      return;
    }
    for (const child of node.children) visit(child);
  };
  visit(listTree(text));
  return ranges;
}
