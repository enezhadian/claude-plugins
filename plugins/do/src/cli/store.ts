// Comment store module (section 6.6).
// Every operation reads the comment file, validates it, applies the change,
// validates the result and writes it atomically (BR6). All file access is
// synchronous, so two operations in one process never interleave.

import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  CommentFileSchema,
  type Anchor,
  type BlockLink,
  type CommentFile,
  type Message,
  type PatchThreadRequest,
  type Thread,
} from "../shared/schema.ts";

export type StoreErrorKind = "invalid-file" | "not-found" | "conflict" | "invalid-input";

export class StoreError extends Error {
  constructor(
    readonly kind: StoreErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "StoreError";
  }
}

let projectDirectory = process.cwd();

/** Sets the project directory, under which the data directory `.do/` is. */
export function useProjectDirectory(dir: string): void {
  projectDirectory = path.resolve(dir);
}

export function dataDirectory(): string {
  return path.join(projectDirectory, ".do");
}

/** Path of a Markdown file relative to the project directory, with `/` separators (BR1, BR2). */
function projectRelative(planPath: string): string {
  const relative = path.relative(projectDirectory, path.resolve(planPath));
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new StoreError("invalid-input", `The file is outside the project directory ${projectDirectory}: ${planPath}`);
  }
  return relative.split(path.sep).join("/");
}

/**
 * BR1: the comment file of a Markdown file is `.do/<path>.json`, where `<path>` is the
 * path of the Markdown file relative to the project directory. BR3: an old comment file next to the
 * Markdown file (`<file>.comments.json`) moves there first.
 */
export function commentFilePathFor(planPath: string): string {
  const relative = projectRelative(planPath);
  const filePath = path.join(dataDirectory(), ...relative.split("/")) + ".json";
  const old = `${path.resolve(planPath)}.comments.json`;
  if (!fs.existsSync(filePath) && fs.existsSync(old)) {
    ensureDataDirectory(path.dirname(filePath));
    fs.renameSync(old, filePath);
    const file = readCommentFile(filePath);
    file.planFile = relative;
    writeAtomically(filePath, file);
  }
  return filePath;
}

export function emptyCommentFile(planPath: string): CommentFile {
  return { schemaVersion: 1, planFile: projectRelative(planPath), threads: [] };
}

/** Creates a directory in the data directory. A new data directory gets the `.gitignore` entry (BR4). */
function ensureDataDirectory(dir: string): void {
  const created = !fs.existsSync(dataDirectory());
  fs.mkdirSync(dir, { recursive: true });
  if (created) ensureGitignore(projectDirectory);
}

/**
 * BR4: in a Git repository (the project directory has `.git`), `.gitignore` has a line `.do/`.
 * Creates `.gitignore` if needed, and only adds a line at the end. Returns true if it changed the file.
 */
export function ensureGitignore(projectDir: string): boolean {
  if (!fs.existsSync(path.join(projectDir, ".git"))) return false;
  const gitignore = path.join(projectDir, ".gitignore");
  const current = fs.existsSync(gitignore) ? fs.readFileSync(gitignore, "utf8") : "";
  if (current.split(/\r?\n/).some((line) => line.trim() === ".do/" || line.trim() === ".do")) return false;
  fs.writeFileSync(gitignore, `${current}${current === "" || current.endsWith("\n") ? "" : "\n"}.do/\n`);
  return true;
}

