// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { anchorAt, buildTextModel, describeRange, locate, offsetsToRange } from "../src/page/anchor.ts";
import { blockKey, carryOver, decorateChanges, diffBlocks, leafBlocks, mapThroughWords, toggleGroup } from "../src/page/diff.ts";
import { classifyLink, locateLink, parseRoute, routeHash } from "../src/page/links.ts";
import { createPlanRenderer } from "../src/page/render.ts";
import type { TextAnchor } from "../src/shared/schema.ts";

const md = createPlanRenderer();

function rendered(markdown: string, attach = false): HTMLElement {
  const root = document.createElement("article");
  root.innerHTML = md.render(markdown);
  if (attach) document.body.replaceChildren(root);
  return root;
}

describe("leaf blocks", () => {
  it("BR12: finds paragraphs, headings, list items, tables, code and math as leaf blocks", () => {
    const root = rendered("# T\n\nPara.\n\n- one\n- two\n\n| a |\n|---|\n| b |\n\n```js\nx\n```\n\n$$\ny\n$$\n\n> quote\n");
    expect(leafBlocks(root).map((e) => e.tagName.toLowerCase() + (e.className ? `.${e.className}` : ""))).toEqual([
      "h1", "p", "li", "li", "table", "code.language-js", "div.math-block", "p",
    ]);
  });

  it("BR12: a loose list item is not a leaf block; its paragraphs are", () => {
    const root = rendered("- one\n\n  more\n\n- two\n");
    expect(leafBlocks(root).map((e) => e.tagName)).toEqual(["P", "P", "P"]);
  });
});

describe("block diff", () => {
  const key = (kind: string, text: string) => `${kind}\u0000${text}`;

  it("BR12: unchanged, added and removed blocks", () => {
    const ops = diffBlocks([key("p", "a"), key("p", "b")], [key("p", "a"), key("h1", "x"), key("p", "b")]);
    expect(ops).toEqual([
      { type: "unchanged", old: 0, new: 0 },
      { type: "added", new: 1 },
      { type: "unchanged", old: 1, new: 2 },
    ]);
  });

  it("BR12: pairs removed and added blocks in order while the kind is the same", () => {
    const ops = diffBlocks(
      [key("p", "a"), key("p", "b"), key("h2", "c"), key("p", "z")],
      [key("p", "a2"), key("p", "b2"), key("p", "c2"), key("p", "z")],
    );
    expect(ops).toEqual([
      { type: "changed", old: 0, new: 0 },
      { type: "changed", old: 1, new: 1 },
      { type: "removed", old: 2, before: 2 },
      { type: "added", new: 2 },
      { type: "unchanged", old: 3, new: 3 },
    ]);
  });

  it("BR12: whitespace differences do not make a change", () => {
    expect(blockKey(rendered("a  b\nc").querySelector("p")!)).toBe(blockKey(rendered("a b c").querySelector("p")!));
  });
});

