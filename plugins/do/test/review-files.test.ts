import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInReviewDirectory, listMarkdownFiles, resolveProjectFile, startFileOf } from "../src/cli/files.ts";
import { resolveReviewTarget } from "../src/cli/main.ts";
import { startReviewServer, type ReviewServer } from "../src/cli/server.ts";
import { commentFilePathFor, readCommentFile, readCommentFileOrEmpty } from "../src/cli/store.ts";
import { useProjectDirectory } from "../src/cli/store.ts";
import type { Anchor, FileResponse, ReviewResult, SessionResponse, Thread } from "../src/shared/schema.ts";

let dir: string;

function write(relative: string, content: string): string {
  const file = path.join(dir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-files-")));
  useProjectDirectory(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("review target files", () => {
  it("BR1, BR4: lists Markdown files in navigation order and skips dot entries", () => {
    write("docs/b.md", "b");
    write("docs/OVERVIEW.md", "o");
    write("docs/a.md", "a");
    write("docs/Z.md", "z");
    write("docs/notes.txt", "x");
    write("docs/.hidden.md", "h");
    write("docs/.git/x.md", "g");
    write("docs/sub/c.md", "c");
    write("docs/sub/OVERVIEW.md", "so");
    write("docs/a-dir/d.md", "d");
    const docs = path.join(dir, "docs");
    const names = listMarkdownFiles(docs).map((f) => path.relative(docs, f));
    expect(names).toEqual(["OVERVIEW.md", "Z.md", "a.md", "b.md", "a-dir/d.md", "sub/OVERVIEW.md", "sub/c.md"]);
  });

  it("BR1: does not follow symbolic links", () => {
    write("other/x.md", "x");
    write("docs/a.md", "a");
    fs.symlinkSync(path.join(dir, "other"), path.join(dir, "docs", "link"));
    fs.symlinkSync(path.join(dir, "other", "x.md"), path.join(dir, "docs", "y.md"));
    expect(listMarkdownFiles(path.join(dir, "docs")).map((f) => path.basename(f))).toEqual(["a.md"]);
  });

  it("BR3: the start file is OVERVIEW.md, else the first file", () => {
    const docs = path.join(dir, "docs");
    expect(startFileOf(docs, [path.join(docs, "a.md"), path.join(docs, "OVERVIEW.md")])).toBe(path.join(docs, "OVERVIEW.md"));
    expect(startFileOf(docs, [path.join(docs, "a.md"), path.join(docs, "sub", "OVERVIEW.md")])).toBe(path.join(docs, "a.md"));
  });

  it("BR2: resolves only Markdown files inside the project directory", () => {
    write("docs/a.md", "a");
    write("docs/a.txt", "a");
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-outside-")));
    fs.writeFileSync(path.join(outside, "secret.md"), "s");
    fs.symlinkSync(path.join(outside, "secret.md"), path.join(dir, "docs", "escape.md"));
    try {
      expect(resolveProjectFile(dir, "docs/a.md")).toBe(path.join(dir, "docs", "a.md"));
      expect(resolveProjectFile(dir, "docs/a.txt")).toBeNull();
      expect(resolveProjectFile(dir, "docs/missing.md")).toBeNull();
      expect(resolveProjectFile(dir, `../${path.basename(outside)}/secret.md`)).toBeNull();
      expect(resolveProjectFile(dir, path.join(outside, "secret.md"))).toBeNull();
      expect(resolveProjectFile(dir, "docs/escape.md")).toBeNull();
      expect(resolveProjectFile(dir, "docs")).toBeNull();
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("BR9: files in docs/ and plans/ are review files", () => {
    expect(isInReviewDirectory(dir, path.join(dir, "docs", "a.md"))).toBe(true);
    expect(isInReviewDirectory(dir, path.join(dir, "plans", "sub", "b.md"))).toBe(true);
    expect(isInReviewDirectory(dir, path.join(dir, "README.md"))).toBe(false);
    expect(isInReviewDirectory(dir, path.join(dir, "docsx", "a.md"))).toBe(false);
  });

  it("BR1, BR2: checks the review target", () => {
    write("docs/a.md", "a");
    write("plan.txt", "x");
    fs.mkdirSync(path.join(dir, "empty"));
    expect(resolveReviewTarget("docs", dir).files).toEqual([path.join(dir, "docs", "a.md")]);
    expect(resolveReviewTarget("docs/a.md", dir).files).toEqual([path.join(dir, "docs", "a.md")]);
    expect(() => resolveReviewTarget("empty", dir)).toThrow(/no Markdown file/);
    expect(() => resolveReviewTarget("plan.txt", dir)).toThrow(/Markdown/);
    expect(() => resolveReviewTarget("missing.md", dir)).toThrow(/does not exist/);
    expect(() => resolveReviewTarget("..", dir)).toThrow(/outside the project directory/);
  });
});

// ---------- Review server with many files ----------

let server: ReviewServer;
let results: ReviewResult[];

async function start(target: string): Promise<void> {
  const pageDir = path.join(dir, ".page");
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html>");
  results = [];
  server = await startReviewServer({
    targetPath: path.join(dir, target),
    projectDir: dir,
    pageDir,
    onFinish: (r) => results.push(r),
    debounceMs: 20,
  });
}

const get = async <T>(route: string) => (await (await fetch(`${server.url}${route}`)).json()) as T;
const post = (route: string, body: unknown, method = "POST") =>
  fetch(`${server.url}${route}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const file = (p: string) => get<FileResponse>(`api/file?path=${encodeURIComponent(p)}`);

function textAnchor(exact: string, line: number): Anchor {
  return { exact, prefix: "", suffix: "", startLine: line, endLine: line, state: "attached" };
}

describe("directory review", () => {
  beforeEach(async () => {
    write("docs/OVERVIEW.md", "# Overview\n\nSee [a](a.md).\n");
    write("docs/a.md", "First paragraph.\n\nSecond paragraph.\n");
    write("plans/p.md", "# Plan\n");
    write("README.md", "# Readme\n");
    await start("docs");
  });

  afterEach(async () => {
    await server.close();
  });

  it("BR3, BR8: the session lists the files, the start file and the linked files", async () => {
    let session = await get<SessionResponse>("api/session");
    expect(session).toMatchObject({ targetPath: "docs", targetKind: "directory", startFile: "docs/OVERVIEW.md", linkedFiles: [] });
    expect(session.files.map((f) => [f.path, f.role, f.reviewVersion])).toEqual([
      ["docs/OVERVIEW.md", "review", null],
      ["docs/a.md", "review", null],
    ]);
    await file("README.md");
    await file("plans/p.md");
    session = await get<SessionResponse>("api/session");
    expect(session.linkedFiles.map((f) => [f.path, f.role])).toEqual([
      ["README.md", "view-only"],
      ["plans/p.md", "review"],
    ]);
  });

  it("BR2: refuses files outside the project directory and files that are not Markdown", async () => {
    write("docs/x.txt", "x");
    expect((await fetch(`${server.url}api/file?path=docs/x.txt`)).status).toBe(404);
    expect((await fetch(`${server.url}api/file?path=../etc/passwd.md`)).status).toBe(404);
    expect((await fetch(`${server.url}api/file?path=${encodeURIComponent("/etc/hosts")}`)).status).toBe(404);
  });

  it("BR9: a view-only file has no comment file and refuses threads", async () => {
    const readme = await file("README.md");
    expect(readme).toMatchObject({ role: "view-only", commentFile: null, anchorBase: null });
    expect((await post("api/threads?path=README.md", { anchor: textAnchor("Readme", 1), body: "x" })).status).toBe(404);
    expect(fs.existsSync(commentFilePathFor(path.join(dir, "README.md")))).toBe(false);
  });

  it("BR13: the review result marks comments on deleted text", async () => {
    await file("docs/a.md");
    await post("api/threads?path=docs/a.md", { anchor: { ...textAnchor("gone", 1), deleted: true }, body: "Why removed?" });
    await post("api/submit", {});
    await wait(20);
    expect(results[0]!.pendingThreads[0]).toMatchObject({ exact: "gone", deleted: true });
  });

  it("BR10, BR21: saves review snapshots of the loaded files at the end, and gives them as anchor base", async () => {
    const first = await file("docs/a.md");
    expect(first.anchorBase).toBeNull();
    fs.writeFileSync(path.join(dir, "docs", "a.md"), "Changed.\n");
    expect((await file("docs/a.md")).anchorBase).toBe("First paragraph.\n\nSecond paragraph.\n");
    await post("api/close", {});
    await wait(20);
    expect(readCommentFile(commentFilePathFor(path.join(dir, "docs", "a.md"))).reviewSnapshot?.markdown).toBe("Changed.\n");
    expect(fs.existsSync(commentFilePathFor(path.join(dir, "docs", "OVERVIEW.md")))).toBe(false); // Not loaded.
  });

  it("BR25, BR26: the result has the threads of all review files in order, with the whole-review comment first", async () => {
    await file("docs/a.md");
    await file("plans/p.md");
    await post("api/threads?path=plans/p.md", { anchor: textAnchor("Plan", 1), body: "On the plan." });
    await post("api/threads?path=docs/a.md", { anchor: textAnchor("First", 1), body: "On a." });
    const response = await post("api/submit", { comment: "Overall." });
    expect(await response.json()).toEqual({ pendingCount: 3 });
    await wait(20);
    const [result] = results;
    expect(result!.targetPath).toBe(path.join(dir, "docs"));
    expect(result!.pendingThreads.map((t) => [path.relative(dir, t.filePath), t.anchorType])).toEqual([
      ["docs/OVERVIEW.md", "plan"],
      ["docs/a.md", "text"],
      ["plans/p.md", "text"],
    ]);
    expect(readCommentFileOrEmpty(path.join(dir, "plans", "p.md")).threads[0]!.sentAt).toMatch(/^\d{4}-/);
  });
});
