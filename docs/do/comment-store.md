# Comment store and comment file

## 1. Purpose

The comment store module is the only code that reads and writes comment files. It keeps each comment file valid and never partly written. A comment file holds the threads and the review snapshot of one Markdown file, and for a plan also its status and its tweak records. Domain concepts are in [OVERVIEW.md](OVERVIEW.md#3-domain-concepts).

## 2. Component

| Aspect | Spec |
|---|---|
| Kind | Module of the `do` CLI. |
| Consumes | Operations from the review server, the `reply` subcommand and the workflow subcommands: create a thread, add a message (with block links), change the status or the anchor of a thread, mark threads as sent, delete a thread, save the review snapshot, set the status of a plan, append a tweak record to a plan. |
| Produces | The comment file. |
| Contract | Every operation reads the comment file, validates it, applies the change, validates the result and writes it. File access is synchronous, so two operations in one process never interleave. Errors have a kind: invalid file, not found, conflict or invalid input. |
| Rules | STORE-1 to STORE-16 |

## 3. Business rules

| # | Rule |
|---|---|
| STORE-1 | The store writes the comment file atomically: it writes a temporary file in the same directory, flushes it, then renames it. A failed write leaves the old file unchanged. |
| STORE-2 | The store validates the file against the schema of section 4 on each read and each write. It rejects a file that is not JSON, that has an unknown `schemaVersion`, or that does not match the schema. |
| STORE-3 | A new thread has status `open` and one message from the user. |
| STORE-4 | The store adds a message only to an open thread that exists, and only with a body that is not empty or only whitespace. |
| STORE-5 | A thread is pending when its status is `open` and its last message is from the user. So a user reply after a Claude reply makes the thread pending again. |
| STORE-6 | A thread is sent when it was in a submitted review result. The store marks it with `sentAt` once, at the first Submit that sends it, and never changes that time. |
| STORE-7 | The store deletes only a thread that is not sent. Delete of a sent thread fails with a conflict error; delete of an unknown thread fails with a not-found error. |
| STORE-8 | Only a Claude message has block links. A thread with a plan anchor gets no block links. The store never changes or deletes a block link. |
| STORE-9 | The store reads the thread field `blockVersions` of older comment files, and removes it at the next write. |
| STORE-10 | At each write, if the stored status is `approved` and the content hash of the Markdown file differs from `statusContentSha256`, the store sets the status `in-review` ([workflow.md](workflow.md), WF-3). |
| STORE-11 | The comment file of a Markdown file is `.do/<path>.json` in the project directory, where `<path>` is the path of the Markdown file relative to the project directory. So the paths of the comment files mirror the paths of the Markdown files. A comment file name ends with `.md.json`, so it is never the tweak marker `tweak.json` ([workflow.md](workflow.md), WF-34). A Markdown file outside the project directory has no comment file: the store refuses it with an invalid-input error. |
| STORE-12 | When the store reads or writes the comment file of a Markdown file, and the file of STORE-11 does not exist but an old comment file `<Markdown file>.comments.json` next to it exists, the store first moves the old file to the comment file of STORE-11 and sets its `planFile`. |
| STORE-13 | When the store creates the data directory, and the project directory has `.git` (a directory or a file), the store makes sure that `.gitignore` in the project directory has a line `.do/`. It creates `.gitignore` if it does not exist, and adds the line at the end if no line is `.do/` or `.do`. It never changes other lines. The CLI `init` applies the same rule ([workflow.md](workflow.md), WF-22). |
| STORE-14 | The store reads the field `implementedMarkdown` of older comment files as `lockedMarkdown`. At the next write, it moves the value to `lockedMarkdown` and removes `implementedMarkdown`. |
| STORE-15 | Only plans (Markdown files in `plans/`) have status fields (`status`, `statusContentSha256`, `statusChangedAt`, `lockedMarkdown`, `implementationStarted`, `tweaks`). At each write of the comment file of any other file, the store removes these fields ([workflow.md](workflow.md), WF-1). |
| STORE-16 | The field `quickChanges` of older comment files holds tweak records. At each write of the comment file of a plan, the store appends its records to `tweaks` and removes it. |

## 4. Data

Store: the comment file, persisted directly in the data directory at `.do/<path>.json` (STORE-11). JSON, indented by 2 spaces. A comment file exists for each Markdown file that has threads or a review snapshot, and for each plan with a status. Git ignores the data directory (STORE-13), so comment files are local to one working copy.

```mermaid
erDiagram
    COMMENT_FILE ||--o{ THREAD : contains
    COMMENT_FILE ||--o| SNAPSHOT : "has (review snapshot)"
    COMMENT_FILE ||--o{ TWEAK : "has (plans only)"
    THREAD ||--|| ANCHOR : has
    THREAD ||--|{ MESSAGE : contains
    MESSAGE ||--o{ BLOCK_LINK : "has (Claude only)"
```

### 4.1 Comment file

| Field | Type | Meaning |
|---|---|---|
| `schemaVersion` | integer | Version of this schema. Value 1. |
| `planFile` | string | Path of the Markdown file, relative to the project directory, with `/` separators (STORE-11). |
| `threads` | array of Thread | All threads for the file. Thread IDs are unique. |
| `reviewSnapshot` | Snapshot or null | Review snapshot of the file ([cli.md](cli.md), CLI-18). Absent or null: none. |
| `status` | enum `in-review` \| `approved` \| `implementing` \| `implemented` | Status of the plan ([workflow.md](workflow.md), WF-1). Absent: `in-review`. Plans only (STORE-15). |
| `statusContentSha256` | string (hex) or null | SHA-256 hash of the file content when the status was set (WF-2). Null for `in-review`. |
| `statusChangedAt` | string (ISO 8601 UTC) or null | Time the status was set. |
| `lockedMarkdown` | string or null | Plan content when the plan became `implementing` ([workflow.md](workflow.md), WF-6, WF-7). Null for `in-review` and `approved`. |
| `implementationStarted` | boolean | True after a pivot of an `implementing` or `implemented` plan, until the plan becomes `implemented` ([workflow.md](workflow.md), WF-28, WF-30). Absent: false. |
| `tweaks` | array of Tweak record | Tweaks made while the plan was `implemented` ([workflow.md](workflow.md), WF-35). A pivot keeps them (WF-28). Absent: none. |
| `quickChanges` | array of Tweak record | Older name of `tweaks`; the store moves the records at the next write (STORE-16). |

### 4.2 Snapshot

| Field | Type | Meaning |
|---|---|---|
| `markdown` | string | The content. |
| `version` | string (hex) | Content version of `markdown`. |
| `savedAt` | string (ISO 8601 UTC) | Time of the save. |

### 4.3 Thread

| Field | Type | Meaning |
|---|---|---|
| `id` | string (UUID v4) | Unique thread ID. |
| `status` | enum `open` \| `resolved` | Set by the user only ([cli.md](cli.md), CLI-6). |
| `anchor` | Anchor | Location in the file. |
| `messages` | array of Message, min 1 | Conversation, oldest first. The first message is from the user. |
| `createdAt` | string (ISO 8601 UTC) | Creation time. |
| `sentAt` | string (ISO 8601 UTC) or null | Time of the first Submit that sent the thread to Claude (STORE-6). Absent or null: not sent. |

### 4.4 Anchor

| Field | Type | Anchor type | Meaning |
|---|---|---|---|
| `type` | enum `text` \| `diagram` \| `plan` | all | Anchor type. Absent means `text`. A `plan` anchor is a comment on the whole review; it has only the fields marked "all". |
| `exact` | string, not blank | `text` | Selected rendered text ([review-page.md](review-page.md), PAGE-6). |
| `prefix` | string, ≤ 32 chars | `text` | Rendered text just before `exact`. |
| `suffix` | string, ≤ 32 chars | `text` | Rendered text just after `exact`. |
| `previousExact` | string or null | `text` | The anchored text before the last anchor carry-over ([review-page.md](review-page.md), PAGE-21). Absent or null: no carry-over. |
| `deleted` | boolean | `text` | True for a deleted-text anchor (PAGE-24). Absent: false. |
| `diagramType` | string | `diagram` | Mermaid's own ID of the diagram type, as Mermaid detects it from the source. |
| `elementKind` | enum `node` \| `edge` \| `participant` \| `message` \| `note` \| `labelled` | `diagram` | Element kind ([review-page.md](review-page.md#4-selectable-diagram-elements)). |
| `elementId` | string or null | `diagram` | Element key for the kinds `node` and `participant`. Null for other kinds. |
| `from` | string or null | `diagram` | First part of the element key for the kinds `edge` and `message`. Null for other kinds. |
| `to` | string or null | `diagram` | Second part of the element key for the kinds `edge` and `message`. Null for other kinds. |
| `label` | string | `diagram` | Rendered label of the element. May be empty, except for the kind `labelled`. |
| `startLine` | integer, ≥ 1 | all | `text`: first Markdown source line of the blocks that contain the selection (for a deleted-text anchor: of the current block at the deletion). `diagram`: first line of the Mermaid code block. `plan`: 1. At last anchoring. |
| `endLine` | integer, ≥ `startLine` | all | Last such source line. `plan`: the last line of the file. |
| `state` | enum `attached` \| `detached` | all | Result of the last re-anchoring. |

The key fields of a diagram anchor must match its kind: `elementId` only for `node` and `participant`; `from` and `to` only for `edge` and `message`; none for `note` and `labelled`.

### 4.5 Message

| Field | Type | Meaning |
|---|---|---|
| `id` | string (UUID v4) | Unique message ID. |
| `author` | enum `user` \| `claude` | Who wrote it. |
| `body` | string (Markdown), not blank | Message text. |
| `createdAt` | string (ISO 8601 UTC) | Creation time. |
| `blocks` | array of Block link | Block links of a Claude reply (STORE-8). Absent: none. |

### 4.6 Block link

| Field | Type | Meaning |
|---|---|---|
| `startLine`, `endLine` | integer, ≥ 1 | Source line range in the file at the time of the reply. |
| `markdown` | string, not blank | Source text of those lines at the time of the reply. |

### 4.7 Tweak record

| Field | Type | Meaning |
|---|---|---|
| `description` | string (Markdown), not blank | What the tweak changed, from Claude. |
| `createdAt` | string (ISO 8601 UTC) | Time of the CLI `tweak end`. |

## 5. Known limitations

| # | Limitation |
|---|---|
| L1 | Threads, review snapshots, statuses and tweak records are not shared between people or computers. Each working copy has its own. |
| L2 | A renamed or moved Markdown file loses its comment file, because the path of the comment file comes from the path of the Markdown file (STORE-11). |
| L3 | A comment file that a user committed to Git before stays in Git until the user removes it there. The `.gitignore` entry does not remove tracked files. |
