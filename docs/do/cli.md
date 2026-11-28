# `do` CLI and review server

## 1. Purpose

The `do` CLI is the Node.js program of the plugin (`dist/do.js`). Its `review` subcommand serves the review page for a Markdown file or a directory through a local review server, pushes changes of the files on disk to the page, and gives the review result to Claude. Its `reply` subcommand adds Claude's replies with block links. Its workflow subcommands (`init`, `plan`, `spike`, `status`, `restore`, `archive`, `quick`, `hook`) are in [workflow.md](workflow.md). Domain concepts are in [OVERVIEW.md](OVERVIEW.md#3-domain-concepts).

## 2. Components

### 2.1 `review` subcommand

| Aspect | Spec |
|---|---|
| Consumes | Review target path: a Markdown file or a directory (CLI-14). Markdown files (read only). Comment files. |
| Produces | Starts the review server. Opens the default web browser at the page URL and prints the URL to stderr (lines start with `do:`). When the review ends (CLI-3): the review result (section 5.1) as JSON on stdout, exit code 0. |
| Contract | Exit code 1 and a message on stderr if the target does not exist, is outside the project directory, is not a Markdown file or a directory with Markdown files, is a locked plan, or if a comment file is invalid or a locked plan was changed ([workflow.md](workflow.md), WF-7). Runs until the review ends or until it is stopped. If the browser does not open, the URL on stderr stays usable. |
| Rules | CLI-1, CLI-2, CLI-3, CLI-14 |

### 2.2 Review server (inside the `review` process)

| Aspect | Spec |
|---|---|
| Consumes | HTTP requests and event stream connections from the review page. File watch events for the review target and the opened linked files. |
| Produces | Review page assets. Session, file contents, threads. Review state events. Changes to comment files, through the comment store ([comment-store.md](comment-store.md)). Review snapshots and statuses at the end of a review. The review result, given to the `review` subcommand when the review ends. |
| Contract | HTTP API in section 4. Error responses are JSON with an error message: 400 invalid input, 404 not found, 409 conflict, 413 body too large, 415 not JSON. The file watch and the event streams end with the process. |
| Rules | CLI-1 to CLI-20, CLI-22, CLI-23 |

### 2.3 `reply` subcommand

| Aspect | Spec |
|---|---|
| Consumes | Markdown file path and thread ID (arguments). Optional `--blocks <ranges>`. Reply body as Markdown text on stdin (stdin avoids shell-quoting errors). The current Markdown file. |
| Produces | One new message with author `claude` at the end of the thread, with its block links. Exit code 0. |
| Contract | Exit code 1 and a message on stderr if the file or its comment file does not exist, the thread does not exist or is resolved, the body is empty, or a range is invalid (CLI-21). |
| Rules | CLI-6, CLI-21, STORE-4, STORE-8 |

## 3. Business rules

### 3.1 Server and review end

| # | Rule |
|---|---|
| CLI-1 | The review server listens on 127.0.0.1 only, on a free port that the operating system assigns. |
| CLI-2 | Every path of the review server is under `/<session token>/`. The token is 32 random bytes, new for each review. A request without the correct token gets 404. This blocks requests from other web sites. |
| CLI-3 | The review ends with Submit (outcome `submitted`), Close (outcome `closed`) or disconnect (outcome `disconnected`, CLI-12). Then the process writes the review result to stdout and exits; it writes the result at no other time. Only outcome `submitted` has pending threads. In the short time before the exit, the server refuses every request that would change threads with 409, so no change arrives after Claude has the review result. |
| CLI-4 | The review page HTML has a strict Content Security Policy: scripts, fonts and connections only from the review server; inline styles allowed for Mermaid SVG output. All responses have `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`. |
| CLI-5 | Request bodies must be JSON (`Content-Type: application/json`), at most 1 MB, and valid against the request schema. |
| CLI-6 | Only the review page creates threads, deletes threads and changes thread status, through the HTTP API. The `reply` subcommand only adds messages from Claude. |
| CLI-7 | The review result has only pending threads ([comment-store.md](comment-store.md), STORE-5). Threads with a plan anchor come first. Then come the files of the review target in navigation order (CLI-16), then the linked review files in the order the user opened them. Inside each file, threads are in order of source start line, and detached threads come last. |
| CLI-8 | Submit with a comment on the whole review that is not empty first creates a thread with a plan anchor (lines 1 to the last line) in the comment file of the start file, then builds the review result. |

### 3.2 Change detection, disconnect and sent marks

| # | Rule |
|---|---|
| CLI-9 | The server watches the review target (for a directory: with its subdirectories), the directories of the opened linked files, and the data directory (with its subdirectories). It watches directories, not files, because many editors save a file by replacing it. After 100 ms with no further change event (debounce), it computes the content version of each loaded file, checks each comment file (CLI-10), and for a directory target the version of its file list. |
| CLI-10 | A comment file change is external if the SHA-256 hash of the comment file differs from the hash after the last read or write of the server itself. The server counts external changes per file. |
| CLI-11 | The server sends the review state on the event stream when a page connects, and after each detected change. |
| CLI-12 | When no page has been connected to the event stream for 15 seconds, and at least one page was connected before, the review ends with outcome `disconnected`. A reload reconnects well within this time. |
| CLI-13 | At Submit, the server marks every thread in the review result as sent ([comment-store.md](comment-store.md), STORE-6), before the process prints the result. |

