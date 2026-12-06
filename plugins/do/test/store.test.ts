import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runReply } from "../src/cli/main.ts";
import {
  StoreError,
  addMessage,
  commentFilePathFor,
  createThread,
  deleteThread,
  ensureCommentFile,
  ensureGitignore,
  markSent,
  patchThread,
  blockLinksFor,
  readCommentFile,
  saveReviewSnapshot,
  useProjectDirectory,
} from "../src/cli/store.ts";
import type { Anchor } from "../src/shared/schema.ts";

let dir: string;
let planPath: string;

const anchor: Anchor = {
  exact: "selected text",
  prefix: "before ",
  suffix: " after",
  startLine: 3,
  endLine: 3,
  state: "attached",
};

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-store-")));
  useProjectDirectory(dir);
  planPath = path.join(dir, "plan.md");
  fs.writeFileSync(planPath, "# Plan\n\nbefore selected text after\n");
  ensureCommentFile(planPath);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function expectStoreError(action: () => unknown, kind: StoreError["kind"]): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).kind).toBe(kind);
    return;
  }
  throw new Error("Expected a StoreError");
}

describe("comment store", () => {
  it("BR1: creates an empty comment file in the data directory", () => {
    const file = readCommentFile(commentFilePathFor(planPath));
    expect(commentFilePathFor(planPath)).toBe(path.join(dir, ".do", "plan.md.json"));
    expect(file).toEqual({ schemaVersion: 1, planFile: "plan.md", threads: [] });
    expect(fs.existsSync(path.join(dir, "plan.md.comments.json"))).toBe(false);
  });

  it("BR1, BR2: mirrors the path of the Markdown file, and refuses a file outside the project directory", () => {
    const nested = path.join(dir, "docs", "sub", "a.md");
    fs.mkdirSync(path.dirname(nested), { recursive: true });
    fs.writeFileSync(nested, "# A\n");
    ensureCommentFile(nested);
    expect(fs.existsSync(path.join(dir, ".do", "docs", "sub", "a.md.json"))).toBe(true);
    expect(readCommentFile(commentFilePathFor(nested)).planFile).toBe("docs/sub/a.md");
    expectStoreError(() => commentFilePathFor(path.join(os.tmpdir(), "elsewhere.md")), "invalid-input");
  });

  it("BR3: moves an old comment file next to the Markdown file into the data directory", () => {
    const old = path.join(dir, "old.md");
    fs.writeFileSync(old, "# Old\n");
    const thread = { ...readCommentFile(commentFilePathFor(planPath)), planFile: "old.md" };
    fs.writeFileSync(`${old}.comments.json`, JSON.stringify({ ...thread, reviewSnapshot: null }));
    const moved = commentFilePathFor(old);
    expect(moved).toBe(path.join(dir, ".do", "old.md.json"));
    expect(fs.existsSync(`${old}.comments.json`)).toBe(false);
    expect(readCommentFile(moved).planFile).toBe("old.md");
  });

  it("BR4: adds .do/ to .gitignore once, only in a Git repository", () => {
    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false); // No .git here.
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-git-")));
    try {
      fs.mkdirSync(path.join(repo, ".git"));
      fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules");
      useProjectDirectory(repo);
      const md = path.join(repo, "a.md");
      fs.writeFileSync(md, "# A\n");
      ensureCommentFile(md);
      expect(fs.readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("node_modules\n.do/\n");
      expect(ensureGitignore(repo)).toBe(false);
      expect(fs.readFileSync(path.join(repo, ".gitignore"), "utf8")).toBe("node_modules\n.do/\n");
    } finally {
      useProjectDirectory(dir);
      fs.rmSync(repo, { recursive: true, force: true });
    }
  });

  it("creates an open thread with one user message", () => {
    const thread = createThread(planPath, anchor, "Please clarify.");
    expect(thread.status).toBe("open");
    expect(thread.messages).toHaveLength(1);
    expect(thread.messages[0]).toMatchObject({ author: "user", body: "Please clarify." });
    expect(readCommentFile(commentFilePathFor(planPath)).threads).toEqual([thread]);
  });

  it("BR6: writes atomically and leaves no temporary files", () => {
    createThread(planPath, anchor, "One");
    createThread(planPath, anchor, "Two");
    expect(fs.readdirSync(path.join(dir, ".do")).sort()).toEqual(["plan.md.json"]);
  });

  it("BR6: does not change the file when the new content is invalid", () => {
    const before = fs.readFileSync(commentFilePathFor(planPath), "utf8");
    expect(() => createThread(planPath, { ...anchor, exact: "   " }, "Body")).toThrow();
    expect(fs.readFileSync(commentFilePathFor(planPath), "utf8")).toBe(before);
  });

  it("BR13: rejects a reply to a thread that does not exist", () => {
    expectStoreError(() => addMessage(planPath, "00000000-0000-4000-8000-000000000000", "claude", "Done."), "not-found");
  });

  it("BR13: rejects a reply to a resolved thread", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    patchThread(planPath, thread.id, { status: "resolved" });
    expectStoreError(() => addMessage(planPath, thread.id, "claude", "Done."), "conflict");
  });

  it("rejects an empty reply body", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    expectStoreError(() => addMessage(planPath, thread.id, "claude", " \n "), "invalid-input");
  });

  it("rejects a comment file with an unknown schemaVersion", () => {
    fs.writeFileSync(commentFilePathFor(planPath), JSON.stringify({ schemaVersion: 2, planFile: "plan.md", threads: [] }));
    expectStoreError(() => readCommentFile(commentFilePathFor(planPath)), "invalid-file");
  });

  it("rejects a comment file that is not JSON", () => {
    fs.writeFileSync(commentFilePathFor(planPath), "{");
    expectStoreError(() => ensureCommentFile(planPath), "invalid-file");
  });
});

