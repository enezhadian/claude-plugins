// Markdown rendering for the review page (BR3, BR17, BR18).

import * as katexPluginModule from "@vscode/markdown-it-katex";
import katex from "katex";
import { slug } from "github-slugger";
import markdownIt, { type MarkdownIt, type Token } from "markdown-it";
import markdownItAnchor from "markdown-it-anchor";
import { detectElements, type MermaidParser, type RenderedDiagram } from "./diagram.ts";

type KatexPlugin = (md: MarkdownIt, options?: object) => MarkdownIt;

// The plugin is a CommonJS module. Bundlers and Node.js expose its default export differently.
const katexPlugin: KatexPlugin = (() => {
  const mod = katexPluginModule as unknown as { default?: unknown };
  const candidate = typeof mod.default === "function" ? mod.default : (mod.default as { default?: unknown })?.default;
  if (typeof candidate !== "function") throw new Error("Cannot load @vscode/markdown-it-katex.");
  return candidate as KatexPlugin;
})();

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** HTML that shows the source text and the parser error in place of a failed render (BR18). */
export function renderErrorHtml(kind: string, message: string, source: string, inline: boolean, attrs = ""): string {
  if (inline) {
    return (
      `<span class="render-error render-error-inline" title="${escapeHtml(`${kind}: ${message}`)}">` +
      `<code>${escapeHtml(source)}</code>` +
      `<span class="render-error-message">${escapeHtml(`${kind}: ${message}`)}</span></span>`
    );
  }
  return (
    `<div class="render-error"${attrs}>` +
    `<div class="render-error-message">${escapeHtml(`${kind}: ${message}`)}</div>` +
    `<pre><code>${escapeHtml(source)}</code></pre></div>\n`
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lineAttrs(token: Token): string {
  const start = token.attrGet("data-line-start");
  const end = token.attrGet("data-line-end");
  return start && end ? ` data-line-start="${start}" data-line-end="${end}"` : "";
}

function renderMath(source: string, displayMode: boolean): string {
  return katex.renderToString(source, { displayMode, throwOnError: true, output: "htmlAndMathml" });
}

function mathBlockHtml(source: string, token: Token): string {
  try {
    return `<div class="math-block"${lineAttrs(token)}>${renderMath(source, true)}</div>\n`;
  } catch (error) {
    return renderErrorHtml("LaTeX error", errorMessage(error), source, false, lineAttrs(token));
  }
}

/** Renderer for plan Markdown. Adds source line ranges to block elements (BR3). */
export function createPlanRenderer(): MarkdownIt {
  const md = markdownIt({ html: false, linkify: false, typographer: false });

  // Parsing of `$…$` and `$$…$$` comes from the plugin (BR17). Rendering is replaced below for BR18.
  md.use(katexPlugin, { katex, throwOnError: true });

  md.core.ruler.push("do_source_lines", (state) => {
    for (const token of state.tokens) {
      if (token.block && token.map && token.nesting !== -1) {
        const [start, end] = token.map;
        token.attrSet("data-line-start", String(start + 1));
        token.attrSet("data-line-end", String(Math.max(start + 1, end)));
      }
    }
  });

  md.renderer.rules.math_inline = (tokens, idx) => {
    const content = tokens[idx]!.content;
    const hasBackticks = content.length > 2 && content.startsWith("`") && content.endsWith("`");
    const source = hasBackticks ? content.slice(1, -1) : content;
    const displayMode = /\\begin\{(align|equation|gather|cd|alignat)\}/i.test(source);
    try {
      return renderMath(source, displayMode);
    } catch (error) {
      return renderErrorHtml("LaTeX error", errorMessage(error), source, true);
    }
  };
  const mathBlock: NonNullable<typeof md.renderer.rules.math_block> = (tokens, idx) =>
    mathBlockHtml(tokens[idx]!.content, tokens[idx]!);
  md.renderer.rules.math_block = mathBlock;
  md.renderer.rules.math_inline_block = mathBlock;

  const defaultFence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!;
    const language = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (language === "math") return mathBlockHtml(token.content, token);
    if (language === "mermaid") {
      return `<div class="mermaid-block"${lineAttrs(token)}><pre class="mermaid-source">${escapeHtml(token.content)}</pre></div>\n`;
    }
    return defaultFence(tokens, idx, options, env, self);
  };

  // BR6: heading IDs by the slug rules of GitHub. Duplicates get the suffix -1, -2, … as on GitHub.
  md.use(markdownItAnchor, { slugify: (text: string) => slug(text), tabIndex: false });

  openLinksInNewTab(md);
  return md;
}

/** Renderer for comment message bodies. */
export function createMessageRenderer(): MarkdownIt {
  const md = markdownIt({ html: false, linkify: true, typographer: false });
  openLinksInNewTab(md);
  return md;
}

function openLinksInNewTab(md: MarkdownIt): void {
  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    tokens[idx]!.attrSet("target", "_blank");
    tokens[idx]!.attrSet("rel", "noopener noreferrer");
    return self.renderToken(tokens, idx, options);
  };
}

