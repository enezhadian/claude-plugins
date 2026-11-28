// @vitest-environment jsdom
// Diagram element tests (BR19–BR21, table 5.1). Mermaid renders in jsdom when
// the tests stub SVG text measurement, which jsdom does not implement.
import { beforeAll, describe, expect, it } from "vitest";
import {
  diagramAnchorFor,
  elementAt,
  locateElement,
  makeSelectable,
  type DiagramElement,
  type RenderedDiagram,
} from "../src/page/diagram.ts";
import { buildTextModel, describeRange } from "../src/page/anchor.ts";
import { createPlanRenderer, renderDiagrams, type DiagramRenderer } from "../src/page/render.ts";
import { DiagramAnchorSchema, type DiagramAnchor } from "../src/shared/schema.ts";

let renderer: DiagramRenderer;
const md = createPlanRenderer();

beforeAll(async () => {
  const proto = window.SVGElement.prototype as unknown as Record<string, unknown>;
  proto.getBBox = () => ({ x: 0, y: 0, width: 80, height: 20 });
  proto.getComputedTextLength = () => 80;
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
  renderer = {
    render: (id, source) => mermaid.render(id, source),
    getDiagramFromText: (source) => mermaid.mermaidAPI.getDiagramFromText(source),
  };
});

async function renderPlan(markdown: string): Promise<{ root: HTMLElement; diagrams: RenderedDiagram[] }> {
  const root = document.createElement("article");
  root.innerHTML = md.render(markdown);
  document.body.replaceChildren(root);
  const diagrams = await renderDiagrams(root, renderer);
  return { root, diagrams };
}

function fence(source: string): string {
  return "```mermaid\n" + source + "\n```\n";
}

function summary(elements: DiagramElement[]): string[] {
  return elements.map((e) =>
    [e.kind, e.elementId ?? "", e.from ?? "", e.to ?? "", e.label].join("|"),
  );
}

describe("element detection (table 5.1)", () => {
  it("flowchart: nodes, subgraphs and edges, with IDs that contain _ and -", async () => {
    const { diagrams } = await renderPlan(
      fence(
        "flowchart LR\n  subgraph grp_1 [Group one]\n  a_b-c[Text model] --> SC[Stats]\n  end\n  SC -- updates --> SP[Panel]\n  SC --> SP",
      ),
    );
    expect(diagrams[0]!.diagramType).toMatch(/^flowchart/);
    expect(summary(diagrams[0]!.elements)).toEqual([
      "node|grp_1|||Group one",
      "node|a_b-c|||Text model",
      "node|SC|||Stats",
      "node|SP|||Panel",
      "edge||a_b-c|SC|",
      "edge||SC|SP|updates",
      "edge||SC|SP|",
    ]);
    const labelled = diagrams[0]!.elements[5]!;
    expect(labelled.parts.map((p) => p.tagName.toLowerCase())).toEqual(["path", "g"]);
  });

  it("sequence diagram: participants, messages and notes", async () => {
    const { diagrams } = await renderPlan(
      fence(
        "sequenceDiagram\n  actor U as User\n  participant P as Page\n  U->>P: resolve\n  P->>P: self\n  Note over P: hi there\n  P-->>U: done",
      ),
    );
    expect(diagrams[0]!.diagramType).toBe("sequence");
    expect(summary(diagrams[0]!.elements).sort()).toEqual(
      [
        "participant|P|||Page",
        "participant|U|||User",
        "message||U|P|resolve",
        "message||P|P|self",
        "message||P|U|done",
        "note||||hi there",
      ].sort(),
    );
  });

  it("class diagram: classes and relations", async () => {
    const { diagrams } = await renderPlan(fence("classDiagram\n  Animal <|-- Duck : inherits\n  class Duck { +swim() }"));
    expect(summary(diagrams[0]!.elements)).toEqual([
      "node|Animal|||Animal",
      "node|Duck|||Duck",
      "edge||Animal|Duck|inherits",
    ]);
  });

  it("state diagram: states and transitions", async () => {
    const { diagrams } = await renderPlan(fence("stateDiagram-v2\n  [*] --> Idle\n  Idle --> Busy : start\n  Busy --> Idle"));
    const elements = summary(diagrams[0]!.elements);
    expect(elements).toContain("node|Idle|||Idle");
    expect(elements).toContain("node|Busy|||Busy");
    expect(elements).toContain("edge||Idle|Busy|start");
    expect(elements).toContain("edge||Busy|Idle|");
  });

  it("entity relationship diagram: entities and relationships by entity name", async () => {
    const { diagrams } = await renderPlan(fence("erDiagram\n  THREAD ||--|{ MESSAGE : contains"));
    expect(diagrams[0]!.diagramType).toBe("er");
    expect(summary(diagrams[0]!.elements)).toEqual([
      "node|THREAD|||THREAD",
      "node|MESSAGE|||MESSAGE",
      "edge||THREAD|MESSAGE|contains",
    ]);
  });

  it("other diagram types: every element with a text label", async () => {
    const { diagrams } = await renderPlan(fence("gantt\n  title Plan\n  section A\n  Task one :a1, 2026-01-01, 3d"));
    expect(diagrams[0]!.diagramType).toBe("gantt");
    const labels = diagrams[0]!.elements.map((e) => e.label);
    expect(diagrams[0]!.elements.every((e) => e.kind === "labelled")).toBe(true);
    expect(labels).toContain("Task one");
    expect(labels).toContain("Plan");
  });
});

