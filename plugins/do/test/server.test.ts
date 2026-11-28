import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startReviewServer, type ReviewServer } from "../src/cli/server.ts";
import { commentFilePathFor, ensureCommentFile, readCommentFile } from "../src/cli/store.ts";
import { useProjectDirectory } from "../src/cli/store.ts";
import type { Anchor, FileResponse, ReviewResult, ReviewState, SessionResponse, Thread } from "../src/shared/schema.ts";

let dir: string;
let planPath: string;
let server: ReviewServer;
let submitted: ReviewResult[];

const anchor: Anchor = { exact: "world", prefix: "Hello ", suffix: "", startLine: 1, endLine: 1, state: "attached" };

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-server-")));
  useProjectDirectory(dir);
  planPath = path.join(dir, "plan.md");
  fs.writeFileSync(planPath, "Hello world\n");
  const pageDir = path.join(dir, "page");
  fs.mkdirSync(path.join(pageDir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html><title>t</title>");
  fs.writeFileSync(path.join(pageDir, "assets", "main.js"), "export {};");
  ensureCommentFile(planPath);
  submitted = [];
  server = await startReviewServer({ targetPath: planPath, projectDir: dir, pageDir, onFinish: (r) => submitted.push(r), debounceMs: 20 });
});

afterEach(async () => {
  await server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads Server-Sent Events from the event stream of a review server. */
async function openEvents(url: string) {
  const controller = new AbortController();
  const response = await fetch(`${url}api/events`, { signal: controller.signal });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  async function next(timeoutMs = 2000): Promise<ReviewState> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const end = buffer.indexOf("\n\n");
      if (end >= 0) {
        const chunk = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = chunk.split("\n").find((line) => line.startsWith("data: "));
        if (data) return JSON.parse(data.slice(6)) as ReviewState;
        continue;
      }
      if (Date.now() > deadline) throw new Error("No event in time.");
      const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("No event in time.")), deadline - Date.now()));
      const { value, done } = await Promise.race([reader.read(), timer]);
      if (done) throw new Error("The event stream ended.");
      buffer += decoder.decode(value, { stream: true });
    }
  }
  return { next, close: () => controller.abort() };
}

