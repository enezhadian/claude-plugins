// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildTextModel, describeRange, locate, offsetsToRange, type TextModel } from "../src/page/anchor.ts";
import { createPlanRenderer } from "../src/page/render.ts";
import type { TextAnchor as Anchor } from "../src/shared/schema.ts";

const md = createPlanRenderer();

function modelFor(markdown: string): TextModel {
  const root = document.createElement("article");
  root.innerHTML = md.render(markdown);
  document.body.replaceChildren(root);
  return buildTextModel(root);
}

/** A DOM range over the first occurrence of `text` in the model. */
function rangeOf(model: TextModel, text: string): Range {
  const start = model.text.indexOf(text);
  if (start < 0) throw new Error(`"${text}" not found`);
  return offsetsToRange(model, start, start + text.length);
}

describe("anchor creation", () => {
  it("BR2: stores exact text, up to 32 characters of context and the line range", () => {
    const model = modelFor(
      "# Title\n\nThe quick brown fox jumps over the lazy dog and keeps running far away from here.\n",
    );
    const described = describeRange(model, rangeOf(model, "lazy dog"))!;
    expect(described.anchor.exact).toBe("lazy dog");
    expect(described.anchor.prefix).toBe("The quick brown fox jumps over the ".slice(-32));
    expect(described.anchor.prefix.length).toBeLessThanOrEqual(32);
    expect(described.anchor.suffix).toBe(" and keeps running far away from".slice(0, 32));
    expect(described.anchor).toMatchObject({ startLine: 3, endLine: 3, state: "attached" });
  });

  it("BR2: a selection across blocks covers the line range of all blocks", () => {
    const model = modelFor("First paragraph.\n\nSecond paragraph.\n");
    const start = model.text.indexOf("paragraph.");
    const end = model.text.indexOf("Second") + "Second".length;
    const described = describeRange(model, offsetsToRange(model, start, end))!;
    expect(described.anchor).toMatchObject({ startLine: 1, endLine: 3 });
  });

  it("BR1: rejects a selection of only whitespace and trims whitespace at the ends", () => {
    const model = modelFor("Alpha beta\n\nGamma\n");
    const gap = model.text.indexOf("\n");
    expect(describeRange(model, offsetsToRange(model, gap, gap + 1))).toBeNull();
    const start = model.text.indexOf(" beta");
    expect(describeRange(model, offsetsToRange(model, start, start + 5))!.anchor.exact).toBe("beta");
  });

  it("BR1: rejects a selection outside the plan", () => {
    const model = modelFor("Inside.\n");
    const outside = document.createElement("p");
    outside.textContent = "Outside";
    document.body.append(outside);
    const range = document.createRange();
    range.selectNodeContents(outside);
    expect(describeRange(model, range)).toBeNull();
  });

  it("BR3: a rendered formula counts as its LaTeX source, and a partial selection takes the whole formula", () => {
    const model = modelFor("Energy $E = mc^2$ is famous.\n");
    expect(model.text).toContain("Energy E = mc^2 is famous.");
    const katexElement = model.root.querySelector(".katex-html")!;
    const range = document.createRange();
    range.setStart(model.root.querySelector("p")!.firstChild!, 2); // inside "Energy"
    range.setEnd(katexElement, 1); // inside the formula
    const described = describeRange(model, range)!;
    expect(described.anchor.exact).toBe("ergy E = mc^2");
  });
});

describe("re-anchoring (BR4)", () => {
  function anchorFor(markdown: string, text: string): Anchor {
    const model = modelFor(markdown);
    return describeRange(model, rangeOf(model, text))!.anchor;
  }

  it("finds the anchor after text is added before it, and updates the line range", () => {
    const anchor = anchorFor("Intro.\n\nTarget sentence here.\n", "Target sentence");
    const model = modelFor("Intro.\n\nNew paragraph.\n\nTarget sentence here.\n");
    const found = locate(model, anchor)!;
    expect(model.text.slice(found.start, found.end)).toBe("Target sentence");
    expect(found.startLine).toBe(5);
  });

  it("(b) picks the match whose prefix and suffix agree best", () => {
    const markdown = "Use the cache for reads.\n\nUse the cache for writes.\n";
    const anchor = anchorFor(markdown, "the cache");
    const second: Anchor = { ...anchor, prefix: "reads.\n\nUse ", suffix: " for writes.", startLine: 1, endLine: 1 };
    const found = locate(modelFor(markdown), second)!;
    expect(found.startLine).toBe(3);
  });

  it("(c) on a tie, picks the match nearest the stored line range", () => {
    const markdown = "Item.\n\nItem.\n\nItem.\n";
    const anchor: Anchor = { exact: "Item.", prefix: "", suffix: "", startLine: 4, endLine: 4, state: "attached" };
    expect(locate(modelFor(markdown), anchor)!.startLine).toBe(3);
  });

  it("ignores whitespace differences, such as a new line break inside a paragraph", () => {
    const anchor = anchorFor("One two three four.\n", "two three");
    const found = locate(modelFor("One two\nthree four.\n"), anchor);
    expect(found).not.toBeNull();
  });

  it("(d) returns null when the text is gone", () => {
    const anchor = anchorFor("Old wording.\n", "Old wording");
    expect(locate(modelFor("New text.\n"), anchor)).toBeNull();
  });

  it("finds an anchor on a formula by its LaTeX source", () => {
    const anchor = anchorFor("See $x^2$ now.\n", "x^2");
    const model = modelFor("Intro.\n\nSee $x^2$ now.\n");
    const found = locate(model, anchor)!;
    expect(found.startLine).toBe(3);
    const range = offsetsToRange(model, found.start, found.end);
    expect(range.cloneContents().querySelector(".katex")).not.toBeNull();
  });
});
