// Client of the review server HTTP API.
// URLs are relative, so they stay under the `/<session token>/` path of the page (CLI-2).

import type {
  Anchor,
  ApproveResponse,
  FileResponse,
  PatchThreadRequest,
  SessionResponse,
  SubmitResponse,
  Thread,
} from "../shared/schema.ts";

/** An HTTP error of the review server, with its status code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new ApiError(response.status, json.error ?? `${method} ${url} failed with HTTP ${response.status}.`);
  return json as T;
}

const q = (path: string) => `?path=${encodeURIComponent(path)}`;
const threadUrl = (path: string, id: string, suffix = "") => `api/threads/${encodeURIComponent(id)}${suffix}${q(path)}`;

export const api = {
  session: () => request<SessionResponse>("GET", "api/session"),
  file: (path: string) => request<FileResponse>("GET", `api/file${q(path)}`),
  createThread: (path: string, anchor: Anchor, body: string) =>
    request<Thread>("POST", `api/threads${q(path)}`, { anchor, body }),
  addMessage: (path: string, threadId: string, body: string) =>
    request<Thread>("POST", threadUrl(path, threadId, "/messages"), { body }),
  patchThread: (path: string, threadId: string, patch: PatchThreadRequest) =>
    request<Thread>("PATCH", threadUrl(path, threadId), patch),
  deleteThread: (path: string, threadId: string) => request<object>("DELETE", threadUrl(path, threadId)),
  submit: (comment: string, decision?: "implement" | "discuss") =>
    request<SubmitResponse>("POST", "api/submit", decision ? { comment, decision } : { comment }),
  approve: (path: string, version: string, approved: boolean) =>
    request<ApproveResponse>("POST", `api/approve${q(path)}`, { version, approved }),
  close: () => request<object>("POST", "api/close", {}),
};
