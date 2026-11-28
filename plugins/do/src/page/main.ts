// Review page.

import "katex/dist/katex.min.css";
import "./style.css";

import { isPending } from "../shared/pending.ts";
import {
  isDiagramAnchor,
  type Anchor,
  type FileResponse,
  type ReviewState,
  type SessionFile,
  type SessionResponse,
  type TextAnchor,
  type Thread,
} from "../shared/schema.ts";
import { anchorAt, buildTextModel, describeRange, locate, offsetsToRange, type TextModel } from "./anchor.ts";
import { ApiError, api } from "./api.ts";
import {
  describeDiagramAnchor,
  diagramAnchorFor,
  elementAt,
  locateElement,
  makeSelectable,
  type DiagramElement,
  type RenderedDiagram,
} from "./diagram.ts";
import {
  DELETED_TEXT,
  carryOver,
  decorateChanges,
  deletionWrapper,
  leafBlocks,
  markTarget,
  toggleGroup,
  type BlockChange,
  type DecorateOptions,
} from "./diff.ts";
import { classifyLink, locateLink, parseRoute, routeHash } from "./links.ts";
import { createMessageRenderer, createPlanRenderer, renderDiagrams, renderStaticDiagrams } from "./render.ts";

/** Where a thread is in the rendered plan: a text range or one diagram element. */
type Location =
  | { kind: "plan" }
  | { kind: "text"; range: Range }
  | { kind: "diagram"; diagram: RenderedDiagram; element: DiagramElement }
  /** A deleted-text anchor, found in the deleted text of the current diff (BR12). */
  | { kind: "deleted"; range: Range; container: Element }
  /** A deleted-text anchor whose text is not in the current diff (BR12). */
  | { kind: "gone" };

interface Draft {
  anchor: Anchor;
  location: Location;
}

const state = {
  session: null as SessionResponse | null,
  /** The open file (BR7). */
  file: null as FileResponse | null,
  /** Path of the open file, relative to the project directory. */
  path: "",
  viewOnly: false,
  /** Version of the file list of the review target, from the first review state event. */
  fileListVersion: null as string | null,
  /** First element of each change in the open file (BR9). */
  changes: [] as Element[],
  changeIndex: -1,
  /** Changed, added and removed blocks, with their change markers (BR6). */
  blockChanges: [] as BlockChange[],
  /** Linked blocks of each open thread, and the count of block links that are out of date (BR3). */
  links: new Map<string, { blocks: Element[]; stale: number }>(),
  /** The block whose link badge was clicked last (BR4). */
  activeBlock: null as Element | null,
  threads: [] as Thread[],
  /** Locations of attached threads. */
  locations: new Map<string, Location>(),
  model: null as TextModel | null,
  diagrams: [] as RenderedDiagram[],
  /** Clickable SVG element → diagram element (BR19). */
  hits: new Map<Element, DiagramElement>(),
  diagramOf: new Map<DiagramElement, RenderedDiagram>(),
  /** The diagram element the user clicked, before a comment is written. */
  selected: null as { diagram: RenderedDiagram; element: DiagramElement } | null,
  draft: null as Draft | null,
  activeId: null as string | null,
  /** Review state of the content that the page shows (plan BR4). */
  version: "",
  commentChanges: 0,
  /** True while the event stream is lost for more than 5 seconds (plan BR9). */
  lost: false,
  busy: false,
  /** True after Submit or Close. */
  submitted: false,
};

const messageRenderer = createMessageRenderer();
const planRenderer = createPlanRenderer();

function $<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const ui = {
  plan: $<HTMLElement>("plan"),
  planName: $<HTMLElement>("plan-name"),
  submit: $<HTMLButtonElement>("submit"),
  closeReview: $<HTMLButtonElement>("close-review"),
  changedBanner: $<HTMLElement>("changed-banner"),
  reload: $<HTMLButtonElement>("reload"),
  lostBanner: $<HTMLElement>("lost-banner"),
  doneTitle: $<HTMLElement>("done-title"),
  banner: $<HTMLElement>("banner"),
  bannerText: $<HTMLElement>("banner-text"),
  bannerClose: $<HTMLButtonElement>("banner-close"),
  commentButton: $<HTMLButtonElement>("comment-button"),
  newComment: $<HTMLElement>("new-comment"),
  newCommentQuote: $<HTMLElement>("new-comment-quote"),
  newCommentBody: $<HTMLTextAreaElement>("new-comment-body"),
  newCommentSave: $<HTMLButtonElement>("new-comment-save"),
  newCommentCancel: $<HTMLButtonElement>("new-comment-cancel"),
  threads: $<HTMLElement>("threads"),
  threadsEmpty: $<HTMLElement>("threads-empty"),
  detachedSection: $<HTMLElement>("detached-section"),
  detached: $<HTMLElement>("detached"),
  done: $<HTMLElement>("done"),
  doneText: $<HTMLElement>("done-text"),
  closeTab: $<HTMLButtonElement>("close-tab"),
  submitDialog: $<HTMLElement>("submit-dialog"),
  submitSummary: $<HTMLElement>("submit-summary"),
  submitComment: $<HTMLTextAreaElement>("submit-comment"),
  submitCancel: $<HTMLButtonElement>("submit-cancel"),
  submitConfirm: $<HTMLButtonElement>("submit-confirm"),
  submitImplement: $<HTMLButtonElement>("submit-implement"),
  submitDiscuss: $<HTMLButtonElement>("submit-discuss"),
  closeTabHint: $<HTMLElement>("close-tab-hint"),
  layout: $<HTMLElement>("layout"),
  files: $<HTMLElement>("files"),
  sidebar: $<HTMLElement>("sidebar"),
  changeNav: $<HTMLElement>("change-nav"),
  changeCount: $<HTMLElement>("change-count"),
  prevChange: $<HTMLButtonElement>("prev-change"),
  nextChange: $<HTMLButtonElement>("next-change"),
  changedText: $<HTMLElement>("changed-text"),
  viewOnlyBanner: $<HTMLElement>("view-only-banner"),
  viewOnlyText: $<HTMLElement>("view-only-text"),
  approveFile: $<HTMLButtonElement>("approve-file"),
};

