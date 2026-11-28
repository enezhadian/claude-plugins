// Review server (section 6.3, HTTP API in section 8).
// Every path is under `/<session token>/`, so every request carries the token (BR15).

import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { z } from "zod";
import { isPending, orderedPendingThreads } from "../shared/pending.ts";
import {
  AddMessageRequestSchema,
  ApproveRequestSchema,
  CreateThreadRequestSchema,
  PatchThreadRequestSchema,
  SubmitRequestSchema,
  CloseRequestSchema,
  anchorType,
  isDiagramAnchor,
  type ApproveResponse,
  type FileResponse,
  type FileRole,
  type ReviewDecision,
  type ReviewOutcome,
  type Status,
  type ReviewResult,
  type ReviewState,
  type SessionFile,
  type SessionResponse,
  type SubmitResponse,
} from "../shared/schema.ts";
import {
  isInReviewDirectory,
  isInside,
  listMarkdownFiles,
  resolveProjectFile,
  startFileOf,
  toProjectPath,
} from "./files.ts";
import { effectiveStatus, isLockedStatus, isPlan, planStatus, setStatus } from "./status.ts";
import {
  StoreError,
  addMessage,
  commentFilePathFor,
  contentVersion,
  createThread,
  deleteThread,
  fileHash,
  markSent,
  patchThread,
  dataDirectory,
  readCommentFileOrEmpty,
  saveReviewSnapshot,
  useProjectDirectory,
} from "./store.ts";

export { contentVersion };

const MAX_BODY_BYTES = 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".map": "application/json; charset=utf-8",
};

const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // Mermaid writes inline styles into its SVG output.
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

export interface ReviewServerOptions {
  /** Absolute path of the review target: a Markdown file or a directory (BR1). */
  targetPath: string;
  /** Absolute path of the project directory (BR2). */
  projectDir: string;
  pageDir: string;
  /** Called once, after the review ends with Submit, Close or disconnect. */
  onFinish: (result: ReviewResult) => void;
  /** Time with no connected page before the review ends as `disconnected`. Default 15 s. */
  disconnectMs?: number;
  /** Quiet time after a file change event before the server checks the files. Default 100 ms. */
  debounceMs?: number;
}

