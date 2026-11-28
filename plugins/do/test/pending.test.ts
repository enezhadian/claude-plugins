import { describe, expect, it } from "vitest";
import { isPending, orderedPendingThreads } from "../src/shared/pending.ts";
import type { Message, Thread } from "../src/shared/schema.ts";

let counter = 0;

function message(author: Message["author"]): Message {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`,
    author,
    body: `${author} message`,
    createdAt: "2026-11-11T10:00:00.000Z",
  };
}

function thread(
  name: string,
  options: { startLine: number; status?: Thread["status"]; detached?: boolean; authors?: Message["author"][] },
): Thread {
  return {
    id: name,
    status: options.status ?? "open",
    anchor: {
      exact: name,
      prefix: "",
      suffix: "",
      startLine: options.startLine,
      endLine: options.startLine,
      state: options.detached ? "detached" : "attached",
    },
    messages: (options.authors ?? ["user"]).map(message),
    createdAt: "2026-11-11T10:00:00.000Z",
  };
}

describe("pending threads", () => {
  it("BR8: a user reply after a Claude reply makes the thread pending again", () => {
    expect(isPending(thread("a", { startLine: 1, authors: ["user"] }))).toBe(true);
    expect(isPending(thread("a", { startLine: 1, authors: ["user", "claude"] }))).toBe(false);
    expect(isPending(thread("a", { startLine: 1, authors: ["user", "claude", "user"] }))).toBe(true);
  });

  it("resolved threads are never pending", () => {
    expect(isPending(thread("a", { startLine: 1, status: "resolved" }))).toBe(false);
  });

  it("BR9: orders by start line and puts detached threads last", () => {
    const threads = [
      thread("detached-early", { startLine: 1, detached: true }),
      thread("line-20", { startLine: 20 }),
      thread("resolved", { startLine: 2, status: "resolved" }),
      thread("waiting-for-user", { startLine: 3, authors: ["user", "claude"] }),
      thread("line-5", { startLine: 5 }),
      thread("detached-late", { startLine: 40, detached: true }),
    ];
    expect(orderedPendingThreads(threads).map((t) => t.id)).toEqual([
      "line-5",
      "line-20",
      "detached-early",
      "detached-late",
    ]);
  });
});
