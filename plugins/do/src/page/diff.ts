// Block diff, word diff and change display (plan BR12–BR16), and anchor carry-over (BR22).

import { diffArrays, diffWordsWithSpace } from "diff";
import { buildTextModel, locate, snapToAtoms, type TextModel } from "./anchor.ts";
import type { TextAnchor } from "../shared/schema.ts";

/** Elements that can be leaf blocks. A fenced code block carries its line range on `code`. */
const LEAF_SELECTOR =
  "p, h1, h2, h3, h4, h5, h6, table, pre, code, hr, li, .mermaid-block, .math-block, .render-error";

/**
 * Leaf blocks of rendered Markdown in document order (BR12): block elements with a source line
 * range that are not inside another leaf block. A list item whose text is in paragraphs (a loose
 * list) is not a leaf block; its paragraphs are.
 */
export function leafBlocks(root: Element): HTMLElement[] {
  const leaves: HTMLElement[] = [];
  const taken = new Set<Element>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-line-start]")) {
    if (!element.matches(LEAF_SELECTOR)) continue;
    if (element.tagName === "LI" && Array.from(element.children).some((c) => c.tagName === "P")) continue;
    let inside = false;
    for (let a = element.parentElement; a && a !== root; a = a.parentElement) {
      if (taken.has(a)) {
        inside = true;
        break;
      }
    }
    if (inside) continue;
    taken.add(element);
    leaves.push(element);
  }
  return leaves;
}

export function blockKind(element: Element): string {
  if (element.classList.contains("mermaid-block")) return "mermaid";
  if (element.classList.contains("math-block")) return "math";
  if (element.classList.contains("render-error")) return "error";
  return element.tagName.toLowerCase();
}

/** The rendered text of a leaf block (PAGE-7). A Mermaid diagram counts as its source. */
export function blockText(element: HTMLElement): string {
  if (element.classList.contains("mermaid-block")) {
    return element.dataset.source ?? element.querySelector(".mermaid-source")?.textContent ?? "";
  }
  return buildTextModel(element).text;
}

/** BR12: block kind plus rendered text, with each run of whitespace as one space. */
export function blockKey(element: HTMLElement): string {
  return `${blockKind(element)}\u0000${blockText(element).replace(/\s+/g, " ").trim()}`;
}

export type BlockOp =
  | { type: "unchanged"; old: number; new: number }
  | { type: "changed"; old: number; new: number }
  | { type: "added"; new: number }
  /** `before`: index of the new block before which the removed block shows (or the new block count). */
  | { type: "removed"; old: number; before: number };

const kindOfKey = (key: string) => key.slice(0, key.indexOf("\u0000"));

/**
 * BR12: Myers diff of the two key sequences. In each run of removed and added blocks, the blocks
 * pair in order, while the block kind is the same, as changed blocks.
 */
export function diffBlocks(oldKeys: readonly string[], newKeys: readonly string[]): BlockOp[] {
  const ops: BlockOp[] = [];
  const parts = diffArrays([...oldKeys], [...newKeys]);
  let i = 0;
  let j = 0;
  for (let k = 0; k < parts.length; ) {
    const part = parts[k]!;
    if (!part.added && !part.removed) {
      for (let n = 0; n < part.count!; n++) ops.push({ type: "unchanged", old: i++, new: j++ });
      k++;
      continue;
    }
    let removed = 0;
    let added = 0;
    while (k < parts.length && (parts[k]!.added || parts[k]!.removed)) {
      if (parts[k]!.removed) removed += parts[k]!.count!;
      else added += parts[k]!.count!;
      k++;
    }
    let paired = 0;
    while (paired < removed && paired < added && kindOfKey(oldKeys[i + paired]!) === kindOfKey(newKeys[j + paired]!)) {
      ops.push({ type: "changed", old: i + paired, new: j + paired });
      paired++;
    }
    for (let n = paired; n < removed; n++) ops.push({ type: "removed", old: i + n, before: j + paired });
    for (let n = paired; n < added; n++) ops.push({ type: "added", new: j + n });
    i += removed;
    j += added;
  }
  return ops;
}

// ---------- Change display (BR6–BR8a) ----------

/** BR8a: blocks that show an earlier and a current version, with no word diff. */
const TWO_VERSIONS = new Set(["table", "mermaid", "math"]);

/** The element that gets the change marks: for a fenced code block, its `pre`. */
export function markTarget(leaf: Element): Element {
  return leaf.tagName === "CODE" && leaf.parentElement?.tagName === "PRE" ? leaf.parentElement : leaf;
}