// ---------- Errors and busy state ----------

function showError(error: unknown): void {
  ui.bannerText.textContent = error instanceof Error ? error.message : String(error);
  ui.banner.hidden = false;
}

ui.bannerClose.addEventListener("click", () => {
  ui.banner.hidden = true;
});

async function run(action: () => Promise<void>): Promise<void> {
  if (state.busy || state.submitted || state.lost) return;
  state.busy = true;
  document.body.classList.add("busy");
  try {
    await action();
  } catch (error) {
    showError(error);
  } finally {
    state.busy = false;
    document.body.classList.remove("busy");
    refreshSubmitButton();
  }
}

function replaceThread(updated: Thread): void {
  state.threads = state.threads.map((t) => (t.id === updated.id ? updated : t));
}

// ---------- Mermaid ----------

type Mermaid = (typeof import("mermaid"))["default"];
let mermaidPromise: Promise<Mermaid> | null = null;

function getMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => {
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    return mermaid;
  });
  return mermaidPromise;
}

/** Renders the display-only Mermaid diagrams in `root` (earlier versions, history). */
async function renderDisplayDiagrams(root: Element): Promise<void> {
  if (!root.querySelector(".mermaid-block")) return;
  const mermaid = await getMermaid();
  await renderStaticDiagrams(root, (id, source) => mermaid.render(id, source));
}

/** Renders Markdown into an element that is not in the page. Diagrams stay as source. */
function renderDetached(markdown: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = planRenderer.render(markdown);
  return root;
}

// ---------- Links and navigation (BR5–BR8) ----------

function navigate(path: string, fragment: string | null = null): void {
  if (path === state.path) {
    if (fragment) scrollToHeading(fragment);
    return;
  }
  if (hasUnsentText() && !window.confirm("Text that you did not send yet will be lost. Open the other file?")) return;
  window.location.hash = routeHash(path, fragment);
}

// BR7: Back, Forward and links change the URL fragment. The page then loads that file.
window.addEventListener("hashchange", () => {
  const route = parseRoute(window.location.hash);
  if (route && route.path === state.path) {
    if (route.fragment) scrollToHeading(route.fragment);
    return;
  }
  window.location.reload();
});

function scrollToHeading(id: string): void {
  document.getElementById(id)?.scrollIntoView({ block: "start" });
}

/** BR5: links to Markdown files open in the page; other relative links are not available. */
function prepareLinks(root: Element, currentPath: string): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const target = classifyLink(link.getAttribute("href") ?? "", currentPath);
    if (target.kind === "external") continue;
    if (target.kind === "unavailable") {
      const span = element("span", "link-unavailable");
      span.title = "Not available in the review page";
      span.append(...link.childNodes);
      link.replaceWith(span);
      continue;
    }
    link.removeAttribute("target");
    link.removeAttribute("rel");
    if (target.kind === "fragment") {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        scrollToHeading(target.id);
      });
    } else {
      link.setAttribute("href", routeHash(target.path, target.fragment));
      link.addEventListener("click", (event) => {
        event.preventDefault();
        navigate(target.path, target.fragment);
      });
    }
  }
}

function fileBadges(file: SessionFile): HTMLElement[] {
  const badges: HTMLElement[] = [];
  if (file.role === "review") {
    if (file.reviewVersion === null) badges.push(element("span", "file-badge file-badge-new", "new"));
    else if (file.reviewVersion !== file.version) badges.push(element("span", "file-badge file-badge-changed", "changed"));
    if (file.status === "approved") {
      const approved = element("span", "file-badge file-badge-approved", "approved");
      approved.title = "This plan is approved.";
      badges.push(approved);
    }
    if (file.openThreads > 0) {
      const count = element("span", "file-badge", String(file.openThreads));
      count.title = `${file.openThreads} open comment thread(s)`;
      badges.push(count);
    }
  }
  return badges;
}

function fileEntry(file: SessionFile, label: string, depth: number): HTMLElement {
  const button = element("button", "file-entry");
  button.type = "button";
  button.title = file.path;
  button.style.paddingLeft = `${8 + depth * 12}px`;
  if (file.path === state.path) button.setAttribute("aria-current", "page");
  button.append(element("span", "file-name", label), ...fileBadges(file));
  button.addEventListener("click", () => navigate(file.path));
  return button;
}

/** BR8: the navigation pane. */
function renderFiles(session: SessionResponse): void {
  const show = session.targetKind === "directory" || session.linkedFiles.length > 0;
  ui.files.hidden = !show;
  ui.layout.classList.toggle("with-files", show);
  if (!show) return;
  const items: HTMLElement[] = [];
  const base = session.targetKind === "directory" ? `${session.targetPath}/` : "";
  items.push(element("h2", "sidebar-heading", session.targetKind === "directory" ? session.targetPath : "File"));
  let lastDir: string[] = [];
  for (const file of session.files) {
    const parts = (base && file.path.startsWith(base) ? file.path.slice(base.length) : file.path).split("/");
    const dirs = base ? parts.slice(0, -1) : [];
    dirs.forEach((dir, depth) => {
      if (lastDir[depth] === dir) return;
      const label = element("div", "files-dir", `${dir}/`);
      label.style.paddingLeft = `${8 + depth * 12}px`;
      items.push(label);
    });
    lastDir = dirs;
    items.push(fileEntry(file, base ? parts.at(-1)! : file.path, dirs.length));
  }
  if (session.linkedFiles.length > 0) {
    items.push(element("h2", "sidebar-heading", "Linked files"));
    for (const file of session.linkedFiles) items.push(fileEntry(file, file.path, 0));
  }
  ui.files.replaceChildren(...items);
}

// ---------- Changes (BR11, BR14, BR16) ----------

const expandOptions: DecorateOptions = {
  onFirstExpand: (elements) => {
    for (const element of elements) void renderDisplayDiagrams(element);
  },
};

function refreshChangeNav(): void {
  ui.changeNav.hidden = state.changes.length === 0;
  ui.changeCount.textContent =
    state.changeIndex >= 0 ? `Change ${state.changeIndex + 1} of ${state.changes.length}` : `${state.changes.length} change(s)`;
}

