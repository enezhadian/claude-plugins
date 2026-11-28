// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createPlanRenderer, renderDiagrams } from "../src/page/render.ts";

const md = createPlanRenderer();

function renderToElement(markdown: string): HTMLElement {
  const root = document.createElement("article");
  root.innerHTML = md.render(markdown);
  return root;
}

describe("plan rendering", () => {
  it("BR3: adds 1-based source line ranges to blocks", () => {
    const root = renderToElement("# Title\n\nFirst line\nsecond line\n\n- item\n");
    const heading = root.querySelector("h1")!;
    const paragraph = root.querySelector("p")!;
    const item = root.querySelector("li")!;
    expect([heading.dataset.lineStart, heading.dataset.lineEnd]).toEqual(["1", "1"]);
    expect([paragraph.dataset.lineStart, paragraph.dataset.lineEnd]).toEqual(["3", "4"]);
    expect(item.dataset.lineStart).toBe("6");
  });

  it("BR17: renders inline, display and fenced LaTeX math", () => {
    const root = renderToElement("Inline $a^2$ here.\n\n$$\nb^2\n$$\n\n```math\nc^2\n```\n");
    expect(root.querySelectorAll(".katex")).toHaveLength(3);
    const blocks = root.querySelectorAll(".math-block");
    expect(blocks).toHaveLength(2);
    expect((blocks[0] as HTMLElement).dataset.lineStart).toBe("3");
    expect((blocks[1] as HTMLElement).dataset.lineStart).toBe("7");
    expect(root.querySelector('annotation[encoding="application/x-tex"]')?.textContent).toBe("a^2");
  });

  it("BR18: shows source and error for invalid LaTeX, and renders the rest", () => {
    const root = renderToElement("Bad $\\frac{1$ inline.\n\n```math\n\\badcommand{\n```\n\nAfter.\n");
    const errors = root.querySelectorAll(".render-error");
    expect(errors).toHaveLength(2);
    expect(errors[0]!.textContent).toContain("\\frac{1");
    expect(errors[1]!.querySelector("pre")!.textContent).toContain("\\badcommand{");
    expect(errors[1]!.querySelector(".render-error-message")!.textContent).toMatch(/LaTeX error: .+/);
    expect(root.textContent).toContain("After.");
  });

  it("does not render raw HTML from the plan", () => {
    const root = renderToElement("<script>alert(1)</script>\n\n<b>x</b>\n");
    expect(root.querySelector("script, b")).toBeNull();
  });

  it("BR18: shows source and error for an invalid Mermaid diagram, and keeps valid diagrams", async () => {
    const root = renderToElement("```mermaid\ngraph TD; A-->B\n```\n\n```mermaid\nnot a diagram\n```\n\nAfter.\n");
    await renderDiagrams(root, {
      getDiagramFromText: async () => ({ db: {} }),
      render: async (_id, source) => {
        if (source.startsWith("not")) throw new Error("Parse error on line 1");
        return { svg: "<svg><text>A</text></svg>" };
      },
    });
    expect(root.querySelectorAll("svg")).toHaveLength(1);
    const error = root.querySelector(".render-error")!;
    expect(error.textContent).toContain("Mermaid error: Parse error on line 1");
    expect(error.querySelector("pre")!.textContent).toContain("not a diagram");
    expect((error as HTMLElement).dataset.lineStart).toBe("5");
    expect(root.textContent).toContain("After.");
  });
});