/** A copy of an earlier block for display: no IDs and no source line ranges, so it is never content. */
function displayCopy(leaf: Element): Element {
  const copy = markTarget(leaf).cloneNode(true) as Element;
  for (const element of [copy, ...copy.querySelectorAll("*")]) {
    element.removeAttribute("id");
    element.removeAttribute("data-line-start");
    element.removeAttribute("data-line-end");
  }
  if (copy.tagName === "LI") {
    const list = copy.ownerDocument.createElement("ul");
    list.append(copy);
    return list;
  }
  return copy;
}

/** Inserts `node` at text offset `offset` of the model. */
function insertAt(model: TextModel, offset: number, node: Node): void {
  const segment = model.segments.find((s) => offset >= s.start && offset < s.end);
  if (!segment) {
    const last = model.segments.at(-1);
    if (last) last.node.parentNode!.insertBefore(node, last.node.nextSibling);
    else model.root.append(node);
    return;
  }
  if (segment.atomic || offset === segment.start) {
    segment.node.parentNode!.insertBefore(node, segment.node);
    return;
  }
  const rest = (segment.node as Text).splitText(offset - segment.start);
  rest.parentNode!.insertBefore(node, rest);
}

/** Wraps the text offsets [start, end) of the model in elements made by `make`. */
function wrap(model: TextModel, start: number, end: number, make: () => Element): void {
  const segments = model.segments.filter((s) => s.end > start && s.start < end).reverse();
  for (const segment of segments) {
    let node = segment.node;
    if (!segment.atomic) {
      const text = node as Text;
      const to = Math.min(end, segment.end) - segment.start;
      const from = Math.max(start, segment.start) - segment.start;
      if (to < text.length) text.splitText(to);
      node = from > 0 ? text.splitText(from) : text;
    }
    const wrapper = make();
    node.parentNode!.insertBefore(wrapper, node);
    wrapper.append(node);
  }
}

/** A word, a run of whitespace, or a whole formula (BR8a: a formula is one unit). */
interface Token {
  key: string;
  start: number;
  end: number;
  formula: Node | null;
}

function tokens(model: TextModel): Token[] {
  const out: Token[] = [];
  for (const segment of model.segments) {
    const text = model.text.slice(segment.start, segment.end);
    if (segment.atomic) {
      out.push({ key: `\u0001${text}`, start: segment.start, end: segment.end, formula: segment.node });
      continue;
    }
    for (const match of text.matchAll(/\s+|[^\s]+/g)) {
      const key = /^\s+$/.test(match[0]) ? " " : match[0];
      out.push({ key, start: segment.start + match.index, end: segment.start + match.index + match[0].length, formula: null });
    }
  }
  return out;
}

let groupCount = 0;

/** Line range of the current block where a deletion shows (deleted-text anchors, BR12). */
function setAt(element: HTMLElement, leaf: Element | undefined): void {
  const lines = leaf?.closest("[data-line-start]");
  element.dataset.atStart = lines?.getAttribute("data-line-start") ?? "1";
  element.dataset.atEnd = lines?.getAttribute("data-line-end") ?? element.dataset.atStart;
}

/** BR7, BR8: green inserted words, and inline deletion markers for deleted words, in a changed block. */
function decorateWords(leaf: HTMLElement, oldLeaf: HTMLElement, group: string): boolean {
  const doc = leaf.ownerDocument;
  const oldModel = buildTextModel(oldLeaf);
  const newModel = buildTextModel(leaf);
  const oldTokens = tokens(oldModel);
  const newTokens = tokens(newModel);
  const parts = diffArrays(oldTokens.map((t) => t.key), newTokens.map((t) => t.key));
  const deletions: Array<{ at: number; tokens: Token[] }> = [];
  const insertions: Array<{ start: number; end: number }> = [];
  let i = 0;
  let j = 0;
  for (const part of parts) {
    const count = part.count!;
    if (part.removed) {
      const removed = oldTokens.slice(i, i + count);
      if (removed.some((t) => t.key !== " ")) {
        deletions.push({ at: newTokens[j]?.start ?? newModel.text.length, tokens: removed });
      }
      i += count;
    } else if (part.added) {
      const added = newTokens.slice(j, j + count);
      if (added.some((t) => t.key !== " ")) insertions.push({ start: added[0]!.start, end: added.at(-1)!.end });
      j += count;
    } else {
      i += count;
      j += count;
    }
  }
  // Deletions first, from the end, so that earlier offsets stay valid. Then the insertions.
  for (const { at, tokens: removed } of deletions.reverse()) {
    const wrapper = doc.createElement("span");
    wrapper.className = "do-deletion";
    wrapper.dataset.changeGroup = group;
    setAt(wrapper, leaf);
    const mark = doc.createElement("button");
    mark.type = "button";
    mark.className = "do-del-mark";
    mark.title = "Deleted text: click to show or hide";
    mark.setAttribute("aria-label", "Show or hide deleted text");
    mark.addEventListener("click", (event) => {
      event.stopPropagation();
      wrapper.classList.toggle("do-expanded");
    });
    const del = doc.createElement("del");
    del.className = "do-deleted";
    for (const token of removed) {
      if (token.formula) del.append(token.formula.cloneNode(true));
      else del.append(oldModel.text.slice(token.start, token.end));
    }
    wrapper.append(mark, del);
    insertAt(newModel, at, wrapper);
  }
  const fresh = buildTextModel(leaf);
  for (const { start, end } of insertions.reverse()) {
    wrap(fresh, start, end, () => {
      const ins = doc.createElement("ins");
      ins.className = "do-inserted";
      return ins;
    });
  }
  return deletions.length > 0;
}