function goToChange(step: number): void {
  if (state.changes.length === 0) return;
  const count = state.changes.length;
  state.changeIndex = state.changeIndex < 0 ? (step > 0 ? 0 : count - 1) : (state.changeIndex + step + count) % count;
  state.changes[state.changeIndex]!.scrollIntoView({ behavior: "smooth", block: "center" });
  refreshChangeNav();
}

ui.prevChange.addEventListener("click", () => goToChange(-1));
ui.nextChange.addEventListener("click", () => goToChange(1));

// ---------- Gutter: change markers and link badges (BR4, BR6) ----------

const gutter = document.createElement("div");
gutter.className = "do-gutter";
gutter.setAttribute("aria-label", "Changes and linked comments");
let gutterItems: Array<{ button: HTMLElement; target: Element; lane: "change" | "link" }> = [];

/** Places the markers next to their blocks. Called after every layout change. */
function layoutGutter(): void {
  const top = ui.plan.getBoundingClientRect().top;
  for (const { button, target, lane } of gutterItems) {
    const rect = target.getBoundingClientRect();
    button.style.top = `${rect.top - top}px`;
    if (lane === "change") button.style.height = `${Math.max(8, rect.height)}px`;
  }
}

function buildGutter(): void {
  const items: typeof gutterItems = [];
  for (const change of state.blockChanges) {
    const button = element("button", `do-change-marker do-change-${change.type}`);
    button.type = "button";
    const what = change.type === "added" ? "Added" : change.type === "removed" ? "Removed" : "Changed";
    button.title = change.group ? `${what}: click to show or hide the earlier text` : what;
    button.setAttribute("aria-label", button.title);
    if (change.group) {
      const group = change.group;
      button.addEventListener("click", () => toggleGroup(ui.plan, group, expandOptions));
    } else button.disabled = true;
    items.push({ button, target: change.element, lane: "change" });
  }
  const counts = new Map<Element, string[]>();
  for (const [threadId, link] of state.links) {
    for (const block of link.blocks) counts.set(block, [...(counts.get(block) ?? []), threadId]);
  }
  for (const [block, threads] of counts) {
    const badge = element("button", "do-link-badge", String(threads.length));
    badge.type = "button";
    badge.title = `Linked to ${threads.length} open comment(s): click to show the lines`;
    badge.addEventListener("click", () => {
      state.activeBlock = state.activeBlock === block ? null : block;
      activate(null, null);
    });
    items.push({ button: badge, target: block, lane: "link" });
  }
  gutterItems = items;
  gutter.replaceChildren(...items.map((i) => i.button));
  ui.plan.append(gutter);
  layoutGutter();
}

// ---------- Block links and link lines (BR3–BR5) ----------

function computeLinks(markdown: string): void {
  state.links.clear();
  const lines = markdown.split("\n");
  const leaves = leafBlocks(ui.plan);
  for (const thread of state.threads) {
    if (thread.status !== "open" || thread.anchor.type === "plan") continue;
    const reply = [...thread.messages].reverse().find((m) => m.author === "claude");
    const links = reply?.blocks ?? [];
    if (links.length === 0) continue;
    const blocks = new Set<Element>();
    let stale = 0;
    for (const link of links) {
      const found = locateLink(lines, link.markdown, link.startLine);
      if (!found) {
        stale++;
        continue;
      }
      for (const leaf of leaves) {
        const start = Number(leaf.dataset.lineStart);
        const end = Number(leaf.dataset.lineEnd ?? start);
        if (start <= found.end && end >= found.start) blocks.add(markTarget(leaf));
      }
    }
    state.links.set(thread.id, { blocks: [...blocks], stale });
  }
}

const linkLayer = document.createElementNS("http://www.w3.org/2000/svg", "svg");
linkLayer.classList.add("do-links");
linkLayer.setAttribute("aria-hidden", "true");
document.body.append(linkLayer);
let linkFrame = 0;

function cardOf(threadId: string): Element | null {
  return document.querySelector(`.thread[data-thread-id="${CSS.escape(threadId)}"]`);
}

/** BR4: lines from the active thread's card to its linked blocks, or from the active block to its cards. */
function drawLinks(): void {
  linkFrame = 0;
  const pairs: Array<[Element, Element]> = [];
  for (const element of ui.plan.querySelectorAll(".do-linked")) element.classList.remove("do-linked");
  if (state.activeId) {
    const card = cardOf(state.activeId);
    for (const block of state.links.get(state.activeId)?.blocks ?? []) if (card) pairs.push([card, block]);
  } else if (state.activeBlock) {
    for (const [threadId, link] of state.links) {
      const card = cardOf(threadId);
      if (card && link.blocks.includes(state.activeBlock)) pairs.push([card, state.activeBlock]);
    }
  }
  const paths = pairs.map(([card, block]) => {
    block.classList.add("do-linked");
    const c = card.getBoundingClientRect();
    const b = block.getBoundingClientRect();
    const x1 = c.left;
    const y1 = c.top + Math.min(20, c.height / 2);
    const x2 = b.right + 4;
    const y2 = b.top + Math.min(12, b.height / 2);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const bend = Math.max(30, (x1 - x2) / 2);
    path.setAttribute("d", `M ${x1} ${y1} C ${x1 - bend} ${y1}, ${x2 + bend} ${y2}, ${x2} ${y2}`);
    return path;
  });
  linkLayer.replaceChildren(...paths);
}

function scheduleLinks(): void {
  if (linkFrame === 0) linkFrame = requestAnimationFrame(drawLinks);
}

window.addEventListener("scroll", scheduleLinks, { passive: true });
window.addEventListener("resize", scheduleLinks);
ui.sidebar.addEventListener("scroll", scheduleLinks, { passive: true });
new ResizeObserver(() => {
  layoutGutter();
  scheduleLinks();
}).observe(ui.plan);

