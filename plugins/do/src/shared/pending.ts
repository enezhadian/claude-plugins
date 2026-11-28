// Pending thread logic, shared by the review server and the review page.
// No runtime dependencies, so the page bundle stays small.

import type { Thread } from "./schema.ts";

/** A pending thread is open and its last message is from the user (section 3, BR8). */
export function isPending(thread: Thread): boolean {
  return thread.status === "open" && thread.messages.at(-1)?.author === "user";
}

/** Order group of a thread: comments on the whole review, then attached, then detached threads (BR9). */
function group(thread: Thread): number {
  if (thread.anchor.type === "plan") return 0;
  return thread.anchor.state === "detached" ? 2 : 1;
}

/**
 * Pending threads (BR9): comments on the whole review first, then in plan order by
 * source start line; detached threads come last.
 */
export function orderedPendingThreads(threads: readonly Thread[]): Thread[] {
  return threads
    .filter(isPending)
    .map((thread, index) => ({ thread, index }))
    .sort((a, b) => {
      return (
        group(a.thread) - group(b.thread) ||
        a.thread.anchor.startLine - b.thread.anchor.startLine ||
        a.index - b.index
      );
    })
    .map(({ thread }) => thread);
}