/** BR8a: the earlier version above the current block, with the labels "Before" and "After". */
function twoVersions(leaf: Element, oldLeaf: Element, group: string): void {
  const doc = leaf.ownerDocument;
  const target = markTarget(leaf);
  const before = doc.createElement("div");
  before.className = "do-before";
  before.dataset.changeGroup = group;
  setAt(before, leaf);
  const label = doc.createElement("div");
  label.className = "do-version-label";
  label.textContent = "Before";
  const content = doc.createElement("div");
  content.className = "do-before-content";
  content.append(displayCopy(oldLeaf));
  before.append(label, content);
  const after = doc.createElement("div");
  after.className = "do-change-ui do-version-label do-after";
  after.dataset.changeGroup = group;
  after.textContent = "After";
  target.parentNode!.insertBefore(before, target);
  target.parentNode!.insertBefore(after, target);
}

export interface BlockChange {
  type: "added" | "changed" | "removed";
  /** The element that the change marker is next to. */
  element: Element;
  /** The elements that expand together (BR6), or null if nothing expands. */
  group: string | null;
}

export interface Changes {
  blocks: BlockChange[];
  /** First element of each change: one run of consecutive blocks that are not unchanged (BR9). */
  runs: Element[];
}

export interface DecorateOptions {
  /** Called when the elements of a group are expanded the first time (e.g. to render diagrams). */
  onFirstExpand?: (elements: Element[]) => void;
}

/** Expands or collapses all elements of a change group (BR6). */
export function toggleGroup(root: Element, group: string, options: DecorateOptions = {}): void {
  const elements = [...root.querySelectorAll(`[data-change-group="${group}"]`)];
  const expand = !elements.some((e) => e.classList.contains("do-expanded"));
  for (const element of elements) element.classList.toggle("do-expanded", expand);
  const first = elements.filter((e) => !e.hasAttribute("data-expanded-once"));
  if (expand && first.length > 0) {
    for (const element of first) element.setAttribute("data-expanded-once", "");
    options.onFirstExpand?.(first);
  }
}

/**
 * BR6–BR8a: shows the changes from `oldRoot` (the review snapshot) to `newRoot` (the current
 * content) in `newRoot`. Deleted text is in the page from the start, hidden until expanded.
 */
export function decorateChanges(newRoot: Element, oldRoot: Element, options: DecorateOptions = {}): Changes {
  const doc = newRoot.ownerDocument;
  const newLeaves = leafBlocks(newRoot);
  const oldLeaves = leafBlocks(oldRoot);
  const ops = diffBlocks(oldLeaves.map(blockKey), newLeaves.map(blockKey));
  const blocks: BlockChange[] = [];
  const runs: Element[] = [];
  let inRun = false;
  for (const op of ops) {
    if (op.type === "unchanged") {
      inRun = false;
      continue;
    }
    const group = `g${groupCount++}`;
    let change: BlockChange;
    if (op.type === "removed") {
      const wrapper = doc.createElement("div");
      wrapper.className = "do-removed";
      wrapper.dataset.changeGroup = group;
      const before = newLeaves[op.before];
      setAt(wrapper, before ?? newLeaves.at(-1));
      const line = doc.createElement("button");
      line.type = "button";
      line.className = "do-removed-line";
      line.title = "Removed block: click to show or hide";
      line.setAttribute("aria-label", "Show or hide the removed block");
      line.addEventListener("click", (event) => {
        event.stopPropagation();
        toggleGroup(newRoot, group, options);
      });
      const content = doc.createElement("div");
      content.className = "do-removed-content";
      content.append(displayCopy(oldLeaves[op.old]!));
      wrapper.append(line, content);
      if (before) {
        const target = markTarget(before);
        target.parentNode!.insertBefore(wrapper, target);
      } else newRoot.append(wrapper);
      change = { type: "removed", element: wrapper, group };
    } else {
      const leaf = newLeaves[op.new]!;
      const target = markTarget(leaf);
      if (op.type === "added") {
        target.classList.add("do-added");
        change = { type: "added", element: target, group: null };
      } else {
        target.classList.add("do-changed");
        let expandable = true;
        if (TWO_VERSIONS.has(blockKind(leaf))) twoVersions(leaf, oldLeaves[op.old]!, group);
        else expandable = decorateWords(leaf, oldLeaves[op.old]!, group);
        change = { type: "changed", element: target, group: expandable ? group : null };
      }
    }
    blocks.push(change);
    if (!inRun) runs.push(change.element);
    inRun = true;
  }
  return { blocks, runs };
}

