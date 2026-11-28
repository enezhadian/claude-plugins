// Anchoring of threads to rendered text (BR1–BR4).
// Based on the W3C Web Annotation TextQuoteSelector model: exact text plus prefix and suffix.

import { ANCHOR_CONTEXT_LENGTH, type TextAnchor } from "../shared/schema.ts";

/** One piece of the rendered text: a DOM text node, or a whole LaTeX formula (atomic). */
export interface Segment {
  node: Node;
  start: number;
  end: number;
  atomic: boolean;
}

/** The rendered text of the plan, with the DOM position of each character. */
export interface TextModel {
  root: Element;
  text: string;
  segments: Segment[];
}

export interface Located {
  start: number;
  end: number;
  startLine: number;
  endLine: number;
}

/**
 * Parts of the page that are not current content: deleted text, removed blocks, earlier
 * versions and change controls (BR15, C4). They are never part of the text model.
 */
export const NOT_CONTENT = ".do-deletion, .do-removed, .do-before, .do-change-ui, .do-gutter";

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const FILTER_ACCEPT = 1;
const FILTER_REJECT = 2;
const FILTER_SKIP = 3;
const SHOW_ELEMENT = 0x1;
const SHOW_TEXT = 0x4;

/** BR3: a rendered KaTeX formula counts as its LaTeX source. Mermaid SVG output is not part of the text. */
export function buildTextModel(root: Element): TextModel {
  const doc = root.ownerDocument;
  const segments: Segment[] = [];
  let text = "";

  const walker = doc.createTreeWalker(root, SHOW_ELEMENT | SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent && parent !== root && parent.closest(".katex")) return FILTER_REJECT;
      if (node.nodeType === TEXT_NODE) return FILTER_ACCEPT;
      const element = node as Element;
      if (element.matches(".katex")) return FILTER_ACCEPT;
      if (element.matches(`svg, .mermaid-source, ${NOT_CONTENT}`)) return FILTER_REJECT;
      return FILTER_SKIP;
    },
  });

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const atomic = node.nodeType === ELEMENT_NODE;
    const content = atomic ? latexSource(node as Element) : (node.nodeValue ?? "");
    if (content.length === 0) continue;
    segments.push({ node, start: text.length, end: text.length + content.length, atomic });
    text += content;
  }
  return { root, text, segments };
}

function latexSource(katexElement: Element): string {
  const annotation = katexElement.querySelector('annotation[encoding="application/x-tex"]');
  return (annotation?.textContent ?? katexElement.textContent ?? "").trim();
}

/** Compares DOM point a with DOM point b: negative if a is before b, 0 if equal, positive if after. */
function comparePoints(doc: Document, aNode: Node, aOffset: number, bNode: Node, bOffset: number): number {
  const range = doc.createRange();
  range.setStart(bNode, bOffset);
  range.collapse(true);
  return range.comparePoint(aNode, aOffset);
}

/** Converts a DOM point to a text offset. Points inside a formula snap to its start or end (BR3). */
function pointToOffset(model: TextModel, container: Node, offset: number, bias: "start" | "end"): number {
  const doc = model.root.ownerDocument;
  for (const seg of model.segments) {
    if (!seg.atomic && container === seg.node) {
      return seg.start + Math.min(Math.max(offset, 0), seg.end - seg.start);
    }
    const outer = doc.createRange();
    outer.selectNode(seg.node);
    if (comparePoints(doc, container, offset, outer.startContainer, outer.startOffset) <= 0) return seg.start;
    if (comparePoints(doc, container, offset, outer.endContainer, outer.endOffset) < 0) {
      return seg.atomic && bias === "end" ? seg.end : seg.start;
    }
  }
  return model.text.length;
}

function segmentAt(model: TextModel, offset: number): Segment | undefined {
  return model.segments.find((s) => offset >= s.start && offset < s.end);
}

/** Expands [start, end) so that it never cuts a formula. */
export function snapToAtoms(model: TextModel, start: number, end: number): [number, number] {
  const startSeg = segmentAt(model, start);
  const endSeg = segmentAt(model, end - 1);
  return [
    startSeg?.atomic ? startSeg.start : start,
    endSeg?.atomic ? endSeg.end : end,
  ];
}

/** Creates a DOM Range for the text offsets [start, end). */
export function offsetsToRange(model: TextModel, start: number, end: number): Range {
  const doc = model.root.ownerDocument;
  const range = doc.createRange();
  const startSeg = model.segments.find((s) => s.end > start) ?? model.segments.at(-1);
  const endSeg = model.segments.find((s) => s.end >= end && s.start < end) ?? model.segments.at(-1);
  if (!startSeg || !endSeg) {
    range.selectNodeContents(model.root);
    return range;
  }
  if (startSeg.atomic) range.setStartBefore(startSeg.node);
  else range.setStart(startSeg.node, Math.max(0, start - startSeg.start));
  if (endSeg.atomic) range.setEndAfter(endSeg.node);
  else range.setEnd(endSeg.node, Math.min(endSeg.end - endSeg.start, end - endSeg.start));
  return range;
}