function post(url: string, body: unknown, method = "POST") {
  return fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("review server", () => {
  it("BR14: listens on 127.0.0.1 only", () => {
    expect(new URL(server.url).hostname).toBe("127.0.0.1");
  });

  it("BR15: rejects requests without the session token", async () => {
    const origin = new URL(server.url).origin;
    expect((await fetch(`${origin}/`)).status).toBe(404);
    expect((await fetch(`${origin}/api/session`)).status).toBe(404);
    expect((await fetch(`${origin}/wrong-token/api/file?path=plan.md`)).status).toBe(404);
    expect((await post(`${origin}/wrong-token/api/submit`, {})).status).toBe(404);
    expect(submitted).toHaveLength(0);
  });

  it("serves the page and its assets under the token path", async () => {
    const page = await fetch(server.url);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect((await fetch(`${server.url}assets/main.js`)).status).toBe(200);
    expect((await fetch(`${server.url}assets/../../plan.md`)).status).toBe(404);
  });

  it("creates threads, adds user replies and rejects invalid bodies", async () => {
    const created = await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Why?" });
    expect(created.status).toBe(201);
    const thread = (await created.json()) as Thread;

    const replied = await post(`${server.url}api/threads/${thread.id}/messages?path=plan.md`, { body: "More detail." });
    expect(((await replied.json()) as Thread).messages.map((m) => m.author)).toEqual(["user", "user"]);

    expect((await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "" })).status).toBe(400);
    expect((await post(`${server.url}api/threads/${thread.id}?path=plan.md`, {}, "PATCH")).status).toBe(400);
    expect((await post(`${server.url}api/threads/unknown/messages?path=plan.md`, { body: "x" })).status).toBe(404);

    const plan = await (await fetch(`${server.url}api/file?path=plan.md`)).json();
    expect(plan.markdown).toBe("Hello world\n");
    expect(plan.commentFile.threads).toHaveLength(1);
  });

  it("BR9, BR16: submit sends only pending threads, then blocks changes", async () => {
    const pending = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "A" })).json()) as Thread;
    const resolved = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "B" })).json()) as Thread;
    await post(`${server.url}api/threads/${resolved.id}?path=plan.md`, { status: "resolved" }, "PATCH");

    const response = await post(`${server.url}api/submit`, {});
    expect(await response.json()).toEqual({ pendingCount: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.pendingThreads.map((t) => t.threadId)).toEqual([pending.id]);
    expect(submitted[0]!.pendingThreads[0]).toMatchObject({ exact: "world", detached: false, startLine: 1 });

    expect((await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Late" })).status).toBe(409);
  });

  it("sends a diagram anchor to Claude with its diagram element", async () => {
    const diagramAnchor = {
      type: "diagram",
      diagramType: "flowchart-v2",
      elementKind: "edge",
      elementId: null,
      from: "A",
      to: "B",
      label: "go",
      startLine: 1,
      endLine: 4,
      state: "attached",
    };
    expect((await post(`${server.url}api/threads?path=plan.md`, { anchor: diagramAnchor, body: "Rename." })).status).toBe(201);
    expect((await post(`${server.url}api/threads?path=plan.md`, { anchor: { ...diagramAnchor, from: null }, body: "x" })).status).toBe(400);
    await post(`${server.url}api/submit`, {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(submitted[0]!.pendingThreads[0]).toMatchObject({
      exact: "go",
      diagramElement: { diagramType: "flowchart-v2", elementKind: "edge", elementId: null, from: "A", to: "B", label: "go" },
    });
  });

  it("sends diagramElement null for a text anchor", async () => {
    await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "A" });
    await post(`${server.url}api/submit`, {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(submitted[0]!.pendingThreads[0]!.diagramElement).toBeNull();
  });

  it("BR22: a comment on the whole review becomes a pending plan thread, first in order", async () => {
    await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Text comment." });
    const response = await post(`${server.url}api/submit`, { comment: "  Looks good overall.  " });
    expect(await response.json()).toEqual({ pendingCount: 2 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const [first, second] = submitted[0]!.pendingThreads;
    expect(first).toMatchObject({ anchorType: "plan", exact: "", startLine: 1, diagramElement: null });
    expect(first!.messages).toEqual([{ author: "user", body: "Looks good overall." }]);
    expect(second).toMatchObject({ anchorType: "text", exact: "world" });
  });

  it("BR22: an empty review comment creates no thread", async () => {
    expect(await (await post(`${server.url}api/submit`, { comment: "   " })).json()).toEqual({ pendingCount: 0 });
  });

  it("submit marks the sent threads (sentAt), and only those", async () => {
    const sent = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "A" })).json()) as Thread;
    const resolved = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "B" })).json()) as Thread;
    await post(`${server.url}api/threads/${resolved.id}?path=plan.md`, { status: "resolved" }, "PATCH");
    await post(`${server.url}api/submit`, {});
    await wait(20);
    expect(submitted[0]!.outcome).toBe("submitted");
    const threads = readCommentFile(commentFilePathFor(planPath)).threads;
    expect(threads.find((t) => t.id === sent.id)!.sentAt).toMatch(/^\d{4}-/);
    expect(threads.find((t) => t.id === resolved.id)!.sentAt ?? null).toBeNull();
  });

  it("Close ends the review with outcome closed and no threads, then refuses changes", async () => {
    await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Saved." });
    expect((await post(`${server.url}api/close`, {})).status).toBe(200);
    await wait(20);
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ outcome: "closed", pendingThreads: [] });
    expect((await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Late" })).status).toBe(409);
    expect(readCommentFile(commentFilePathFor(planPath)).threads).toHaveLength(1);
  });

  it("deletes a thread that is not sent, and answers 404 for an unknown thread", async () => {
    const thread = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Oops." })).json()) as Thread;
    expect((await fetch(`${server.url}api/threads/${thread.id}?path=plan.md`, { method: "DELETE" })).status).toBe(204);
    expect(readCommentFile(commentFilePathFor(planPath)).threads).toHaveLength(0);
    expect((await fetch(`${server.url}api/threads/${thread.id}?path=plan.md`, { method: "DELETE" })).status).toBe(404);
  });

  it("refuses to delete a sent thread", async () => {
    const thread = (await (await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Sent." })).json()) as Thread;
    await post(`${server.url}api/submit`, {});
    await wait(20);
    const next = await startReviewServer({ targetPath: planPath, projectDir: dir, pageDir: path.join(dir, "page"), onFinish: () => {} });
    try {
      expect((await fetch(`${next.url}api/threads/${thread.id}?path=plan.md`, { method: "DELETE" })).status).toBe(409);
    } finally {
      await next.close();
    }
  });

  it("sends the review state when a page connects", async () => {
    const plan = (await (await fetch(`${server.url}api/file?path=plan.md`)).json()) as FileResponse;
    const events = await openEvents(server.url);
    const state = await events.next();
    expect(state.files).toEqual([{ path: "plan.md", version: plan.version, commentChanges: 0 }]);
    expect(state.fileListVersion).toMatch(/^[0-9a-f]{64}$/);
    events.close();
  });

  it("pushes a new content version when the plan file changes on disk", async () => {
    await fetch(`${server.url}api/file?path=plan.md`);
    const events = await openEvents(server.url);
    const first = await events.next();
    fs.writeFileSync(planPath, "Hello changed world\n");
    const second = await events.next();
    expect(second.files[0]!.version).not.toBe(first.files[0]!.version);
    expect(second.files[0]!.commentChanges).toBe(0);
    const plan = (await (await fetch(`${server.url}api/file?path=plan.md`)).json()) as FileResponse;
    expect(plan.version).toBe(second.files[0]!.version);
    events.close();
  });

  it("counts external comment changes, but not the server's own writes", async () => {
    await fetch(`${server.url}api/file?path=plan.md`);
    const events = await openEvents(server.url);
    await events.next();
    await post(`${server.url}api/threads?path=plan.md`, { anchor, body: "Own write." });
    await wait(150);
    const plan = (await (await fetch(`${server.url}api/file?path=plan.md`)).json()) as FileResponse;
    expect(plan.commentChanges).toBe(0);

    const file = readCommentFile(commentFilePathFor(planPath));
    file.threads = [];
    fs.writeFileSync(commentFilePathFor(planPath), JSON.stringify(file));
    expect((await events.next()).files[0]).toMatchObject({ commentChanges: 1 });
    events.close();
  });

  it("ends the review as disconnected when no page is connected for the disconnect time", async () => {
    const results: ReviewResult[] = [];
    const short = await startReviewServer({
      targetPath: planPath,
      projectDir: dir,
      pageDir: path.join(dir, "page"),
      onFinish: (r) => results.push(r),
      disconnectMs: 100,
    });
    try {
      const events = await openEvents(short.url);
      await events.next();
      events.close();
      await wait(50);
      expect(results).toHaveLength(0);
      await wait(150);
      expect(results).toEqual([expect.objectContaining({ outcome: "disconnected", pendingThreads: [] })]);
    } finally {
      await short.close();
    }
  });

  it("does not end the review when a page reconnects in time", async () => {
    const results: ReviewResult[] = [];
    const short = await startReviewServer({
      targetPath: planPath,
      projectDir: dir,
      pageDir: path.join(dir, "page"),
      onFinish: (r) => results.push(r),
      disconnectMs: 150,
    });
    try {
      const first = await openEvents(short.url);
      await first.next();
      first.close();
      await wait(50);
      const second = await openEvents(short.url);
      await second.next();
      await wait(250);
      expect(results).toHaveLength(0);
      second.close();
    } finally {
      await short.close();
    }
  });

  it("BR10: submit with zero pending threads is allowed", async () => {
    expect(await (await post(`${server.url}api/submit`, {})).json()).toEqual({ pendingCount: 0 });
  });
});