### 3.3 Review target and files

| # | Rule |
|---|---|
| CLI-14 | The review target is a Markdown file or a directory inside the project directory. For a directory, the files of the review target are all files with the extension `.md` in it and its subdirectories; entries whose name starts with `.` are skipped, and symbolic links are not followed. A directory with no Markdown file is an error. A locked plan is refused ([workflow.md](workflow.md), WF-7). |
| CLI-15 | The server serves a Markdown file only if it has the extension `.md` and its real path (after `..` and symbolic links are resolved) is inside the project directory. For all other paths it answers 404. |
| CLI-16 | The start file is the target file; for a directory, `OVERVIEW.md` directly in it if it exists, else the first file in navigation order. Navigation order: in each directory, `OVERVIEW.md` first, then the other files in code-point order of the name, then the subdirectories in code-point order, with the same rule inside each. |
| CLI-17 | A file is a review file if it is a file of the review target, or a linked file in `docs/` or `plans/` of the project directory (or their subdirectories). A locked plan is never a review file. Every other file is a view-only file: the server gives it with no comment file, and refuses thread requests for it with 404. |
| CLI-18 | When a review ends (any outcome), the server saves, for each review file that a page loaded in this review, the content that a page loaded last, as the review snapshot of that file ([comment-store.md](comment-store.md)). It replaces the earlier review snapshot. The save happens before the process prints the review result. |
| CLI-19 | The file response of a review file has the anchor base content: the content that the server last gave to a page in this review, else the review snapshot. |
| CLI-20 | The review decision is `comments` if the review result has pending threads. Else it is the decision that the page sends (`implement` or `discuss`), with `discuss` as the default. On `implement`, the server sets the status `approved` for the review target plan, with the hash of the content that the page loaded ([workflow.md](workflow.md), WF-5). It changes no other file. It answers 400 if the review target is not one plan file, and 409 if the plan changed on disk. The value `approve` is invalid (400). |
| CLI-22 | The approve request (approve button, [review-page.md](review-page.md), PAGE-40) changes the approval of one plan, and the review stays open. With `approved` true or absent, the server sets the status `approved` with the hash of the content that it last gave to a page; it answers 409 if the request version differs from that content or from the content on disk, or if the plan has pending threads. With `approved` false, the server sets the status `in-review`; it answers 409 if the plan is not `approved`. It answers 404 if the file is not a review file or not a plan. |
| CLI-23 | The review result lists in `approvedFiles` the plans that became `approved` in this review, by the approve request or by the decision `implement`, in the order of approval. A plan that was `approved` before is not in the list. An approval that is undone in the same review removes the plan from the list. |

### 3.4 Replies

| # | Rule |
|---|---|
| CLI-21 | The `reply` option `--blocks` takes source line ranges (`<start>-<end>` or `<line>`, 1-based, comma-separated). For each range, the subcommand reads the lines from the current file and saves them in the message as a block link: the line range and the source text. It fails if a range is invalid, outside the file or only whitespace, or if the thread has a plan anchor. |

## 4. HTTP API

All paths are under `/<session token>/` (CLI-2). All bodies are JSON. `{path}` is a file path relative to the project directory, URL-encoded.

| Method + path | Input | Output |
|---|---|---|
| `GET /` | — | Review page HTML. |
| `GET /assets/*` | — | Page JS, CSS, KaTeX fonts and Mermaid chunks. |
| `GET /api/session` | — | Session response (section 5.2). |
| `GET /api/file?path={path}` | — | File response (section 5.3). 404 by CLI-15. |
| `GET /api/events` | — | Event stream (HTML Server-Sent Events) of review state events (section 5.5, CLI-11). |
| `POST /api/threads?path={path}` | Anchor, first message body | New Thread (status 201). 404 if `{path}` is not a review file. |
| `POST /api/threads/{id}/messages?path={path}` | Message body | Updated Thread (author `user`). |
| `PATCH /api/threads/{id}?path={path}` | `status` and/or `anchor` (at least one) | Updated Thread. |
| `DELETE /api/threads/{id}?path={path}` | — | 204 on delete. 409 for a sent thread. 404 for an unknown thread (STORE-7). |
| `POST /api/approve?path={path}` | Approve request (section 5.6) | Approve response (section 5.6). 404 or 409 by CLI-22. |
| `POST /api/submit` | Optional `comment` on the whole review (CLI-8); optional `decision` `implement` or `discuss` (CLI-20) | Submit response (section 5.4). Then the review ends with outcome `submitted` (CLI-3). |
| `POST /api/close` | — | Empty object. Then the review ends with outcome `closed` (CLI-3). |

## 5. Data