function closestBlock(model: TextModel, node: Node): Element | null {
  const element = node.nodeType === ELEMENT_NODE ? (node as Element) : node.parentElement;
  const block = element?.closest("[data-line-start]");
  return block && model.root.contains(block) ? block : null;
}

/** Source line range of the Markdown blocks that contain [start, end) (BR2, BR3). */
export function lineRange(model: TextModel, start: number, end: number): { startLine: number; endLine: number } {
  let startLine = Number.POSITIVE_INFINITY;
  let endLine = 0;
  for (const seg of model.segments) {
    if (seg.end <= start || seg.start >= end) continue;
    if (!seg.atomic && model.text.slice(Math.max(seg.start, start), Math.min(seg.end, end)).trim() === "") continue;
    const block = closestBlock(model, seg.node);
    if (!block) continue;
    startLine = Math.min(startLine, Number(block.getAttribute("data-line-start")));
    endLine = Math.max(endLine, Number(block.getAttribute("data-line-end")));
  }
  if (!Number.isFinite(startLine)) return { startLine: 1, endLine: 1 };
  return { startLine, endLine: Math.max(startLine, endLine) };
}

/**
 * Builds a text anchor for a selection in the rendered plan (BR1, BR2).
 * Returns null if the selection is outside the plan, starts or ends inside a Mermaid diagram,
 * or has only whitespace.
 */
export function describeRange(model: TextModel, range: Range): { anchor: TextAnchor; start: number; end: number } | null {
  if (!model.root.contains(range.commonAncestorContainer)) return null;
  if (insideDiagram(range.startContainer) || insideDiagram(range.endContainer)) return null; // BR1
  // Deleted text is never part of an anchor on current text. A model of deleted text has its own root.
  if (insideNotContent(model, range.startContainer) || insideNotContent(model, range.endContainer)) return null;
  const start = pointToOffset(model, range.startContainer, range.startOffset, "start");
  const end = pointToOffset(model, range.endContainer, range.endOffset, "end");
  return anchorAt(model, start, end);
}

/**
 * Builds a text anchor for the text offsets [start, end), with whitespace at the two ends
 * removed and formulas kept whole. Null if only whitespace is left.
 */
export function anchorAt(model: TextModel, start: number, end: number): { anchor: TextAnchor; start: number; end: number } | null {
  const text = model.text;
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  if (start >= end) return null;
  [start, end] = snapToAtoms(model, start, end);

  const lines = lineRange(model, start, end);
  return {
    start,
    end,
    anchor: {
      exact: text.slice(start, end),
      prefix: text.slice(Math.max(0, start - ANCHOR_CONTEXT_LENGTH), start),
      suffix: text.slice(end, end + ANCHOR_CONTEXT_LENGTH),
      startLine: lines.startLine,
      endLine: lines.endLine,
      type: "text",
      state: "attached",
    },
  };
}

function insideNotContent(model: TextModel, node: Node): boolean {
  const element = node.nodeType === ELEMENT_NODE ? (node as Element) : node.parentElement;
  const outside = element?.closest(NOT_CONTENT);
  return outside != null && outside !== model.root && model.root.contains(outside);
}

function insideDiagram(node: Node): boolean {
  const element = node.nodeType === ELEMENT_NODE ? (node as Element) : node.parentElement;
  return element?.closest(".mermaid-block") != null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, " ");
}

function commonPrefixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function commonSuffixLength(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

/**
 * Finds the anchor in the rendered plan (BR4). Whitespace differences are ignored.
 * (a) all matches of the exact text; (b) best prefix + suffix agreement;
 * (c) on a tie, nearest to the stored source line range; (d) null if no match.
 */
export function locate(model: TextModel, anchor: TextAnchor): Located | null {
  const words = anchor.exact.trim().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0) return null;
  const pattern = new RegExp(words.map(escapeRegExp).join("\\s+"), "g");
  const text = model.text;
  const prefix = normalizeSpace(anchor.prefix);
  const suffix = normalizeSpace(anchor.suffix);
  const window = ANCHOR_CONTEXT_LENGTH * 2;

  let best: (Located & { score: number; distance: number }) | null = null;
  for (const match of text.matchAll(pattern)) {
    const [start, end] = snapToAtoms(model, match.index, match.index + match[0].length);
    const score =
      commonSuffixLength(prefix, normalizeSpace(text.slice(Math.max(0, start - window), start))) +
      commonPrefixLength(suffix, normalizeSpace(text.slice(end, end + window)));
    const lines = lineRange(model, start, end);
    const distance = Math.abs(lines.startLine - anchor.startLine);
    if (!best || score > best.score || (score === best.score && distance < best.distance)) {
      best = { start, end, ...lines, score, distance };
    }
  }
  if (!best) return null;
  return { start: best.start, end: best.end, startLine: best.startLine, endLine: best.endLine };
}