/** BR12: finds a deleted-text anchor in the deleted text of the current diff. */
function locateDeleted(anchor: TextAnchor): { range: Range; container: Element; startLine: number; endLine: number } | null {
  let best: { range: Range; container: Element; startLine: number; endLine: number; distance: number } | null = null;
  for (const container of ui.plan.querySelectorAll(DELETED_TEXT)) {
    const model = buildTextModel(container);
    const found = locate(model, anchor);
    const wrapper = deletionWrapper(container);
    if (!found || !wrapper) continue;
    const startLine = Number(wrapper.dataset.atStart ?? "1");
    const endLine = Number(wrapper.dataset.atEnd ?? startLine);
    const distance = Math.abs(startLine - anchor.startLine);
    if (!best || distance < best.distance) {
      best = { range: offsetsToRange(model, found.start, found.end), container, startLine, endLine, distance };
    }
  }
  return best;
}

/** Expands the deletion that contains a deleted-text anchor (BR12). */
function expandDeletion(container: Element): void {
  const wrapper = deletionWrapper(container);
  if (!wrapper || wrapper.classList.contains("do-expanded")) return;
  if (wrapper.classList.contains("do-deletion")) wrapper.classList.add("do-expanded");
  else if (wrapper.dataset.changeGroup) toggleGroup(ui.plan, wrapper.dataset.changeGroup, expandOptions);
}

// ---------- Loading and re-anchoring (PAGE-8, PAGE-12, BR18, BR22) ----------

async function load(): Promise<void> {
  const route = parseRoute(window.location.hash);
  const path = route?.path ?? (await api.session()).startFile;
  if (!route) window.history.replaceState(null, "", routeHash(path));
  const data = await api.file(path);
  const session = await api.session();
  state.session = session;
  state.file = data;
  state.path = data.path;
  state.viewOnly = data.role === "view-only";
  state.version = data.version;
  state.commentChanges = data.commentChanges;
  document.title = `Review: ${data.path}`;
  ui.planName.textContent = data.path;
  renderFiles(session);
  if (state.viewOnly) {
    ui.viewOnlyText.textContent = `View only: this file is not part of the review. To review it, run /do:review ${data.path} in Claude Code.`;
    ui.viewOnlyBanner.hidden = false;
    ui.threadsEmpty.textContent = "This file is view only. It has no comments.";
  }

  ui.plan.innerHTML = planRenderer.render(data.markdown);
  prepareLinks(ui.plan, data.path);
  if (ui.plan.querySelector(".mermaid-block")) {
    const mermaid = await getMermaid();
    state.diagrams = await renderDiagrams(ui.plan, {
      render: (id, source) => mermaid.render(id, source),
      getDiagramFromText: (source) => mermaid.mermaidAPI.getDiagramFromText(source),
    });
    for (const diagram of state.diagrams) {
      for (const [hit, element] of makeSelectable(diagram)) state.hits.set(hit, element);
      for (const element of diagram.elements) state.diagramOf.set(element, diagram);
    }
  }

  // BR6–BR8a: changes since the review snapshot.
  const snapshot = data.commentFile?.reviewSnapshot?.markdown ?? null;
  if (!state.viewOnly && snapshot !== null && snapshot !== data.markdown) {
    const changes = decorateChanges(ui.plan, renderDetached(snapshot), expandOptions);
    state.changes = changes.runs;
    state.blockChanges = changes.blocks;
  }
  refreshChangeNav();
  ui.plan.removeAttribute("aria-busy");

  const model = buildTextModel(ui.plan);
  state.model = model;
  state.threads = data.commentFile?.threads ?? [];
  const lineCount = Math.max(1, data.markdown.split("\n").length);
  const anchorBase = data.anchorBase;
  let baseRoot: HTMLElement | null = null;

  for (const thread of state.threads) {
    const old = thread.anchor;
    let anchor: Anchor;
    if (old.type === "plan") {
      // PAGE-13: a comment on the whole review is always attached.
      state.locations.set(thread.id, { kind: "plan" });
      anchor = { ...old, state: "attached", startLine: 1, endLine: lineCount };
    } else if (isDiagramAnchor(old)) {
      const found = locateElement(state.diagrams, old);
      if (found) state.locations.set(thread.id, { kind: "diagram", ...found });
      anchor = found
        ? { ...old, state: "attached", startLine: found.diagram.startLine, endLine: found.diagram.endLine }
        : { ...old, state: "detached" };
    } else if (old.deleted) {
      // BR12: a comment on deleted text. Not detached when its text is no longer in the diff.
      const found = locateDeleted(old);
      state.locations.set(thread.id, found ? { kind: "deleted", range: found.range, container: found.container } : { kind: "gone" });
      anchor = found ? { ...old, state: "attached", startLine: found.startLine, endLine: found.endLine } : { ...old, state: "attached" };
    } else {
      let found: { start: number; end: number; startLine: number; endLine: number } | null = locate(model, old);
      let carried = false;
      if (!found && anchorBase !== null && anchorBase !== data.markdown) {
        // BR22: carry the anchor over through the diff from the anchor base content.
        baseRoot ??= renderDetached(anchorBase);
        const span = carryOver(baseRoot, model, old);
        const described = span ? anchorAt(model, span.start, span.end) : null;
        if (described) {
          found = { start: described.start, end: described.end, startLine: described.anchor.startLine, endLine: described.anchor.endLine };
          anchor = { ...described.anchor, previousExact: old.exact };
          carried = true;
        }
      }
      if (found) state.locations.set(thread.id, { kind: "text", range: offsetsToRange(model, found.start, found.end) });
      if (!carried) {
        anchor = found
          ? { ...old, state: "attached", startLine: found.startLine, endLine: found.endLine }
          : { ...old, state: "detached" };
      }
    }
    if (JSON.stringify(anchor!) !== JSON.stringify(old)) {
      replaceThread(await api.patchThread(state.path, thread.id, { anchor: anchor! }));
    }
  }
  computeLinks(data.markdown);
  buildGutter();
  renderSidebar();
  if (route?.fragment) scrollToHeading(route.fragment);
  openEvents();
}

// ---------- Highlights and outlines ----------