None of these datasets is persisted. Threads, anchors, messages and block links are specified in [comment-store.md](comment-store.md#4-data).

### 5.1 Review result (stdout of `review`)

| Field | Type | Meaning |
|---|---|---|
| `outcome` | enum `submitted` \| `closed` \| `disconnected` | How the review ended (CLI-3). |
| `targetPath` | string | Absolute path of the review target. |
| `decision` | enum `comments` \| `implement` \| `discuss`, or null | Review decision (CLI-20). Null unless the outcome is `submitted`. |
| `status` | enum `in-review` \| `approved` \| `implementing` \| `implemented`, or null | Status of the review target plan after the review. Null if the review target is not one plan file ([workflow.md](workflow.md), WF-1). |
| `approvedFiles` | array of string | Absolute paths of the plans that became `approved` in this review, in the order of approval (CLI-23). |
| `pendingThreads` | array | Pending threads, ordered by CLI-7. Empty unless the outcome is `submitted`. Each item has the fields below. |
| `pendingThreads[].filePath` | string | Absolute path of the Markdown file of the thread. |
| `pendingThreads[].threadId` | string | Thread ID, for the `reply` subcommand. |
| `pendingThreads[].anchorType` | enum `text` \| `diagram` \| `plan` | Anchor type. |
| `pendingThreads[].exact` | string | Anchored text. For a diagram anchor: the element label. For a plan anchor: empty. |
| `pendingThreads[].deleted` | boolean | True for a comment on deleted text. |
| `pendingThreads[].diagramElement` | object or null | Null unless the anchor type is `diagram`. Then: {`diagramType`, `elementKind`, `elementId`, `from`, `to`, `label`}. |
| `pendingThreads[].startLine`, `endLine` | integer | Source line range at last anchoring. |
| `pendingThreads[].detached` | boolean | True if the anchor is not found in the file. |
| `pendingThreads[].messages` | array of {`author`, `body`} | Full conversation, oldest first. |

### 5.2 Session response (`GET /api/session`)

| Field | Type | Meaning |
|---|---|---|
| `targetPath` | string | Review target, relative to the project directory. |
| `targetKind` | enum `file` \| `directory` | Kind of the review target. |
| `targetIsPlan` | boolean | True if the review target is one plan file. Only then the submit dialog offers Implement now ([review-page.md](review-page.md), PAGE-13). |
| `startFile` | string | Start file, relative path (CLI-16). |
| `files` | array of Session file | Files of the review target, in navigation order. |
| `linkedFiles` | array of Session file | Linked files opened in this review, in the order of opening. |
| Session file `path` | string | Relative path. |
| Session file `role` | enum `review` \| `view-only` | CLI-17. |
| Session file `version` | string (hex) | Content version on disk. |
| Session file `reviewVersion` | string (hex) or null | Content version of the review snapshot. Null if none. |
| Session file `openThreads` | integer | Count of threads with status `open`. |
| Session file `pendingThreads` | integer | Count of pending threads, for the Submit button. |
| Session file `status` | enum `in-review` \| `approved` \| `implementing` \| `implemented`, or null | Effective status of a plan ([workflow.md](workflow.md), WF-1). Null for any other file. |

### 5.3 File response (`GET /api/file`)

| Field | Type | Meaning |
|---|---|---|
| `path` | string | Relative path. |
| `role` | enum `review` \| `view-only` | CLI-17. |
| `markdown` | string | Current content, read from disk at each request. |
| `version` | string (hex) | Content version of `markdown`. |
| `commentChanges` | integer | External comment change count of the file (CLI-10). |
| `commentFile` | Comment file or null | With the review snapshot and the threads. Null for a view-only file. |
| `anchorBase` | string or null | Anchor base content (CLI-19). Null if none, and for a view-only file. |

### 5.4 Submit response

| Field | Type | Meaning |
|---|---|---|
| `pendingCount` | integer | Number of pending threads in the review result. |

### 5.5 Review state event

| Field | Type | Meaning |
|---|---|---|
| `files` | array of {`path`, `version`, `commentChanges`} | Current content version on disk and external comment change count of each loaded file (CLI-9, CLI-10). |
| `fileListVersion` | string (hex) | SHA-256 hash of the sorted file paths of the review target. |

### 5.6 Approve request and response (`POST /api/approve`)

| Dataset | Field | Type | Meaning |
|---|---|---|---|
| Approve request | `version` | string (hex) | Content version that the page shows (CLI-22). |
| Approve request | `approved` | boolean, optional | True or absent: approve. False: undo the approval (CLI-22). |
| Approve response | `status` | enum `in-review` \| `approved` | Status of the plan after the request. |

## 6. Known limitations

| # | Limitation |
|---|---|
| L1 | Two review processes on the same file at the same time can overwrite each other's changes. The changed-file banner makes this visible ([review-page.md](review-page.md), PAGE-15). |
| L2 | `fs.watch` can miss changes on some network file systems and mounted volumes. Then the page shows no changed-file banner. |
| L3 | A reload that takes more than 15 seconds ends the review with outcome `disconnected` (CLI-12). The saved threads stay. |
| L4 | Links to Markdown files outside the project directory do not open in the review page (CLI-15). |
| L5 | A deleted Markdown file is not listed in the review session. |
| L6 | Each comment file holds a full copy of its Markdown file (the review snapshot). |