export interface ReviewServer {
  url: string;
  close: () => Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * The review result. `files` are the review files in result order (BR26). Threads with a plan
 * anchor come first, then the threads of each file in the order of CLI-7.
 */
export function buildReviewResult(
  targetPath: string,
  files: readonly string[],
  outcome: ReviewOutcome = "submitted",
  decision: ReviewDecision | null = null,
  approvedFiles: readonly string[] = [],
): ReviewResult {
  const status = targetStatus(targetPath, files);
  const approved = [...approvedFiles];
  if (outcome !== "submitted") {
    return { outcome, targetPath, decision: null, status, approvedFiles: approved, pendingThreads: [] };
  }
  const items = files.flatMap((filePath) =>
    orderedPendingThreads(readCommentFileOrEmpty(filePath).threads).map((t) => {
      const a = t.anchor;
      return {
        filePath,
        threadId: t.id,
        anchorType: anchorType(a),
        exact: isDiagramAnchor(a) ? a.label : a.type === "plan" ? "" : a.exact,
        startLine: a.startLine,
        endLine: a.endLine,
        detached: a.state === "detached",
        deleted: a.type !== "plan" && !isDiagramAnchor(a) && a.deleted === true,
        diagramElement: isDiagramAnchor(a)
          ? {
              diagramType: a.diagramType,
              elementKind: a.elementKind,
              elementId: a.elementId,
              from: a.from,
              to: a.to,
              label: a.label,
            }
          : null,
        messages: t.messages.map((m) => ({ author: m.author, body: m.body })),
      };
    }),
  );
  return {
    outcome,
    targetPath,
    decision: decision ?? (items.length > 0 ? "comments" : "discuss"),
    status,
    approvedFiles: approved,
    pendingThreads: [...items.filter((i) => i.anchorType === "plan"), ...items.filter((i) => i.anchorType !== "plan")],
  };
}

/** Status of the review target: the plan status, or null if the target is not one plan file (workflow BR24). */
function targetStatus(targetPath: string, _files: readonly string[]): Status | null {
  return fs.statSync(targetPath).isFile() ? planStatus(targetPath) : null;
}

/** Starts the server on 127.0.0.1 and a port that the operating system assigns (CLI-1). */
export async function startReviewServer(options: ReviewServerOptions): Promise<ReviewServer> {
  const token = randomBytes(32).toString("base64url");
  const tokenBytes = Buffer.from(token);
  const { targetPath, projectDir } = options;
  useProjectDirectory(projectDir);
  const targetKind = fs.statSync(targetPath).isDirectory() ? "directory" : "file";
  const disconnectMs = options.disconnectMs ?? 15_000;
  const debounceMs = options.debounceMs ?? 100;
  let finished = false;

  // ---------- Files of the review (BR1–BR4, BR9) ----------

  const listTargetFiles = () => (targetKind === "directory" ? listMarkdownFiles(targetPath) : [targetPath]);
  let targetFiles = listTargetFiles();
  const startFile = targetKind === "directory" ? startFileOf(targetPath, targetFiles) : targetPath;
  if (!startFile) throw new Error(`The directory has no Markdown file: ${targetPath}`);
  /** Linked files opened in this review, in the order of opening. */
  const linked: string[] = [];
  /** The content that the server last gave to a page, per file (anchor base content, BR21). */
  const served = new Map<string, string>();
  /** Files that became `approved` in this review, in the order of approval. */
  const approvedFiles: string[] = [];

  /** Sets the status `approved` with the content the page showed, and records the file. */
  function approve(absolute: string, markdown: string): void {
    const before = effectiveStatus(absolute);
    setStatus(absolute, "approved", markdown);
    ownWrite(absolute);
    if (before !== "approved" && !approvedFiles.includes(absolute)) approvedFiles.push(absolute);
  }
  /** Undo (workflow BR28): sets an `approved` plan back to `in-review`, and removes it from `approvedFiles`. */
  function unapprove(absolute: string): void {
    setStatus(absolute, "in-review");
    ownWrite(absolute);
    const index = approvedFiles.indexOf(absolute);
    if (index >= 0) approvedFiles.splice(index, 1);
  }

  const rel = (absolute: string) => toProjectPath(projectDir, absolute);
  const listVersion = (files: readonly string[]) => contentVersion(files.map(rel).sort().join("\n"));
  let fileListVersion = listVersion(targetFiles);

  function roleOf(absolute: string): FileRole {
    // A locked plan (implementing or implemented) never changes, so it gets no comments.
    if (isPlan(projectDir, absolute) && isLockedStatus(readCommentFileOrEmpty(absolute).status)) return "view-only";
    if (targetFiles.includes(absolute) || isInReviewDirectory(projectDir, absolute)) return "review";
    return "view-only";
  }

  /** Review files in result order: the review target, then the linked review files (BR26). */
  function resultFiles(): string[] {
    return [...targetFiles, ...linked.filter((f) => roleOf(f) === "review")];
  }

  function readMarkdown(absolute: string): string {
    return fs.readFileSync(absolute, "utf8");
  }

  /** BR2: the file named by the `path` query parameter. 404 for any other file. */
  function fileFromQuery(url: URL, needRole?: FileRole): string {
    const absolute = resolveProjectFile(projectDir, url.searchParams.get("path") ?? "");
    if (!absolute || (needRole && roleOf(absolute) !== needRole)) throw new HttpError(404, "Not found.");
    return absolute;
  }

  function sessionFile(absolute: string): SessionFile {
    const role = roleOf(absolute);
    const file = role === "review" ? readCommentFileOrEmpty(absolute) : null;
    let version = "";
    try {
      version = contentVersion(readMarkdown(absolute));
    } catch {
      // The file is missing for a moment. The next review state shows the change.
    }
    return {
      path: rel(absolute),
      role,
      version,
      reviewVersion: file?.reviewSnapshot?.version ?? null,
      openThreads: file?.threads.filter((t) => t.status === "open").length ?? 0,
      pendingThreads: file?.threads.filter(isPending).length ?? 0,
      status: planStatus(absolute),
    };
  }

  // ---------- Review state and change detection (BR28) ----------

  const diskVersions = new Map<string, string>();
  const commentChanges = new Map<string, number>();
  /** Hash of each comment file after the last read or write of this server. */
  const ownCommentHashes = new Map<string, string>();
  const streams = new Set<http.ServerResponse>();
  let everConnected = false;
  let disconnectTimer: NodeJS.Timeout | undefined;
  let debounceTimer: NodeJS.Timeout | undefined;

  function reviewState(): ReviewState {
    return {
      files: [...served.keys()].map((absolute) => ({
        path: rel(absolute),
        version: diskVersions.get(absolute) ?? "",
        commentChanges: commentChanges.get(absolute) ?? 0,
      })),
      fileListVersion,
    };
  }

  function sendState(res: http.ServerResponse): void {
    res.write(`data: ${JSON.stringify(reviewState())}\n\n`);
  }

  /** Records that this server itself just wrote or read the comment file. */
  function ownWrite(absolute: string): void {
    ownCommentHashes.set(absolute, fileHash(commentFilePathFor(absolute)));
  }

  function checkFiles(): void {
    if (finished) return;
    let changed = false;
    for (const absolute of served.keys()) {
      try {
        const current = contentVersion(readMarkdown(absolute));
        if (current !== diskVersions.get(absolute)) {
          diskVersions.set(absolute, current);
          changed = true;
        }
      } catch {
        // The file is missing for a moment, e.g. while an editor replaces it. The next event checks again.
      }
      const commentHash = fileHash(commentFilePathFor(absolute));
      if (commentHash !== ownCommentHashes.get(absolute)) {
        ownCommentHashes.set(absolute, commentHash);
        commentChanges.set(absolute, (commentChanges.get(absolute) ?? 0) + 1);
        changed = true;
      }
    }
    if (targetKind === "directory") {
      try {
        const files = listTargetFiles();
        const version = listVersion(files);
        if (version !== fileListVersion) {
          targetFiles = files;
          fileListVersion = version;
          changed = true;
        }
      } catch {
        // The directory is missing for a moment.
      }
    }
    if (changed) for (const res of streams) sendState(res);
  }

  const watchers: fs.FSWatcher[] = [];
  const watchedDirs = new Set<string>();

  function onWatchEvent(): void {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(checkFiles, debounceMs);
  }

  /** Watches a directory, not the files, because many editors save a file by replacing it. */
  function watch(dir: string, recursive: boolean): void {
    watchedDirs.add(dir);
    try {
      const watcher = fs.watch(dir, { recursive }, onWatchEvent);
      watcher.on("error", (error) => console.error("do: file watch failed:", error.message));
      watchers.push(watcher);
    } catch (error) {
      console.error("do: file watch failed:", (error as Error).message);
    }
  }

  function ensureWatched(absolute: string): void {
    const dir = path.dirname(absolute);
    if (watchedDirs.has(dir)) return;
    if (targetKind === "directory" && isInside(targetPath, dir)) return;
    watch(dir, false);
  }

  if (targetKind === "directory") watch(targetPath, true);
  else watch(path.dirname(targetPath), false);
  // Comment files are in the data directory (CLI-10).
  const dataDir = dataDirectory();
  fs.mkdirSync(dataDir, { recursive: true });
  watch(dataDir, true);

  function openStream(res: http.ServerResponse): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
    });
    res.write("retry: 1000\n\n");
    sendState(res);
    streams.add(res);
    everConnected = true;
    clearTimeout(disconnectTimer);
    res.on("close", () => {
      streams.delete(res);
      // CLI-12: with no connected page for a while, the page was closed with no button.
      if (streams.size === 0 && everConnected && !finished) {
        disconnectTimer = setTimeout(() => finish("disconnected"), disconnectMs);
      }
    });
  }

  // ---------- End of the review (CLI-3, CLI-13, BR10) ----------

  function finish(outcome: ReviewOutcome, respond?: (done: () => void) => void, decision: ReviewDecision | null = null): void {
    if (finished) return;
    finished = true;
    clearTimeout(disconnectTimer);
    // BR10: the review snapshot of each review file that a page loaded, before the result is printed.
    for (const [absolute, markdown] of served) {
      if (roleOf(absolute) !== "review") continue;
      try {
        saveReviewSnapshot(absolute, markdown);
      } catch (error) {
        console.error(`do: cannot save the review snapshot of ${absolute}:`, (error as Error).message);
      }
    }
    const result = buildReviewResult(targetPath, resultFiles(), outcome, decision, approvedFiles);
    if (outcome === "submitted") {
      for (const filePath of resultFiles()) {
        const ids = result.pendingThreads.filter((t) => t.filePath === filePath).map((t) => t.threadId);
        markSent(filePath, ids); // CLI-13
      }
    }
    const done = () => options.onFinish(result);
    if (respond) respond(done);
    else done();
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      const status =
        error instanceof HttpError
          ? error.status
          : error instanceof StoreError
            ? storeErrorStatus(error)
            : 500;
      if (status === 500) console.error("do: internal error:", error);
      if (!res.headersSent) sendJson(res, status, { error: (error as Error).message });
      else res.end();
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const [first = "", ...rest] = url.pathname.split("/").slice(1);
    if (!tokenMatches(first)) throw new HttpError(404, "Not found.");

    if (rest.length === 0) {
      res.writeHead(308, { Location: `/${token}/` }).end();
      return;
    }
    const route = rest.join("/");
    const method = req.method ?? "GET";

    if (method === "GET" && route === "") return sendFile(res, "index.html");
    if (method === "GET" && route.startsWith("assets/")) return sendFile(res, route);

    if (route === "api/session" && method === "GET") {
      const body: SessionResponse = {
        targetPath: rel(targetPath),
        targetKind,
        targetIsPlan: targetKind === "file" && isPlan(projectDir, targetPath),
        startFile: rel(startFile!),
        files: targetFiles.map(sessionFile),
        linkedFiles: linked.map(sessionFile),
      };
      return sendJson(res, 200, body);
    }

    if (route === "api/file" && method === "GET") {
      const absolute = fileFromQuery(url);
      const role = roleOf(absolute);
      const markdown = readMarkdown(absolute);
      const commentFile = role === "review" ? readCommentFileOrEmpty(absolute) : null;
      const anchorBase = role === "review" ? (served.get(absolute) ?? commentFile?.reviewSnapshot?.markdown ?? null) : null;
      served.set(absolute, markdown);
      diskVersions.set(absolute, contentVersion(markdown));
      ownWrite(absolute); // The page now shows this comment file content.
      if (!targetFiles.includes(absolute) && !linked.includes(absolute)) linked.push(absolute);
      ensureWatched(absolute);
      const body: FileResponse = {
        path: rel(absolute),
        role,
        markdown,
        version: contentVersion(markdown),
        commentChanges: commentChanges.get(absolute) ?? 0,
        commentFile,
        anchorBase,
      };
      return sendJson(res, 200, body);
    }

    // CLI-3: after Submit, Close or disconnect, the server refuses every change.
    if (finished) throw new HttpError(409, "The review has ended.");

    if (route === "api/events" && method === "GET") return openStream(res);

    if (route === "api/threads" && method === "POST") {
      const absolute = fileFromQuery(url, "review");
      const input = await readJson(req, CreateThreadRequestSchema);
      const created = createThread(absolute, input.anchor, input.body);
      ownWrite(absolute);
      return sendJson(res, 201, created);
    }

    const messages = /^api\/threads\/([^/]+)\/messages$/.exec(route);
    if (messages && method === "POST") {
      const absolute = fileFromQuery(url, "review");
      const input = await readJson(req, AddMessageRequestSchema);
      const updated = addMessage(absolute, decodeURIComponent(messages[1]!), "user", input.body);
      ownWrite(absolute);
      return sendJson(res, 200, updated);
    }

    const thread = /^api\/threads\/([^/]+)$/.exec(route);
    if (thread && method === "PATCH") {
      const absolute = fileFromQuery(url, "review");
      const input = await readJson(req, PatchThreadRequestSchema);
      const updated = patchThread(absolute, decodeURIComponent(thread[1]!), input);
      ownWrite(absolute);
      return sendJson(res, 200, updated);
    }
    if (thread && method === "DELETE") {
      const absolute = fileFromQuery(url, "review");
      deleteThread(absolute, decodeURIComponent(thread[1]!)); // STORE-7
      ownWrite(absolute);
      res.writeHead(204, { "Cache-Control": "no-store" }).end();
      return;
    }

    // Approve button (workflow BR28): approves one plan, or undoes its approval; the review stays open.
    if (route === "api/approve" && method === "POST") {
      const absolute = fileFromQuery(url, "review");
      if (!isPlan(projectDir, absolute)) throw new HttpError(404, "Only plans have a status.");
      const input = await readJson(req, ApproveRequestSchema);
      if (input.approved === false) {
        if (effectiveStatus(absolute) !== "approved") throw new HttpError(409, "The plan is not approved.");
        unapprove(absolute);
        const body: ApproveResponse = { status: effectiveStatus(absolute) };
        return sendJson(res, 200, body);
      }
      const markdown = served.get(absolute);
      const onDisk = contentVersion(readMarkdown(absolute));
      if (markdown === undefined || contentVersion(markdown) !== input.version || onDisk !== input.version) {
        throw new HttpError(409, "The file changed. Reload it before you approve it.");
      }
      if (readCommentFileOrEmpty(absolute).threads.some(isPending)) {
        throw new HttpError(409, "The file has pending threads.");
      }
      approve(absolute, markdown);
      const body: ApproveResponse = { status: effectiveStatus(absolute) };
      return sendJson(res, 200, body);
    }

    if (route === "api/submit" && method === "POST") {
      const input = await readJson(req, SubmitRequestSchema);
      const comment = input.comment?.trim() ?? "";
      if (comment !== "") {
        // BR25: the comment on the whole review goes into the comment file of the start file.
        const lineCount = Math.max(1, readMarkdown(startFile!).split("\n").length);
        createThread(startFile!, { type: "plan", startLine: 1, endLine: lineCount, state: "attached" }, comment);
        ownWrite(startFile!);
      }
      const pendingCount = buildReviewResult(targetPath, resultFiles()).pendingThreads.length;
      // Workflow BR14, BR15: with no comments, the user implements the plan now or continues in Claude Code.
      const decision: ReviewDecision = pendingCount > 0 ? "comments" : (input.decision ?? "discuss");
      if (decision === "implement") {
        const markdown = served.get(targetPath);
        if (targetKind !== "file" || !isPlan(projectDir, targetPath) || roleOf(targetPath) !== "review") {
          throw new HttpError(400, "Implement now needs a review of one plan file.");
        }
        if (markdown === undefined || contentVersion(readMarkdown(targetPath)) !== contentVersion(markdown)) {
          throw new HttpError(409, "The plan changed. Reload it before you implement it.");
        }
        approve(targetPath, markdown);
      }
      const body: SubmitResponse = { pendingCount };
      finish("submitted", (done) => sendJson(res, 200, body, done), decision);
      return;
    }

    if (route === "api/close" && method === "POST") {
      await readJson(req, CloseRequestSchema);
      finish("closed", (done) => sendJson(res, 200, {}, done));
      return;
    }

    throw new HttpError(404, "Not found.");
  }

  function tokenMatches(candidate: string): boolean {
    const bytes = Buffer.from(candidate);
    return bytes.length === tokenBytes.length && timingSafeEqual(bytes, tokenBytes);
  }

  function sendFile(res: http.ServerResponse, relativePath: string): void {
    const root = path.resolve(options.pageDir);
    const filePath = path.resolve(root, relativePath);
    if (!filePath.startsWith(root + path.sep)) throw new HttpError(404, "Not found.");
    let content: Buffer;
    try {
      content = fs.readFileSync(filePath);
    } catch {
      throw new HttpError(404, "Not found.");
    }
    const headers: http.OutgoingHttpHeaders = {
      "Content-Type": CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    };
    if (relativePath === "index.html") headers["Content-Security-Policy"] = PAGE_CSP;
    res.writeHead(200, headers).end(content);
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as { port: number };

  return {
    url: `http://127.0.0.1:${port}/${token}/`,
    close: () =>
      new Promise<void>((resolve) => {
        finished = true;
        clearTimeout(disconnectTimer);
        clearTimeout(debounceTimer);
        for (const watcher of watchers) watcher.close();
        for (const res of streams) res.end();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function storeErrorStatus(error: StoreError): number {
  switch (error.kind) {
    case "not-found":
      return 404;
    case "conflict":
      return 409;
    case "invalid-input":
      return 400;
    case "invalid-file":
      return 500;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, done?: () => void): void {
  res
    .writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    })
    .end(JSON.stringify(body), done);
}

async function readJson<S extends z.ZodType>(req: http.IncomingMessage, schema: S): Promise<z.infer<S>> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw new HttpError(415, "The request body must be JSON.");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "The request body is too large.");
    chunks.push(chunk as Buffer);
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
      .join("; ");
    throw new HttpError(400, `Invalid request: ${details}`);
  }
  return parsed.data;
}