function setHighlight(name: string, ranges: Range[]): void {
  if (!("highlights" in CSS)) return;
  if (ranges.length === 0) CSS.highlights.delete(name);
  else CSS.highlights.set(name, new Highlight(...ranges));
}

const OUTLINE_CLASSES = ["do-el-commented", "do-el-active", "do-el-selected"] as const;

function outline(element: DiagramElement | undefined, className: (typeof OUTLINE_CLASSES)[number]): void {
  for (const part of element?.parts ?? []) part.classList.add(className);
}

function textRange(location: Location | undefined): Range[] {
  return location?.kind === "text" || location?.kind === "deleted" ? [location.range] : [];
}

function diagramElement(location: Location | undefined): DiagramElement | undefined {
  return location?.kind === "diagram" ? location.element : undefined;
}

/** Text highlights use the CSS Custom Highlight API; diagram elements get outline classes. */
function refreshHighlights(): void {
  const open = state.threads.filter((t) => t.status === "open" && state.locations.has(t.id));
  const active = state.activeId ? state.locations.get(state.activeId) : undefined;
  setHighlight("do-open", open.flatMap((t) => textRange(state.locations.get(t.id))));
  setHighlight("do-active", textRange(active));
  setHighlight("do-draft", textRange(state.draft?.location));

  for (const className of OUTLINE_CLASSES) {
    for (const element of ui.plan.querySelectorAll(`.${className}`)) element.classList.remove(className);
  }
  for (const thread of open) outline(diagramElement(state.locations.get(thread.id)), "do-el-commented");
  outline(diagramElement(active), "do-el-active");
  outline(diagramElement(state.draft?.location) ?? state.selected?.element, "do-el-selected");
}

function locationNode(location: Location): Node {
  if (location.kind === "plan" || location.kind === "gone") return ui.plan;
  if (location.kind === "deleted") return deletionWrapper(location.container) ?? location.container;
  return location.kind === "text" ? location.range.startContainer : location.element.parts[0]!;
}

function activate(threadId: string | null, scrollTo: "plan" | "card" | null): void {
  state.activeId = threadId;
  if (threadId) state.activeBlock = null;
  for (const card of document.querySelectorAll<HTMLElement>(".thread")) {
    card.classList.toggle("active", card.dataset.threadId === threadId);
  }
  refreshHighlights();
  const active = threadId ? state.locations.get(threadId) : undefined;
  if (active?.kind === "deleted") expandDeletion(active.container);
  scheduleLinks();
  if (!threadId) return;
  if (scrollTo === "plan") {
    const location = state.locations.get(threadId);
    const node = location ? locationNode(location) : undefined;
    const element = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    element?.scrollIntoView({ behavior: "smooth", block: "center" });
  } else if (scrollTo === "card") {
    document.querySelector(`.thread[data-thread-id="${CSS.escape(threadId)}"]`)?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }
}

// ---------- Sidebar ----------

function threadLabel(thread: Thread): { text: string; kind: string } {
  if (thread.status === "resolved") return { text: "Resolved", kind: "resolved" };
  if (isPending(thread)) return { text: "Waiting for Claude", kind: "pending" };
  return { text: "Claude replied", kind: "replied" };
}

function anchorText(anchor: Anchor): string {
  if (anchor.type === "plan") return "Whole review";
  return isDiagramAnchor(anchor) ? `Diagram ${describeDiagramAnchor(anchor)}` : anchor.exact;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderCard(thread: Thread): HTMLElement {
  const card = element("div", `card thread thread-${thread.status}`);
  card.dataset.threadId = thread.id;
  if (thread.id === state.activeId) card.classList.add("active");

  const header = element("div", "thread-header");
  const label = threadLabel(thread);
  header.append(element("span", `chip chip-${label.kind}`, label.text));
  const deleted = thread.anchor.type !== "plan" && !isDiagramAnchor(thread.anchor) && thread.anchor.deleted === true;
  if (deleted) header.append(element("span", "chip chip-deleted", "On deleted text"));
  card.append(header);
  // BR23: the anchored text before the last carry-over.
  if (thread.anchor.type !== "plan" && !isDiagramAnchor(thread.anchor) && thread.anchor.previousExact) {
    const previous = element("blockquote", "quote quote-previous", thread.anchor.previousExact);
    previous.title = "The text before Claude changed it";
    card.append(previous);
  }
  const quote = element("blockquote", "quote", anchorText(thread.anchor));
  if (isDiagramAnchor(thread.anchor)) quote.classList.add("quote-diagram");
  if (thread.anchor.type === "plan") quote.classList.add("quote-plan");
  if (deleted) quote.classList.add("quote-previous");
  card.append(quote);
  const link = state.links.get(thread.id);
  if (link && link.stale > 0) {
    card.append(element("p", "hint", `${link.stale} linked block(s) changed since Claude's reply.`));
  }

  const messages = element("div", "messages");
  for (const message of thread.messages) {
    const item = element("div", `message message-${message.author}`);
    item.append(element("div", "message-author", message.author === "user" ? "You" : "Claude"));
    const body = element("div", "message-body markdown-body");
    body.innerHTML = messageRenderer.render(message.body); // HTML input is disabled in the renderer.
    item.append(body);
    if (message.blocks && message.blocks.length > 0) item.append(blocksControl(message.blocks));
    messages.append(item);
  }

  if (thread.status === "resolved") {
    const details = element("details", "resolved-details");
    details.append(element("summary", undefined, `${thread.messages.length} message(s)`), messages);
    card.append(details);
    const actions = element("div", "actions");
    const reopen = element("button", undefined, "Reopen");
    reopen.type = "button";
    reopen.addEventListener("click", () =>
      run(async () => {
        replaceThread(await api.patchThread(state.path, thread.id, { status: "open" }));
        renderSidebar();
      }),
    );
    actions.append(reopen);
    card.append(actions);
  } else {
    card.append(messages);
    const reply = element("textarea", "reply-body");
    reply.rows = 2;
    reply.placeholder = "Reply (Markdown)";
    const actions = element("div", "actions");
    const resolve = element("button", undefined, "Resolve");
    resolve.type = "button";
    // Plan BR12: a thread that was never sent to Claude can be deleted.
    if (!thread.sentAt) {
      const remove = element("button", "danger", "Delete");
      remove.type = "button";
      remove.addEventListener("click", () => {
        if (!window.confirm("Delete this comment thread? This cannot be undone.")) return;
        void run(async () => {
          await api.deleteThread(state.path, thread.id);
          state.threads = state.threads.filter((t) => t.id !== thread.id);
          state.locations.delete(thread.id);
          if (state.activeId === thread.id) state.activeId = null;
          renderSidebar();
        });
      });
      actions.append(remove);
    }
    const send = element("button", "primary", "Reply");
    send.type = "button";
    resolve.addEventListener("click", () =>
      run(async () => {
        replaceThread(await api.patchThread(state.path, thread.id, { status: "resolved" }));
        renderSidebar();
      }),
    );
    const sendReply = () =>
      run(async () => {
        if (reply.value.trim() === "") return;
        replaceThread(await api.addMessage(state.path, thread.id, reply.value));
        renderSidebar();
      });
    send.addEventListener("click", sendReply);
    reply.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void sendReply();
    });
    actions.append(resolve, send);
    card.append(reply, actions);
  }

  card.addEventListener("click", (event) => {
    if ((event.target as Element).closest("button, textarea, a, summary")) return;
    activate(thread.id, "plan");
  });
  return card;
}