describe("change display", () => {
  it("BR6–BR8: green inserted words, hidden deleted words behind a red mark, removed blocks as a line", () => {
    const root = rendered("# Title\n\nThe quick red fox.\n\nNew paragraph.\n");
    const old = rendered("# Title\n\nThe quick brown fox.\n\nGone paragraph here.\n\nLast.\n");
    const changes = decorateChanges(root, old);
    const p = root.querySelectorAll("p")[0]!;
    expect(p.classList.contains("do-changed")).toBe(true);
    const deletion = p.querySelector(".do-deletion")!;
    expect(deletion.querySelector("button.do-del-mark")).not.toBeNull();
    expect(deletion.querySelector("del.do-deleted")!.textContent).toBe("brown");
    expect(p.querySelector("ins.do-inserted")!.textContent).toBe("red");
    expect(p.innerHTML.indexOf("do-deletion")).toBeLessThan(p.innerHTML.indexOf("<ins"));
    const removed = root.querySelector(".do-removed")!;
    expect(removed.querySelector(".do-removed-content")!.textContent).toBe("Last.");
    expect(changes.runs).toHaveLength(1); // One run of consecutive changed blocks.
    expect(changes.blocks.map((b) => b.type)).toEqual(["changed", "changed", "removed"]);
    expect(buildTextModel(root).text).not.toContain("brown");
  });

  it("BR6, BR8: a click on a mark expands and collapses the deletion; the block marker expands its group", () => {
    const root = rendered("Keep this now.\n", true);
    const changes = decorateChanges(root, rendered("Keep this text now.\n"));
    const deletion = root.querySelector<HTMLElement>(".do-deletion")!;
    deletion.querySelector("button")!.click();
    expect(deletion.classList.contains("do-expanded")).toBe(true);
    deletion.querySelector("button")!.click();
    expect(deletion.classList.contains("do-expanded")).toBe(false);
    toggleGroup(root, changes.blocks[0]!.group!);
    expect(deletion.classList.contains("do-expanded")).toBe(true);
  });

  it("BR11: deleted text is never part of a current-text anchor, but has its own model", () => {
    const root = rendered("Keep this now.\n", true);
    decorateChanges(root, rendered("Keep this text now.\n\nRemoved.\n"));
    const model = buildTextModel(root);
    expect(model.text.trim()).toBe("Keep this now.");
    const range = document.createRange();
    const del = root.querySelector("del")!;
    range.selectNodeContents(del);
    expect(describeRange(model, range)).toBeNull();
    expect(describeRange(buildTextModel(del), range)!.anchor.exact).toBe("text");
    const removed = root.querySelector(".do-removed-content")!;
    range.selectNodeContents(removed);
    expect(describeRange(model, range)).toBeNull();
    expect(describeRange(buildTextModel(removed), range)!.anchor.exact).toBe("Removed.");
    expect(root.querySelector<HTMLElement>(".do-removed")!.dataset.atStart).toBe("1");
  });

  it("BR8a: a changed display formula or table shows Before and After, with no word marks", () => {
    for (const [now, before] of [
      ["$$\nx^2\n$$\n", "$$\nx^3\n$$\n"],
      ["| a |\n|---|\n| b |\n", "| a |\n|---|\n| c |\n"],
    ] as const) {
      const root = rendered(now);
      const changes = decorateChanges(root, rendered(before));
      expect(root.querySelector(".do-before .do-version-label")!.textContent).toBe("Before");
      expect(root.querySelector(".do-after")!.textContent).toBe("After");
      expect(root.querySelector("del, ins")).toBeNull();
      expect(changes.blocks[0]!.group).not.toBeNull();
    }
  });

  it("BR8a: a changed inline formula is replaced as one unit", () => {
    const root = rendered("Area $a^2$ here.\n");
    decorateChanges(root, rendered("Area $a^3$ here.\n"));
    expect(root.querySelector("del .katex")).not.toBeNull();
    expect(root.querySelector("ins > .katex")).not.toBeNull();
  });
});