/** Containers of deleted text, where the user can select text for a deleted-text anchor (BR11). */
export const DELETED_TEXT = "del.do-deleted, .do-removed-content, .do-before-content";

/** The expandable wrapper of a container of deleted text. */
export function deletionWrapper(container: Element): HTMLElement | null {
  return container.closest<HTMLElement>(".do-deletion, .do-removed, .do-before");
}

// ---------- Anchor carry-over (BR22) ----------

/**
 * Maps offset `p` of `oldText` to `newText` through the word diff. A position in deleted text maps
 * to the start of its replacement (start) or to the end of its replacement (end).
 */
export function mapThroughWords(oldText: string, newText: string, p: number, bias: "start" | "end"): number {
  if (oldText === newText) return p;
  const parts = diffWordsWithSpace(oldText, newText);
  let o = 0;
  let n = 0;
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k]!;
    const length = part.value.length;
    if (part.added) {
      n += length;
      continue;
    }
    const inPart = bias === "start" ? p >= o && p < o + length : p > o && p <= o + length;
    if (inPart) {
      if (!part.removed) return n + (p - o);
      if (bias === "start") return n;
      const next = parts[k + 1];
      return n + (next?.added ? next.value.length : 0);
    }
    o += length;
    if (!part.removed) n += length;
  }
  return n;
}

interface Span {
  start: number;
  end: number;
}

function spans(model: TextModel, leaves: readonly Element[]): Array<Span | null> {
  return leaves.map((leaf) => {
    let start = Number.POSITIVE_INFINITY;
    let end = -1;
    for (const segment of model.segments) {
      if (!leaf.contains(segment.node)) continue;
      start = Math.min(start, segment.start);
      end = Math.max(end, segment.end);
    }
    return end < 0 ? null : { start, end };
  });
}

/**
 * BR22: carries a text anchor over from the anchor base content (rendered in `baseRoot`) to the
 * current content (the page text model). Returns the new text offsets, or null (detached).
 */
export function carryOver(baseRoot: Element, model: TextModel, anchor: TextAnchor): Span | null {
  const baseModel = buildTextModel(baseRoot);
  const found = locate(baseModel, anchor);
  if (!found) return null;
  const baseLeaves = leafBlocks(baseRoot);
  const pageLeaves = leafBlocks(model.root);
  const ops = diffBlocks(baseLeaves.map(blockKey), pageLeaves.map(blockKey));
  const baseSpans = spans(baseModel, baseLeaves);
  const pageSpans = spans(model, pageLeaves);
  const opIndexOfOld = new Map<number, number>();
  ops.forEach((op, index) => {
    if (op.type !== "added") opIndexOfOld.set(op.old, index);
  });
  const newSpanOf = (op: BlockOp | undefined) => (op && op.type !== "removed" ? pageSpans[op.new] : null);

  function map(p: number, bias: "start" | "end"): number | null {
    let index = -1;
    if (bias === "start") index = baseSpans.findIndex((s) => s !== null && s.end > p);
    else index = baseSpans.findLastIndex((s) => s !== null && s.start < p);
    if (index < 0) return null;
    const span = baseSpans[index]!;
    const position = Math.min(Math.max(p, span.start), span.end);
    const opIndex = opIndexOfOld.get(index)!;
    const op = ops[opIndex]!;
    const newSpan = newSpanOf(op);
    if (op.type !== "removed" && newSpan) {
      const oldText = baseModel.text.slice(span.start, span.end);
      const newText = model.text.slice(newSpan.start, newSpan.end);
      return newSpan.start + mapThroughWords(oldText, newText, position - span.start, bias);
    }
    // The block is removed: the nearest kept position after it (start) or before it (end).
    if (bias === "start") {
      for (let k = opIndex + 1; k < ops.length; k++) {
        const s = newSpanOf(ops[k]);
        if (s) return s.start;
      }
    } else {
      for (let k = opIndex - 1; k >= 0; k--) {
        const s = newSpanOf(ops[k]);
        if (s) return s.end;
      }
    }
    return null;
  }

  const start = map(found.start, "start");
  const end = map(found.end, "end");
  if (start === null || end === null || start >= end) return null;
  const text = model.text;
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s]!)) s++;
  while (e > s && /\s/.test(text[e - 1]!)) e--;
  if (s >= e) return null;
  [s, e] = snapToAtoms(model, s, e);
  return { start: s, end: e };
}