/** BR5: the linked blocks of a Claude reply, as they were at that reply. */
function blocksControl(blocks: NonNullable<Thread["messages"][number]["blocks"]>): HTMLElement {
  const wrapper = element("div", "blocks-control");
  const button = element("button", undefined, `Blocks (${blocks.length})`);
  button.type = "button";
  button.title = "The blocks that Claude linked to this comment, as they were at this reply";
  const list = element("div", "history");
  list.hidden = true;
  let built = false;
  button.addEventListener("click", () => {
    list.hidden = !list.hidden;
    if (built) return;
    built = true;
    for (const block of blocks) {
      const item = element("div", "history-version");
      item.append(element("div", "history-meta", `Lines ${block.startLine}–${block.endLine}`));
      const body = element("div", "history-body markdown-body");
      body.innerHTML = planRenderer.render(block.markdown);
      prepareLinks(body, state.path);
      item.append(body);
      list.append(item);
      void renderDisplayDiagrams(body);
    }
  });
  wrapper.append(button, list);
  return wrapper;
}

/** Plan order: document order of the anchored text or diagram element. */
function compareLocations(a: Location, b: Location): number {
  const position = locationNode(a).compareDocumentPosition(locationNode(b));
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}

function renderSidebar(): void {
  const attached = state.threads
    .filter((t) => state.locations.has(t.id))
    .sort((a, b) => compareLocations(state.locations.get(a.id)!, state.locations.get(b.id)!));
  const detached = state.threads.filter((t) => !state.locations.has(t.id));

  ui.threads.replaceChildren(...attached.map(renderCard));
  ui.detached.replaceChildren(...detached.map(renderCard));
  ui.threadsEmpty.hidden = attached.length > 0;
  ui.detachedSection.hidden = detached.length === 0; // BR5: detached threads stay visible.
  refreshHighlights();
  refreshSubmitButton();
  scheduleLinks();
}

/** Pending threads of all review files: the open file from the page, the others from the session. */
function pendingCount(): number {
  const all = [...(state.session?.files ?? []), ...(state.session?.linkedFiles ?? [])];
  const others = all.filter((f) => f.path !== state.path).reduce((sum, f) => sum + f.pendingThreads, 0);
  return others + state.threads.filter(isPending).length;
}

function refreshSubmitButton(): void {
  const pending = pendingCount();
  ui.submit.textContent = pending > 0 ? `Submit (${pending})` : "Submit";
  ui.submit.disabled = state.busy || state.submitted || state.lost || state.model === null;
  ui.closeReview.disabled = state.busy || state.submitted || state.lost;
  refreshApproval();
}

// ---------- Approve button (workflow BR28) ----------

/** The session entry of the open file. */
function openSessionFile(): SessionFile | undefined {
  return [...(state.session?.files ?? []), ...(state.session?.linkedFiles ?? [])].find((f) => f.path === state.path);
}

/** True while the mouse is over the approve button: an approved plan then shows "Undo". */
let approveHover = false;

/** The approve button of the open plan: it shows the approval state and toggles it. Docs files have none. */
function refreshApproval(): void {
  const file = openSessionFile();
  const reviewPlan = !state.viewOnly && file !== undefined && file.role === "review" && file.status !== null;
  const approved = file?.status === "approved";
  ui.approveFile.hidden = !reviewPlan;
  ui.approveFile.classList.toggle("approved", approved);
  ui.approveFile.textContent = approved ? (approveHover ? "Undo" : "Approved") : "Approve";
  const pending = state.threads.some(isPending);
  const blocked = state.busy || state.submitted || state.lost || state.model === null;
  ui.approveFile.disabled = blocked || (!approved && (pending || hasUnsentText()));
  ui.approveFile.title = approved
    ? "The plan is approved. Click to undo the approval."
    : pending
      ? "Answer or resolve the pending threads of this plan first."
      : hasUnsentText()
        ? "Send or clear the unsent text first."
        : "Approve this plan. The review stays open.";
}

ui.approveFile.addEventListener("mouseenter", () => {
  approveHover = true;
  refreshApproval();
});
ui.approveFile.addEventListener("mouseleave", () => {
  approveHover = false;
  refreshApproval();
});

ui.approveFile.addEventListener("click", () => {
  const approve = openSessionFile()?.status !== "approved";
  void run(async () => {
    try {
      const result = await api.approve(state.path, state.version, approve);
      const file = openSessionFile();
      if (file) file.status = result.status;
      if (state.session) renderFiles(state.session);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409 && !state.threads.some(isPending))) throw error;
      ui.changedText.textContent = `${state.path} changed on disk. Reload to see the new version, then approve it. Your saved comments stay.`;
      ui.changedBanner.hidden = false;
    }
  });
});