describe("tweak records (STORE-16)", () => {
  it("moves the records of quickChanges to tweaks at the next write", () => {
    const plan = path.join(dir, "plans", "p.md");
    fs.mkdirSync(path.dirname(plan));
    fs.writeFileSync(plan, "# P\n");
    const record = (description: string) => ({ description, createdAt: "2026-11-11T09:05:00.000Z" });
    const filePath = commentFilePathFor(plan);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      JSON.stringify({ schemaVersion: 1, planFile: "plans/p.md", threads: [], tweaks: [record("a")], quickChanges: [record("b")] }),
    );
    ensureCommentFile(plan);
    createThread(plan, anchor, "x");
    const file = readCommentFile(filePath);
    expect(file.tweaks).toEqual([record("a"), record("b")]);
    expect(file.quickChanges).toBeUndefined();
  });
});

describe("sent threads and delete", () => {
  it("marks threads as sent once, and keeps the first time", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    markSent(planPath, [thread.id]);
    const first = readCommentFile(commentFilePathFor(planPath)).threads[0]!.sentAt;
    expect(first).toMatch(/^\d{4}-/);
    markSent(planPath, [thread.id]);
    expect(readCommentFile(commentFilePathFor(planPath)).threads[0]!.sentAt).toBe(first);
  });

  it("deletes a thread that is not sent", () => {
    const keep = createThread(planPath, anchor, "Keep.");
    const remove = createThread(planPath, anchor, "Remove.");
    deleteThread(planPath, remove.id);
    expect(readCommentFile(commentFilePathFor(planPath)).threads.map((t) => t.id)).toEqual([keep.id]);
  });

  it("refuses to delete a sent thread or an unknown thread", () => {
    const thread = createThread(planPath, anchor, "Sent.");
    markSent(planPath, [thread.id]);
    expectStoreError(() => deleteThread(planPath, thread.id), "conflict");
    expectStoreError(() => deleteThread(planPath, "00000000-0000-4000-8000-000000000000"), "not-found");
  });
});

describe("reply subcommand", () => {
  it("BR12: appends one message with author claude", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    runReply([planPath, thread.id], "Changed section 2.\n");
    const stored = readCommentFile(commentFilePathFor(planPath)).threads[0]!;
    expect(stored.messages.map((m) => m.author)).toEqual(["user", "claude"]);
    expect(stored.messages[1]!.body).toBe("Changed section 2.\n");
  });

  it("BR13: fails on a resolved thread", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    patchThread(planPath, thread.id, { status: "resolved" });
    expect(() => runReply([planPath, thread.id], "Done.")).toThrow(/resolved/);
  });

  it("fails when the plan or the thread ID is missing", () => {
    expect(() => runReply([path.join(dir, "missing.md"), "x"], "Done.")).toThrow(/does not exist/);
    expect(() => runReply([planPath], "Done.")).toThrow(/thread ID is missing/);
  });
});

describe("block links and review snapshot", () => {
  it("BR2: the reply subcommand saves block links with the source text of the ranges", () => {
    fs.writeFileSync(planPath, "# Plan\n\nbefore selected text after\n\nNew section.\n");
    const thread = createThread(planPath, anchor, "Fix this.");
    runReply([planPath, thread.id, "--blocks", "3, 5"], "Changed it.");
    const message = readCommentFile(commentFilePathFor(planPath)).threads[0]!.messages[1]!;
    expect(message.blocks).toEqual([
      { startLine: 3, endLine: 3, markdown: "before selected text after" },
      { startLine: 5, endLine: 5, markdown: "New section." },
    ]);
    runReply([planPath, thread.id, "--blocks=1-3"], "More.");
    expect(readCommentFile(commentFilePathFor(planPath)).threads[0]!.messages[2]!.blocks![0]!.endLine).toBe(3);
  });

  it("BR2: rejects ranges outside the file, blank ranges and links on a whole-review comment", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    expect(() => runReply([planPath, thread.id, "--blocks", "2-99"], "x")).toThrow(/outside the file/);
    expect(() => runReply([planPath, thread.id, "--blocks", "2"], "x")).toThrow(/only whitespace/);
    expect(() => runReply([planPath, thread.id, "--blocks", "a-b"], "x")).toThrow(/Invalid line range/);
    const whole = createThread(planPath, { type: "plan", startLine: 1, endLine: 3, state: "attached" }, "Overall.");
    expect(() => runReply([planPath, whole.id, "--blocks", "1"], "x")).toThrow(/no block links/);
    expect(() => blockLinksFor("a\n", "0")).toThrow(/outside/);
  });

  it("BR14: removes old block versions at the next write", () => {
    const thread = createThread(planPath, anchor, "Fix this.");
    const file = readCommentFile(commentFilePathFor(planPath));
    file.threads[0]!.blockVersions = [{ markdown: "x", startLine: 1, endLine: 1, recordedAt: new Date().toISOString() }];
    fs.writeFileSync(commentFilePathFor(planPath), JSON.stringify(file));
    expect(readCommentFile(commentFilePathFor(planPath)).threads[0]!.blockVersions).toHaveLength(1);
    addMessage(planPath, thread.id, "user", "More.");
    expect(readCommentFile(commentFilePathFor(planPath)).threads[0]!.blockVersions).toBeUndefined();
  });

  it("saves and replaces the review snapshot", () => {
    saveReviewSnapshot(planPath, "one");
    saveReviewSnapshot(planPath, "two");
    const snapshot = readCommentFile(commentFilePathFor(planPath)).reviewSnapshot!;
    expect(snapshot.markdown).toBe("two");
    expect(snapshot.version).toMatch(/^[0-9a-f]{64}$/);
  });
});
