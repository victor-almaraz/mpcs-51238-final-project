// The layout check (lessons.md, "Fixtures that only hold the best case"):
// what a page draws reads. Shared by the editor's overflow test, and by
// scripts/audit-layout.py for the pieces' pages and the web site.
//
// layoutCheck(doc, win, {label, lists, selection}) answers a list of
// failures, each a sentence:
// - text drawn over other text on the same surface;
// - text cut off without an ellipsis;
// - in each list (`lists`, CSS selectors), a row whose text spills out of it,
//   or two rows over each other;
// - with `selection`, anything with a background drawn over a code editor's
//   selection (CodeMirror's .cm-selectionBackground).
// It walks shadow roots, so a custom element's own text is checked too.
// Text for screen readers only, clipped to a pixel, is not drawn and not
// checked.

/* exported layoutCheck */
// eslint-disable-next-line no-unused-vars
function layoutCheck(doc, win, { label = "", lists = [], selection = false } = {}) {
  const failures = [];
  const width = win.innerWidth;
  const height = win.innerHeight;
  const parentOf = (e) => e.parentElement ?? (e.getRootNode() instanceof win.ShadowRoot ? e.getRootNode().host : null);
  const drawn = (el) => {
    for (let e = el; e && e.nodeType === 1; e = parentOf(e)) {
      const cs = win.getComputedStyle(e);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      if ((cs.clip !== "auto" && cs.clip !== "") || (e.clientWidth <= 1 && e.clientHeight <= 1 && cs.overflow === "hidden")) {
        return false;
      }
    }
    return true;
  };
  const opaque = (cs) => cs.backgroundImage !== "none" || !/^rgba\(.*,\s*0\)$|^transparent$/.test(cs.backgroundColor);
  // The surface text is drawn on: the nearest element, itself or an ancestor, with a background.
  const surfaceOf = (el) => {
    for (let e = el; e && e.nodeType === 1; e = parentOf(e)) if (opaque(win.getComputedStyle(e))) return e;
    return null;
  };
  const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
    * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const short = (s) => s.replace(/\s+/g, " ").trim().slice(0, 30);

  // Every run of text drawn inside the window, light DOM and shadow DOM.
  const runs = [];
  const visit = (root) => {
    const walker = doc.createTreeWalker(root, win.NodeFilter.SHOW_ELEMENT | win.NodeFilter.SHOW_TEXT);
    for (let node = walker.currentNode; node; node = walker.nextNode()) {
      if (node.nodeType === 1 && node.shadowRoot) visit(node.shadowRoot);
      if (node.nodeType !== 3 || !node.textContent.trim()) continue;
      const el = node.parentElement ?? parentOf(node.parentNode ?? node);
      if (!el || el.closest("script, style, noscript, #result, [aria-hidden='true']") || !drawn(el)) continue;
      const range = doc.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= width || r.top >= height) continue;
        // The line's core, where its letters sit: the middle 60% of its box as drawn (zoomed or not). A glyph box of
        // large type is taller than its line spacing, so two lines' boxes meet where their letters do not.
        const middle = (r.top + r.bottom) / 2;
        const core = { left: r.left, right: r.right, top: middle - 0.3 * r.height, bottom: middle + 0.3 * r.height };
        runs.push({ el, node, r, core, surface: surfaceOf(el), text: short(node.textContent) });
      }
    }
  };
  visit(doc.body);

  // Text over text on one surface: two runs of different text nodes that cover each other.
  let overlaps = 0;
  for (let i = 0; i < runs.length && overlaps < 5; i++) {
    for (let j = i + 1; j < runs.length && overlaps < 5; j++) {
      const a = runs[i], b = runs[j];
      if (a.node === b.node || a.surface !== b.surface) continue;
      const across = Math.min(a.core.right, b.core.right) - Math.max(a.core.left, b.core.left);
      const down = Math.min(a.core.bottom, b.core.bottom) - Math.max(a.core.top, b.core.top);
      if (across > 2 && down > 2) {
        failures.push(`${label}: "${a.text}" is drawn over "${b.text}"`);
        overlaps++;
      }
    }
  }

  // Text cut off without an ellipsis: a run that reaches past the edge of the nearest box, within three levels,
  // that clips its content across. A box that pans its content (a canvas) clips on purpose; only text it cuts counts.
  const seen = new Set();
  for (const { el, r } of runs) {
    for (let e = el, depth = 0; e && e !== doc.body && depth < 3; e = parentOf(e), depth++) {
      const cs = win.getComputedStyle(e);
      if (cs.overflowX === "visible" || cs.overflowX === "auto" || cs.overflowX === "scroll") continue;
      if (e.closest(".cm-editor")) break;  // code scrolls; its lines are not cut
      const box = e.getBoundingClientRect();
      if ((r.right > box.right + 1 || r.left < box.left - 1) && cs.textOverflow !== "ellipsis" && !seen.has(el)) {
        seen.add(el);
        failures.push(`${label}: "${short(el.textContent)}" is cut off at ${e.className || e.tagName.toLowerCase()}`);
      }
      break;
    }
  }

  // The rows of a list: each holds its text, and none lies over the next.
  for (const list of doc.querySelectorAll(lists.join(", ") || ":not(*)")) {
    const rows = [...list.children].filter((c) => drawn(c) && c.getBoundingClientRect().height > 0);
    for (const row of rows) {
      const cs = win.getComputedStyle(row);
      if (cs.overflowY === "visible" && row.scrollHeight > row.clientHeight + 1) {
        failures.push(`${label}: "${short(row.textContent)}" spills out of its row in ${list.className || list.tagName}`
          + ` (${row.scrollHeight} px in ${row.clientHeight})`);
      }
    }
    for (let i = 0; i + 1 < rows.length; i++) {
      if (area(rows[i].getBoundingClientRect(), rows[i + 1].getBoundingClientRect()) > 1) {
        failures.push(`${label}: rows ${i + 1} and ${i + 2} of ${list.className || list.tagName} overlap`);
      }
    }
  }

  // A selection shows: at each selected stretch, nothing with a background lies over the selection layer.
  if (selection) {
    const selections = doc.querySelectorAll(".cm-selectionBackground");
    for (const sel of selections) {
      const r = sel.getBoundingClientRect();
      if (r.width < 2) continue;
      for (const above of doc.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)) {
        if (above === sel || above.contains(sel)) break;
        if (above.closest(".cm-searchMatch-selected")) break;  // find's current match marks the same text
        if (opaque(win.getComputedStyle(above))) {
          failures.push(`${label}: the selection is hidden under ${above.className || above.tagName.toLowerCase()}`);
          break;
        }
      }
    }
  }
  return failures;
}