// Unsent text disables the approve button.
document.addEventListener("input", (event) => {
  if (event.target instanceof HTMLTextAreaElement) refreshApproval();
});

// ---------- New comments (BR1, BR2, BR19, BR20) ----------

function textSelectionDraft(): Draft | null {
  const selection = document.getSelection();
  if (state.viewOnly || !state.model || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const selected = selection.getRangeAt(0);
  const deleted = deletedSelectionDraft(selected);
  if (deleted !== undefined) return deleted;
  const described = describeRange(state.model, selected);
  if (!described) return null;
  const range = offsetsToRange(state.model, described.start, described.end);
  return { anchor: described.anchor, location: { kind: "text", range } };
}

function containerOf(node: Node): Element | null {
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  const container = element?.closest(DELETED_TEXT) ?? null;
  return container && ui.plan.contains(container) ? container : null;
}

/**
 * BR11: a selection in deleted text gives a deleted-text anchor. Undefined if the selection is not
 * in deleted text; null if it mixes deleted text of two places, or deleted and current text.
 */
function deletedSelectionDraft(selected: Range): Draft | null | undefined {
  const start = containerOf(selected.startContainer);
  const end = containerOf(selected.endContainer);
  if (!start && !end) return undefined;
  if (start !== end || !start) return null;
  const model = buildTextModel(start);
  const described = describeRange(model, selected);
  const wrapper = deletionWrapper(start);
  if (!described || !wrapper) return null;
  const startLine = Number(wrapper.dataset.atStart ?? "1");
  const endLine = Number(wrapper.dataset.atEnd ?? startLine);
  return {
    anchor: { ...described.anchor, deleted: true, startLine, endLine },
    location: { kind: "deleted", range: offsetsToRange(model, described.start, described.end), container: start },
  };
}

function diagramSelectionDraft(): Draft | null {
  if (state.viewOnly || !state.selected) return null;
  const { diagram, element } = state.selected;
  return { anchor: diagramAnchorFor(diagram, element), location: { kind: "diagram", diagram, element } };
}

let selectionDraft: Draft | null = null;

function boundingRect(location: Location): DOMRect {
  if (location.kind === "plan" || location.kind === "gone") return ui.plan.getBoundingClientRect();
  if (location.kind === "text" || location.kind === "deleted") {
    const rects = location.range.getClientRects();
    return rects[rects.length - 1] ?? location.range.getBoundingClientRect();
  }
  return location.element.parts[0]!.getBoundingClientRect();
}

function updateCommentButton(): void {
  if (state.submitted) return;
  selectionDraft = textSelectionDraft() ?? diagramSelectionDraft();
  if (!selectionDraft) {
    ui.commentButton.hidden = true;
    return;
  }
  const rect = boundingRect(selectionDraft.location);
  ui.commentButton.style.top = `${rect.bottom + window.scrollY + 6}px`;
  ui.commentButton.style.left = `${Math.max(8, rect.right + window.scrollX - 40)}px`;
  ui.commentButton.hidden = false;
}

function selectDiagramElement(selected: typeof state.selected): void {
  state.selected = selected;
  refreshHighlights();
  updateCommentButton();
}

document.addEventListener("mouseup", (event) => {
  if (ui.commentButton.contains(event.target as Node)) return;
  setTimeout(updateCommentButton, 0);
});
document.addEventListener("keyup", (event) => {
  if (event.key.startsWith("Arrow") || event.key === "Shift") updateCommentButton();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.selected) selectDiagramElement(null);
});

ui.commentButton.addEventListener("mousedown", (event) => event.preventDefault());
ui.commentButton.addEventListener("click", () => {
  if (!selectionDraft) return;
  state.draft = selectionDraft;
  state.selected = null;
  ui.commentButton.hidden = true;
  document.getSelection()?.removeAllRanges();
  ui.newCommentQuote.textContent = anchorText(state.draft.anchor);
  ui.newCommentBody.value = "";
  ui.newComment.hidden = false;
  ui.newComment.scrollIntoView({ block: "nearest" });
  ui.newCommentBody.focus();
  refreshHighlights();
});

function closeDraft(): void {
  state.draft = null;
  ui.newComment.hidden = true;
  refreshHighlights();
}

ui.newCommentCancel.addEventListener("click", closeDraft);
ui.newCommentBody.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeDraft();
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) ui.newCommentSave.click();
});
ui.newCommentSave.addEventListener("click", () =>
  run(async () => {
    const draft = state.draft;
    const body = ui.newCommentBody.value;
    if (!draft || body.trim() === "") return;
    const thread = await api.createThread(state.path, draft.anchor, body);
    state.threads.push(thread);
    state.locations.set(thread.id, draft.location);
    closeDraft();
    renderSidebar();
    activate(thread.id, "card");
  }),
);