describe("selection (BR19, BR20)", () => {
  it("a click on an edge, its wide hit line or its label selects the edge; a click on node text selects the node", async () => {
    const { diagrams } = await renderPlan(fence("flowchart LR\n  A[Start] -- go --> B[End]"));
    const diagram = diagrams[0]!;
    const hits = makeSelectable(diagram);
    const edge = diagram.elements.find((e) => e.kind === "edge")!;
    const node = diagram.elements.find((e) => e.elementId === "A")!;
    const path = edge.parts[0]!;
    const hitLine = path.nextElementSibling!;
    expect(hitLine.classList.contains("do-hit")).toBe(true);
    expect(elementAt(hits, path)).toBe(edge);
    expect(elementAt(hits, hitLine)).toBe(edge);
    expect(elementAt(hits, edge.parts[1]!.querySelector("*"))).toBe(edge);
    const nodeText = Array.from(node.parts[0]!.querySelectorAll("*")).find((e) => e.textContent === "Start")!;
    expect(elementAt(hits, nodeText)).toBe(node);
    expect(elementAt(hits, diagram.block.querySelector("svg"))).toBeNull();
  });

  it("builds a valid diagram anchor with the line range of the Mermaid code block", async () => {
    const { diagrams } = await renderPlan("# Title\n\n" + fence("flowchart LR\n  A --> B"));
    const edge = diagrams[0]!.elements.find((e) => e.kind === "edge")!;
    const anchor = diagramAnchorFor(diagrams[0]!, edge);
    expect(anchor).toMatchObject({ type: "diagram", elementKind: "edge", from: "A", to: "B", startLine: 3, endLine: 6 });
    expect(DiagramAnchorSchema.safeParse(anchor).success).toBe(true);
  });

  it("BR1: a text selection inside a diagram is not a text anchor", async () => {
    const { root } = await renderPlan("Before.\n\n" + fence("flowchart LR\n  A[Start] --> B[End]"));
    const model = buildTextModel(root);
    const range = document.createRange();
    range.selectNodeContents(root.querySelector(".mermaid-block svg")!);
    expect(describeRange(model, range)).toBeNull();
  });
});

describe("re-anchoring (BR21)", () => {
  async function anchorIn(source: string, pick: (e: DiagramElement) => boolean): Promise<DiagramAnchor> {
    const { diagrams } = await renderPlan(fence(source));
    return diagramAnchorFor(diagrams[0]!, diagrams[0]!.elements.find(pick)!);
  }

  it("(a) finds the same edge after other nodes are added and its label changes", async () => {
    const anchor = await anchorIn("flowchart LR\n  A --> B", (e) => e.kind === "edge");
    const { diagrams } = await renderPlan("Intro.\n\n" + fence("flowchart LR\n  X --> A\n  A -- new label --> B"));
    const found = locateElement(diagrams, anchor)!;
    expect(found.element).toMatchObject({ kind: "edge", from: "A", to: "B", label: "new label" });
    expect(found.diagram.startLine).toBe(3);
  });

  it("(b) prefers the element with the same label", async () => {
    const anchor = await anchorIn("flowchart LR\n  A -- two --> B", (e) => e.kind === "edge");
    const { diagrams } = await renderPlan(fence("flowchart LR\n  A -- one --> B\n  A -- two --> B"));
    expect(locateElement(diagrams, anchor)!.element.label).toBe("two");
  });

  it("(c) picks the diagram nearest the stored line range", async () => {
    const { diagrams } = await renderPlan(fence("flowchart LR\n  A --> B") + "\nText.\n\n" + fence("flowchart LR\n  A --> B"));
    const anchor = diagramAnchorFor(diagrams[1]!, diagrams[1]!.elements.find((e) => e.elementId === "A")!);
    expect(locateElement(diagrams, anchor)!.diagram).toBe(diagrams[1]);
  });

  it("(d) returns null when the element is gone or the diagram type differs", async () => {
    const anchor = await anchorIn("flowchart LR\n  A --> B", (e) => e.elementId === "B");
    const renamed = await renderPlan(fence("flowchart LR\n  A --> C"));
    expect(locateElement(renamed.diagrams, anchor)).toBeNull();
    const otherType = await renderPlan(fence("classDiagram\n  B <|-- A"));
    expect(locateElement(otherType.diagrams, anchor)).toBeNull();
  });

  it("finds a sequence message by sender and receiver", async () => {
    const anchor = await anchorIn("sequenceDiagram\n  U->>P: resolve", (e) => e.kind === "message");
    const { diagrams } = await renderPlan(fence("sequenceDiagram\n  P->>U: hello\n  U->>P: resolve it"));
    expect(locateElement(diagrams, anchor)!.element).toMatchObject({ from: "U", to: "P", label: "resolve it" });
  });
});

describe("diagram anchor schema (section 7.3)", () => {
  const base = { type: "diagram", diagramType: "flowchart-v2", label: "", startLine: 1, endLine: 2, state: "attached" } as const;

  it("accepts the key fields that match the element kind", () => {
    expect(DiagramAnchorSchema.safeParse({ ...base, elementKind: "node", elementId: "A", from: null, to: null }).success).toBe(true);
    expect(DiagramAnchorSchema.safeParse({ ...base, elementKind: "edge", elementId: null, from: "A", to: "B" }).success).toBe(true);
  });

  it("rejects key fields that do not match the element kind, and an empty label for kind labelled", () => {
    expect(DiagramAnchorSchema.safeParse({ ...base, elementKind: "edge", elementId: "A", from: null, to: null }).success).toBe(false);
    expect(DiagramAnchorSchema.safeParse({ ...base, elementKind: "labelled", elementId: null, from: null, to: null }).success).toBe(false);
  });
});