describe("anchor carry-over", () => {
  it("BR22: maps positions through the word diff", () => {
    expect(mapThroughWords("a b c", "a b c", 2, "start")).toBe(2);
    expect(mapThroughWords("one two three", "one 2 three", 4, "start")).toBe(4);
    expect(mapThroughWords("one two three", "one 2 three", 7, "end")).toBe(5);
    expect(mapThroughWords("one three", "one new three", 4, "start")).toBe(8);
  });

  function anchorOf(root: HTMLElement, exact: string): TextAnchor {
    const model = buildTextModel(root);
    const start = model.text.indexOf(exact);
    return anchorAt(model, start, start + exact.length)!.anchor;
  }

  it("BR22: carries an anchor over to the text that replaced it", () => {
    const base = rendered("# T\n\nThe plan uses a cache for reads.\n\nOther.\n");
    const anchor = anchorOf(base, "a cache");
    const page = rendered("# T\n\nThe plan uses a database for reads.\n\nOther.\n", true);
    const model = buildTextModel(page);
    expect(locate(model, anchor)).toBeNull();
    const span = carryOver(base, model, anchor)!;
    expect(model.text.slice(span.start, span.end)).toBe("a database");
    expect(offsetsToRange(model, span.start, span.end).toString()).toBe("a database");
  });

  it("BR22: a fully rewritten paragraph keeps the thread on the new paragraph", () => {
    const base = rendered("Intro.\n\nOld words here.\n\nEnd.\n");
    const anchor = anchorOf(base, "Old words here.");
    const page = rendered("Intro.\n\nCompletely new sentence.\n\nEnd.\n", true);
    const model = buildTextModel(page);
    const span = carryOver(base, model, anchor)!;
    expect(model.text.slice(span.start, span.end)).toBe("Completely new sentence.");
  });

  it("BR22: anchored text that is deleted with no replacement detaches the thread", () => {
    const base = rendered("Intro.\n\nTo delete.\n\nEnd.\n");
    const anchor = anchorOf(base, "To delete.");
    const page = rendered("Intro.\n\nEnd.\n", true);
    expect(carryOver(base, buildTextModel(page), anchor)).toBeNull();
  });

  it("BR22: words deleted inside the anchor shorten it", () => {
    const base = rendered("A very long sentence here.\n");
    const anchor = anchorOf(base, "very long sentence");
    const page = rendered("A long sentence here.\n", true);
    const model = buildTextModel(page);
    const span = carryOver(base, model, anchor)!;
    expect(model.text.slice(span.start, span.end)).toBe("long sentence");
  });
});

describe("links", () => {
  it("BR5: classifies links", () => {
    expect(classifyLink("https://example.com", "docs/a.md")).toEqual({ kind: "external" });
    expect(classifyLink("mailto:x@y.z", "docs/a.md")).toEqual({ kind: "external" });
    expect(classifyLink("javascript:alert(1)", "docs/a.md")).toEqual({ kind: "unavailable" });
    expect(classifyLink("#3-domain-concepts", "docs/a.md")).toEqual({ kind: "fragment", id: "3-domain-concepts" });
    expect(classifyLink("OVERVIEW.md#3-domain", "docs/a.md")).toEqual({ kind: "file", path: "docs/OVERVIEW.md", fragment: "3-domain" });
    expect(classifyLink("../plans/p.md", "docs/a.md")).toEqual({ kind: "file", path: "plans/p.md", fragment: null });
    expect(classifyLink("../../outside.md", "docs/a.md")).toEqual({ kind: "unavailable" });
    expect(classifyLink("image.png", "docs/a.md")).toEqual({ kind: "unavailable" });
    expect(classifyLink("/docs/a.md", "docs/a.md")).toEqual({ kind: "unavailable" });
    expect(classifyLink("my%20file.md", "a.md")).toEqual({ kind: "file", path: "my file.md", fragment: null });
  });

  it("BR7: the URL fragment holds the path and the heading", () => {
    expect(parseRoute(routeHash("docs/my file.md", "2-a"))).toEqual({ path: "docs/my file.md", fragment: "2-a" });
    expect(parseRoute(routeHash("docs/a.md"))).toEqual({ path: "docs/a.md", fragment: null });
    expect(parseRoute("#heading")).toBeNull();
  });

  it("BR3: locates a block link by its source text, nearest to its stored lines", () => {
    const lines = ["# T", "", "Same.", "", "Other.", "", "Same."];
    expect(locateLink(lines, "Same.", 6)).toEqual({ start: 7, end: 7 });
    expect(locateLink(lines, "Same.", 2)).toEqual({ start: 3, end: 3 });
    expect(locateLink(lines, "Other.\n\nSame.", 1)).toEqual({ start: 5, end: 7 });
    expect(locateLink(lines, "Gone.", 3)).toBeNull();
  });

  it("BR6: headings get GitHub slug IDs", () => {
    const root = rendered("## 3. Domain concepts\n\n## 3. Domain concepts\n\n### `review` subcommand\n");
    expect([...root.querySelectorAll("h2, h3")].map((h) => h.id)).toEqual([
      "3-domain-concepts",
      "3-domain-concepts-1",
      "review-subcommand",
    ]);
  });
});