// ---------- Clicks in the plan ----------

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === "function") {
    const position = document.caretPositionFromPoint(x, y);
    return position ? { node: position.offsetNode, offset: position.offset } : null;
  }
  const legacy = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null })
    .caretRangeFromPoint;
  const range = legacy?.call(document, x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

function openThreadAt(matches: (location: Location) => boolean): Thread | undefined {
  return state.threads.find((t) => {
    const location = state.locations.get(t.id);
    return t.status === "open" && location !== undefined && matches(location);
  });
}

ui.plan.addEventListener("click", (event) => {
  const target = event.target as Element;
  if (target.closest("a, button")) return;
  state.activeBlock = null;

  // BR19: a click in a diagram selects one diagram element.
  if (target.closest(".mermaid-block")) {
    const element = elementAt(state.hits, target);
    const diagram = element ? state.diagramOf.get(element) : undefined;
    selectDiagramElement(element && diagram ? { diagram, element } : null);
    const hit = element ? openThreadAt((l) => l.kind === "diagram" && l.element === element) : undefined;
    activate(hit?.id ?? null, hit ? "card" : null);
    return;
  }

  if (state.selected) selectDiagramElement(null);
  const selection = document.getSelection();
  if (selection && !selection.isCollapsed) return;
  const caret = caretAt(event.clientX, event.clientY);
  if (!caret) return;
  const hit = openThreadAt(
    (l) => (l.kind === "text" || l.kind === "deleted") && l.range.isPointInRange(caret.node, caret.offset),
  );
  activate(hit?.id ?? null, hit ? "card" : null);
});

// ---------- Submit (BR9, BR10, BR22) ----------

function closeSubmitDialog(): void {
  ui.submitDialog.hidden = true;
}

/** Workflow BR14: with no comments, the user picks Implement now (one plan only) or Continue in Claude Code. */
function refreshSubmitSummary(): void {
  const pending = pendingCount() + (ui.submitComment.value.trim() === "" ? 0 : 1);
  const implement = state.session?.targetIsPlan === true;
  ui.submitSummary.textContent =
    pending > 0
      ? `${pending} comment thread(s) will be sent to Claude.`
      : implement
        ? "There are no comments. Implement the plan now (this approves it), or continue in Claude Code."
        : "There are no comments. Continue in Claude Code.";
  ui.submitConfirm.hidden = pending === 0;
  ui.submitImplement.hidden = pending > 0 || !implement;
  ui.submitDiscuss.hidden = pending > 0;
}

ui.submit.addEventListener("click", () => {
  if (state.busy || state.submitted) return;
  closeDraft();
  refreshSubmitSummary();
  ui.submitDialog.hidden = false;
  ui.submitComment.focus();
});
ui.submitComment.addEventListener("input", refreshSubmitSummary);
ui.submitCancel.addEventListener("click", closeSubmitDialog);
ui.submitDialog.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeSubmitDialog();
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !ui.submitConfirm.hidden) ui.submitConfirm.click();
});

function submitWith(decision?: "implement" | "discuss"): Promise<void> {
  return run(async () => {
    const result = await api.submit(ui.submitComment.value, decision);
    state.submitted = true;
    closeSubmitDialog();
    if (decision === "implement") showFinished("Approved", "The plan is approved. Claude Code implements it now.");
    else if (decision === "discuss") showFinished("Review submitted", "No comments were sent. Continue the discussion in Claude Code.");
    else showFinished("Review submitted", `${result.pendingCount} comment thread(s) were sent to Claude.`);
  });
}

ui.submitConfirm.addEventListener("click", () => void submitWith());
ui.submitImplement.addEventListener("click", () => void submitWith("implement"));
ui.submitDiscuss.addEventListener("click", () => void submitWith("discuss"));

// ---------- End of the review (plan BR7) ----------

let events: EventSource | null = null;

function showFinished(title: string, text: string): void {
  events?.close();
  ui.commentButton.hidden = true;
  ui.changedBanner.hidden = true;
  ui.lostBanner.hidden = true;
  ui.doneTitle.textContent = title;
  ui.doneText.textContent = text;
  ui.done.hidden = false;
  ui.closeTab.focus();
}

ui.closeReview.addEventListener("click", () => {
  if (!window.confirm("Close the review without submitting? Nothing is sent to Claude. Your saved comments stay.")) return;
  void run(async () => {
    await api.close();
    state.submitted = true;
    showFinished("Review closed", "Nothing was sent to Claude. Your saved comments stay for the next review.");
    window.close();
  });
});

// ---------- Change detection (plan BR3–BR5, BR9) ----------

const LOST_AFTER_MS = 5000;
let lostTimer: number | undefined;

function setLost(lost: boolean): void {
  state.lost = lost;
  ui.lostBanner.hidden = !lost;
  refreshSubmitButton();
}

/** BR28: the changed-file banner for the open file and the file list of the review target. */
function onReviewState(review: ReviewState): void {
  state.fileListVersion ??= review.fileListVersion;
  const file = review.files.find((f) => f.path === state.path);
  const fileChanged = file !== undefined && (file.version !== state.version || file.commentChanges !== state.commentChanges);
  const listChanged = review.fileListVersion !== state.fileListVersion;
  if (!fileChanged && !listChanged) return;
  const parts: string[] = [];
  if (fileChanged) parts.push(`${state.path} or its comments changed on disk.`);
  if (listChanged) parts.push(`Files were added to or removed from ${state.session?.targetPath ?? "the review"}.`);
  ui.changedText.textContent = `${parts.join(" ")} Reload to see the new version. Your saved comments stay.`;
  ui.changedBanner.hidden = false;
}

/** Opens the event stream. The browser reconnects by itself after an error. */
function openEvents(): void {
  events = new EventSource("api/events");
  events.addEventListener("open", () => {
    window.clearTimeout(lostTimer);
    lostTimer = undefined;
    if (state.lost) setLost(false);
  });
  events.addEventListener("message", (event: MessageEvent<string>) => {
    try {
      onReviewState(JSON.parse(event.data) as ReviewState);
    } catch {
      // An event that is not valid JSON is ignored.
    }
  });
  events.addEventListener("error", () => {
    if (state.submitted || lostTimer !== undefined) return;
    lostTimer = window.setTimeout(() => {
      lostTimer = undefined;
      if (!state.submitted && events?.readyState !== EventSource.OPEN) setLost(true);
    }, LOST_AFTER_MS);
  });
}

function hasUnsentText(): boolean {
  const boxes = [ui.submitComment, ...document.querySelectorAll<HTMLTextAreaElement>(".reply-body")];
  if (!ui.newComment.hidden) boxes.push(ui.newCommentBody);
  return boxes.some((box) => box.value.trim() !== "");
}

ui.reload.addEventListener("click", () => {
  if (hasUnsentText() && !window.confirm("Text that you did not send yet will be lost. Reload?")) return;
  window.location.reload();
});

// Browsers let a script close only some tabs (e.g. a tab with one history entry).
// If the tab stays open, tell the user to close it by hand.
ui.closeTab.addEventListener("click", () => {
  window.close();
  setTimeout(() => {
    if (!window.closed) ui.closeTabHint.hidden = false;
  }, 300);
});

// The sidebar starts below the sticky top bar and banners, whatever their height.
const top = $<HTMLElement>("top");
new ResizeObserver(() => {
  document.documentElement.style.setProperty("--top-height", `${top.offsetHeight}px`);
}).observe(top);

void run(load);