export interface DiagramRenderer extends MermaidParser {
  render: (id: string, source: string) => Promise<{ svg: string; diagramType?: string }>;
}

/**
 * Renders every Mermaid block in `root` and finds its diagram elements (table 5.1).
 * A failed diagram shows its source and the error (BR18). A failure to find elements
 * only makes that diagram's elements not selectable.
 */
export async function renderDiagrams(root: Element, renderer: DiagramRenderer): Promise<RenderedDiagram[]> {
  const diagrams: RenderedDiagram[] = [];
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".mermaid-block"));
  for (const [index, block] of blocks.entries()) {
    const source = block.querySelector(".mermaid-source")?.textContent ?? "";
    block.dataset.source = source; // The block diff compares diagrams by source (BR12).
    const id = `do-mermaid-${index}`;
    let result: { svg: string; diagramType?: string };
    try {
      result = await renderer.render(id, source);
      block.innerHTML = result.svg;
    } catch (error) {
      root.ownerDocument.getElementById(id)?.remove();
      root.ownerDocument.getElementById(`d${id}`)?.remove();
      const attrs = ` data-line-start="${block.dataset.lineStart ?? ""}" data-line-end="${block.dataset.lineEnd ?? ""}"`;
      block.outerHTML = renderErrorHtml("Mermaid error", errorMessage(error), source, false, attrs);
      continue;
    }
    const diagramType = result.diagramType ?? "unknown";
    block.dataset.diagramType = diagramType;
    const svg = block.querySelector("svg");
    let elements: RenderedDiagram["elements"] = [];
    if (svg) {
      try {
        elements = await detectElements(svg, diagramType, source, renderer);
      } catch (error) {
        console.warn(`do: cannot find the elements of Mermaid diagram ${index + 1}:`, error);
      }
    }
    diagrams.push({
      block,
      diagramType,
      startLine: Number(block.dataset.lineStart ?? "1"),
      endLine: Number(block.dataset.lineEnd ?? block.dataset.lineStart ?? "1"),
      elements,
    });
  }
  return diagrams;
}

let staticDiagramCount = 0;

/**
 * Renders the Mermaid blocks in `root` that are only for display (earlier versions, history):
 * no element detection, so their elements are not selectable.
 */
export async function renderStaticDiagrams(
  root: Element,
  render: DiagramRenderer["render"],
): Promise<void> {
  for (const block of root.querySelectorAll<HTMLElement>(".mermaid-block")) {
    if (block.querySelector("svg")) continue;
    const source = block.dataset.source ?? block.querySelector(".mermaid-source")?.textContent ?? "";
    block.dataset.source = source;
    const id = `do-mermaid-static-${staticDiagramCount++}`;
    try {
      block.innerHTML = (await render(id, source)).svg;
    } catch (error) {
      root.ownerDocument.getElementById(id)?.remove();
      root.ownerDocument.getElementById(`d${id}`)?.remove();
      block.innerHTML = renderErrorHtml("Mermaid error", errorMessage(error), source, false);
    }
  }
}
