// Diagram elements of rendered Mermaid diagrams (BR19–BR21, table 5.1).

import type { DiagramAnchor, ElementKind } from "../shared/schema.ts";

/** One selectable part of a rendered Mermaid diagram (table 5.1). */
export interface DiagramElement {
  kind: ElementKind;
  elementId: string | null;
  from: string | null;
  to: string | null;
  label: string;
  /** SVG elements that show the element; they get the outline classes. */
  parts: Element[];
}

/** A rendered Mermaid diagram and its selectable elements. */
export interface RenderedDiagram {
  block: HTMLElement;
  diagramType: string;
  startLine: number;
  endLine: number;
  elements: DiagramElement[];
}

/** The part of the Mermaid API that element detection uses. */
export interface MermaidParser {
  getDiagramFromText: (text: string) => Promise<{ db: unknown }>;
}

interface GraphData {
  nodes: Array<{ id: string; domId?: string; label?: unknown }>;
  edges: Array<{ id: string; start: string; end: string; label?: unknown }>;
}

interface SequenceMessage {
  id: string;
  message?: unknown;
}

type Family = "flowchart" | "class" | "state" | "er" | "sequence" | "other";

const SELECTABLE_CLASS = "do-selectable";
const HIT_CLASS = "do-hit";

export function normalizeLabel(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

function family(diagramType: string): Family {
  if (diagramType.startsWith("flowchart")) return "flowchart";
  if (diagramType === "class" || diagramType === "classDiagram") return "class";
  if (diagramType === "state" || diagramType === "stateDiagram") return "state";
  if (diagramType === "er") return "er";
  if (diagramType === "sequence") return "sequence";
  return "other";
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textOf(element: Element): string {
  return normalizeLabel(element.textContent ?? "");
}

function attrSelector(name: string, value: string): string {
  return `[${name}="${value.replace(/["\\]/g, "\\$&")}"]`;
}

/** Entity relationship diagram node IDs have the form `entity-<name>-<n>`. */
function entityName(id: string): string {
  return id.replace(/^entity-/, "").replace(/-\d+$/, "");
}

/** Lists the selectable elements of one rendered diagram (table 5.1). */
export async function detectElements(
  svg: SVGSVGElement,
  diagramType: string,
  source: string,
  parser: MermaidParser,
): Promise<DiagramElement[]> {
  const kind = family(diagramType);
  if (kind === "sequence") return sequenceElements(svg, source, parser);
  if (kind === "other") return labelledElements(svg);

  const db = (await parser.getDiagramFromText(source)).db as { getData?: () => GraphData };
  if (typeof db.getData !== "function") return labelledElements(svg);
  const data = db.getData();
  const key = kind === "er" ? entityName : (id: string) => id;
  const prefix = `${svg.id}-`;
  const elements: DiagramElement[] = [];

  // Mermaid gives a node the DOM ID `<svg id>-<type prefix>-<node ID>-<counter>`, a subgraph `<svg id>-<ID>`.
  const nodeElements = Array.from(svg.querySelectorAll("g.node, g.cluster"));
  for (const node of data.nodes) {
    const pattern = new RegExp(`^[A-Za-z]+-${escapeRegExp(node.id)}-\\d+$`);
    const part = nodeElements.find((el) => {
      if (!el.id.startsWith(prefix)) return false;
      const rest = el.id.slice(prefix.length);
      return rest === node.id || rest === node.domId || pattern.test(rest);
    });
    if (!part) continue;
    const label = normalizeLabel(node.label) || textOf(part);
    elements.push({ kind: "node", elementId: key(node.id), from: null, to: null, label, parts: [part] });
  }

  // Mermaid marks an edge path with data-et="edge" and data-id=<edge ID>; its label has the same data-id.
  for (const edge of data.edges) {
    const path = svg.querySelector(`[data-et="edge"]${attrSelector("data-id", edge.id)}`);
    if (!path) continue;
    const parts: Element[] = [path];
    const labelElement = svg.querySelector(`.edgeLabel .label${attrSelector("data-id", edge.id)}`)?.closest(".edgeLabel");
    if (labelElement && textOf(labelElement) !== "") parts.push(labelElement);
    elements.push({
      kind: "edge",
      elementId: null,
      from: key(edge.start),
      to: key(edge.end),
      label: normalizeLabel(edge.label) || (labelElement ? textOf(labelElement) : ""),
      parts,
    });
  }
  return elements;
}

async function sequenceElements(svg: SVGSVGElement, source: string, parser: MermaidParser): Promise<DiagramElement[]> {
  const elements: DiagramElement[] = [];

  for (const participant of svg.querySelectorAll('[data-et="participant"][data-id]')) {
    const name = participant.getAttribute("data-id")!;
    const parts: Element[] = [participant];
    const lifeLine = svg.querySelector(`[data-et="life-line"]${attrSelector("data-id", name)}`);
    if (lifeLine) parts.push(lifeLine);
    elements.push({ kind: "participant", elementId: name, from: null, to: null, label: textOf(participant) || name, parts });
  }

  const db = (await parser.getDiagramFromText(source)).db as { getMessages?: () => SequenceMessage[] };
  const messages = typeof db.getMessages === "function" ? db.getMessages() : [];
  const lines = Array.from(svg.querySelectorAll('[data-et="message"]'));
  const texts = Array.from(svg.querySelectorAll("text.messageText"));
  lines.forEach((line, index) => {
    const from = line.getAttribute("data-from");
    const to = line.getAttribute("data-to");
    if (!from || !to) return;
    const id = (line.getAttribute("data-id") ?? "").replace(/^i/, "");
    const text = texts.length === lines.length ? texts[index] : undefined;
    const label = normalizeLabel(messages.find((m) => m.id === id)?.message) || (text ? textOf(text) : "");
    elements.push({ kind: "message", elementId: null, from, to, label, parts: text ? [line, text] : [line] });
  });

  for (const note of svg.querySelectorAll('[data-et="note"]')) {
    elements.push({ kind: "note", elementId: null, from: null, to: null, label: textOf(note), parts: [note] });
  }
  return elements;
}

/** Any other diagram type: each element with a non-empty text label (table 5.1). */
function labelledElements(svg: SVGSVGElement): DiagramElement[] {
  const elements: DiagramElement[] = [];
  for (const label of svg.querySelectorAll("text, foreignObject")) {
    if (label.parentElement?.closest("text, foreignObject")) continue;
    const text = textOf(label);
    if (text === "") continue;
    elements.push({ kind: "labelled", elementId: null, from: null, to: null, label: text, parts: [label] });
  }
  return elements;
}

/**
 * Makes the elements clickable (BR19). Thin lines (edges, messages, life lines) get a wider,
 * invisible copy for the pointer. Returns the map from clickable SVG element to diagram element.
 */
export function makeSelectable(diagram: RenderedDiagram): Map<Element, DiagramElement> {
  const hits = new Map<Element, DiagramElement>();
  for (const element of diagram.elements) {
    for (const part of element.parts) {
      part.classList.add(SELECTABLE_CLASS);
      hits.set(part, element);
      if (part.tagName === "path" || part.tagName === "line") {
        const hit = part.cloneNode(false) as SVGElement;
        for (const name of ["id", "class", "style", "marker-start", "marker-end", "data-et", "data-id"]) {
          hit.removeAttribute(name);
        }
        hit.classList.add(HIT_CLASS, SELECTABLE_CLASS);
        hit.style.setProperty("stroke", "transparent", "important");
        hit.style.setProperty("stroke-width", "14px", "important");
        hit.style.setProperty("fill", "none", "important");
        hit.style.setProperty("pointer-events", "stroke", "important");
        part.after(hit);
        hits.set(hit, element);
      }
    }
  }
  return hits;
}

/** The diagram element under a clicked node: the nearest clickable ancestor (BR19). */
export function elementAt(hits: Map<Element, DiagramElement>, target: Element | null): DiagramElement | null {
  for (let node: Element | null = target; node; node = node.parentElement) {
    const element = hits.get(node);
    if (element) return element;
    if (node.tagName.toLowerCase() === "svg") return null;
  }
  return null;
}

/** BR20: the anchor for one diagram element. */
export function diagramAnchorFor(diagram: RenderedDiagram, element: DiagramElement): DiagramAnchor {
  return {
    type: "diagram",
    diagramType: diagram.diagramType,
    elementKind: element.kind,
    elementId: element.elementId,
    from: element.from,
    to: element.to,
    label: element.label,
    startLine: diagram.startLine,
    endLine: diagram.endLine,
    state: "attached",
  };
}

function sameKey(anchor: DiagramAnchor, element: DiagramElement): boolean {
  if (element.kind !== anchor.elementKind) return false;
  switch (element.kind) {
    case "node":
    case "participant":
      return element.elementId === anchor.elementId;
    case "edge":
    case "message":
      return element.from === anchor.from && element.to === anchor.to;
    case "note":
    case "labelled":
      return element.label === normalizeLabel(anchor.label);
  }
}

/**
 * BR21: finds the anchored element again. (a) same diagram type, kind and key;
 * (b) prefer the same label; (c) then the diagram nearest the stored line range; (d) null if none.
 */
export function locateElement(
  diagrams: readonly RenderedDiagram[],
  anchor: DiagramAnchor,
): { diagram: RenderedDiagram; element: DiagramElement } | null {
  const label = normalizeLabel(anchor.label);
  let best: { diagram: RenderedDiagram; element: DiagramElement; score: number; distance: number } | null = null;
  for (const diagram of diagrams) {
    if (diagram.diagramType !== anchor.diagramType) continue;
    const distance = Math.abs(diagram.startLine - anchor.startLine);
    for (const element of diagram.elements) {
      if (!sameKey(anchor, element)) continue;
      const score = element.label === label ? 1 : 0;
      if (!best || score > best.score || (score === best.score && distance < best.distance)) {
        best = { diagram, element, score, distance };
      }
    }
  }
  return best ? { diagram: best.diagram, element: best.element } : null;
}

/** A short human-readable name of a diagram element, for thread cards. */
export function describeDiagramAnchor(anchor: DiagramAnchor): string {
  const label = anchor.label ? ` "${anchor.label}"` : "";
  switch (anchor.elementKind) {
    case "node":
    case "participant":
      return `${anchor.elementKind} ${anchor.elementId}${label}`;
    case "edge":
    case "message":
      return `${anchor.elementKind} ${anchor.from} → ${anchor.to}${label}`;
    case "note":
    case "labelled":
      return `${anchor.elementKind}${label}`;
  }
}