export function readCommentFile(filePath: string): CommentFile {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    throw new StoreError("invalid-file", `Cannot read ${filePath}: ${(error as Error).message}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new StoreError("invalid-file", `${filePath} is not valid JSON: ${(error as Error).message}`);
  }
  return validate(json, filePath);
}

/** Reads the comment file of a plan. Creates an empty one if it does not exist. */
export function ensureCommentFile(planPath: string): CommentFile {
  const filePath = commentFilePathFor(planPath);
  if (!fs.existsSync(filePath)) {
    const file = emptyCommentFile(planPath);
    writeAtomically(filePath, file);
    return file;
  }
  return readCommentFile(filePath);
}

export function createThread(planPath: string, anchor: Anchor, body: string): Thread {
  return update(planPath, (file) => {
    const now = new Date().toISOString();
    const thread: Thread = {
      id: randomUUID(),
      status: "open",
      anchor,
      messages: [newMessage("user", body, now)],
      createdAt: now,
    };
    file.threads.push(thread);
    return thread;
  });
}

/** Appends a message. Rejects an unknown or resolved thread (BR13). */
export function addMessage(
  planPath: string,
  threadId: string,
  author: Message["author"],
  body: string,
  blocks?: BlockLink[],
): Thread {
  if (body.trim().length === 0) {
    throw new StoreError("invalid-input", "The message body is empty.");
  }
  return update(planPath, (file) => {
    const thread = findThread(file, threadId);
    if (thread.status === "resolved") {
      throw new StoreError("conflict", `Thread ${threadId} is resolved. It does not accept replies.`);
    }
    if (blocks && blocks.length > 0 && thread.anchor.type === "plan") {
      throw new StoreError("invalid-input", "A comment on the whole review gets no block links.");
    }
    const message = newMessage(author, body, new Date().toISOString());
    if (blocks && blocks.length > 0) message.blocks = blocks;
    thread.messages.push(message);
    return thread;
  });
}

/**
 * Block links from line ranges (`12-14,30`, 1-based) of the Markdown content (BR2).
 * Fails for a range outside the content, or with only whitespace.
 */
export function blockLinksFor(markdown: string, spec: string): BlockLink[] {
  const lines = markdown.split("\n");
  return spec
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const match = /^(\d+)(?:-(\d+))?$/.exec(part);
      if (!match) throw new StoreError("invalid-input", `Invalid line range: ${part}`);
      const startLine = Number(match[1]);
      const endLine = Number(match[2] ?? match[1]);
      if (startLine < 1 || endLine < startLine || endLine > lines.length) {
        throw new StoreError("invalid-input", `Line range ${part} is outside the file (1-${lines.length}).`);
      }
      const text = lines.slice(startLine - 1, endLine).join("\n");
      if (text.trim() === "") throw new StoreError("invalid-input", `Line range ${part} has only whitespace.`);
      return { startLine, endLine, markdown: text };
    });
}

export function patchThread(planPath: string, threadId: string, patch: PatchThreadRequest): Thread {
  return update(planPath, (file) => {
    const thread = findThread(file, threadId);
    if (patch.status !== undefined) thread.status = patch.status;
    if (patch.anchor !== undefined) thread.anchor = patch.anchor;
    return thread;
  });
}

/** Marks the threads as sent, at the first Submit that sends them to Claude. */
export function markSent(planPath: string, threadIds: readonly string[]): void {
  if (threadIds.length === 0) return;
  update(planPath, (file) => {
    const now = new Date().toISOString();
    for (const thread of file.threads) {
      if (threadIds.includes(thread.id) && !thread.sentAt) thread.sentAt = now;
    }
  });
}

/** Deletes a thread that was never sent to Claude. */
export function deleteThread(planPath: string, threadId: string): void {
  update(planPath, (file) => {
    const thread = findThread(file, threadId);
    if (thread.sentAt) {
      throw new StoreError("conflict", `Thread ${threadId} was sent to Claude. It cannot be deleted.`);
    }
    file.threads = file.threads.filter((t) => t.id !== threadId);
  });
}

/** Content version: SHA-256 hash of the content. */
export function contentVersion(markdown: string): string {
  return createHash("sha256").update(markdown).digest("hex");
}

/** Saves the review snapshot of a Markdown file. Replaces the earlier one. */
export function saveReviewSnapshot(planPath: string, markdown: string): void {
  update(planPath, (file) => {
    file.reviewSnapshot = { markdown, version: contentVersion(markdown), savedAt: new Date().toISOString() };
  });
}

/** Reads the comment file of a Markdown file, or an empty one if it does not exist. Never writes. */
export function readCommentFileOrEmpty(planPath: string): CommentFile {
  const filePath = commentFilePathFor(planPath);
  return fs.existsSync(filePath) ? readCommentFile(filePath) : emptyCommentFile(planPath);
}

/** SHA-256 hash of the file bytes, or an empty string if the file does not exist. */
export function fileHash(filePath: string): string {
  try {
    return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
  } catch {
    return "";
  }
}

function update<T>(planPath: string, mutate: (file: CommentFile) => T): T {
  const filePath = commentFilePathFor(planPath);
  const file = fs.existsSync(filePath) ? readCommentFile(filePath) : emptyCommentFile(planPath);
  const result = mutate(file);
  for (const thread of file.threads) delete thread.blockVersions; // BR14: no longer used.
  // `implementedMarkdown` is replaced by `lockedMarkdown`.
  if (file.implementedMarkdown !== undefined) {
    if (file.lockedMarkdown == null && file.implementedMarkdown !== null) file.lockedMarkdown = file.implementedMarkdown;
    delete file.implementedMarkdown;
  }
  // `quickChanges` is replaced by `tweaks`; its records are appended to `tweaks`.
  if (file.quickChanges !== undefined) {
    file.tweaks = [...(file.tweaks ?? []), ...file.quickChanges];
    delete file.quickChanges;
  }
  if (!isPlanPath(planPath)) removeStatusFields(file);
  storeStatusChange(planPath, file);
  writeAtomically(filePath, file);
  return result;
}

/** True for a Markdown file in `plans/` of the project directory. Only plans have a status. */
export function isPlanPath(filePath: string): boolean {
  const relative = path.relative(path.join(projectDirectory, "plans"), path.resolve(filePath));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative) && filePath.endsWith(".md");
}

/** Docs files and other files have no status: the store removes the status fields at the next write. */
function removeStatusFields(file: CommentFile): void {
  delete file.status;
  delete file.statusContentSha256;
  delete file.statusChangedAt;
  delete file.lockedMarkdown;
  delete file.implementationStarted;
  delete file.tweaks;
  delete file.quickChanges;
}

/** Lifecycle BR3: an approved file whose content changed is stored as `in-review` at the next write. */
function storeStatusChange(planPath: string, file: CommentFile): void {
  if (file.status !== "approved") return;
  let content: string;
  try {
    content = fs.readFileSync(planPath, "utf8");
  } catch {
    return;
  }
  if (contentVersion(content) === file.statusContentSha256) return;
  file.status = "in-review";
  file.statusContentSha256 = null;
  file.statusChangedAt = new Date().toISOString();
}

/** Applies a change to the comment file of a Markdown file, with the same validation and atomic write. */
export function updateCommentFile(planPath: string, mutate: (file: CommentFile) => void): void {
  update(planPath, mutate);
}

/** Writes Markdown content atomically (lifecycle BR7, restore only). */
export function writeMarkdownAtomically(filePath: string, content: string): void {
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, content);
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}

function findThread(file: CommentFile, threadId: string): Thread {
  const thread = file.threads.find((t) => t.id === threadId);
  if (!thread) throw new StoreError("not-found", `Thread ${threadId} does not exist.`);
  return thread;
}

function newMessage(author: Message["author"], body: string, createdAt: string): Message {
  return { id: randomUUID(), author, body, createdAt };
}

function validate(json: unknown, filePath: string): CommentFile {
  const parsed = CommentFileSchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new StoreError("invalid-file", `${filePath} is not a valid comment file: ${details}`);
  }
  return parsed.data;
}

/** BR6: write to a temporary file in the same directory, flush it, then rename. */
function writeAtomically(filePath: string, file: CommentFile): void {
  const valid = validate(file, filePath);
  ensureDataDirectory(path.dirname(filePath));
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(tempPath, "w");
    try {
      fs.writeSync(fd, `${JSON.stringify(valid, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    fs.rmSync(tempPath, { force: true });
    throw error;
  }
}
