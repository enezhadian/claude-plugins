// Data contracts of the plan, section 7 and section 8.
// The Zod schemas are the single source of truth: TypeScript types come from them.

import { z } from "zod";

export const ANCHOR_CONTEXT_LENGTH = 32; // BR2

const isoTimestamp = z.iso.datetime();

const nonBlankText = z.string().refine((s) => s.trim().length > 0, {
  message: "must not be empty or only whitespace",
});

const lineRange = {
  startLine: z.int().min(1),
  endLine: z.int().min(1),
  state: z.enum(["attached", "detached"]),
};

const endNotBeforeStart = {
  check: (a: { startLine: number; endLine: number }) => a.endLine >= a.startLine,
  params: { message: "endLine must not be less than startLine", path: ["endLine"] },
};

/** Text anchor (BR2). An absent `type` means `text`. */
export const TextAnchorSchema = z
  .object({
    type: z.literal("text").optional(),
    exact: nonBlankText, // BR1
    prefix: z.string().max(ANCHOR_CONTEXT_LENGTH),
    suffix: z.string().max(ANCHOR_CONTEXT_LENGTH),
    ...lineRange,
    /** The anchored text before the last anchor carry-over. Absent or null: no carry-over. */
    previousExact: z.string().nullable().optional(),
    /** True for a deleted-text anchor: text of the review snapshot that is not in the current content. */
    deleted: z.boolean().optional(),
  })
  .strict()
  .refine(endNotBeforeStart.check, endNotBeforeStart.params);

export const ELEMENT_KINDS = ["node", "edge", "participant", "message", "note", "labelled"] as const;

/** Diagram anchor (BR20, section 7.3). */
export const DiagramAnchorSchema = z
  .object({
    type: z.literal("diagram"),
    diagramType: z.string().min(1),
    elementKind: z.enum(ELEMENT_KINDS),
    elementId: z.string().min(1).nullable(),
    from: z.string().min(1).nullable(),
    to: z.string().min(1).nullable(),
    label: z.string(),
    ...lineRange,
  })
  .strict()
  .refine(endNotBeforeStart.check, endNotBeforeStart.params)
  .refine(
    (a) => {
      const hasId = a.elementId !== null;
      const hasEnds = a.from !== null && a.to !== null;
      const hasNoEnds = a.from === null && a.to === null;
      switch (a.elementKind) {
        case "node":
        case "participant":
          return hasId && hasNoEnds;
        case "edge":
        case "message":
          return !hasId && hasEnds;
        case "note":
          return !hasId && hasNoEnds;
        case "labelled":
          return !hasId && hasNoEnds && a.label.trim().length > 0;
      }
    },
    { message: "the element key does not match the element kind (table 5.1)" },
  );

/** Plan anchor: a comment on the whole review (BR22). The line range is the whole plan. */
export const PlanAnchorSchema = z
  .object({ type: z.literal("plan"), ...lineRange })
  .strict()
  .refine(endNotBeforeStart.check, endNotBeforeStart.params);

export const AnchorSchema = z.union([TextAnchorSchema, DiagramAnchorSchema, PlanAnchorSchema]);

/** Block link: one range of source lines of the file at the time of a Claude reply, with its text. */
export const BlockLinkSchema = z
  .object({
    startLine: z.int().min(1),
    endLine: z.int().min(1),
    markdown: nonBlankText,
  })
  .strict()
  .refine(endNotBeforeStart.check, endNotBeforeStart.params);

export const MessageSchema = z
  .object({
    id: z.uuid(),
    author: z.enum(["user", "claude"]),
    body: nonBlankText,
    createdAt: isoTimestamp,
    /** Block links of a Claude reply. Absent: none. */
    blocks: z.array(BlockLinkSchema).optional(),
  })
  .strict()
  .refine((m) => m.blocks === undefined || m.author === "claude", {
    message: "only Claude replies have block links",
    path: ["blocks"],
  });

/** No longer used. Read for older comment files; the store removes it at the next write. */
const BlockVersionSchema = z
  .object({
    markdown: z.string(),
    startLine: z.int().min(1),
    endLine: z.int().min(1),
    recordedAt: isoTimestamp,
  })
  .strict();

/** Tweak record: a tweak made while the plan was `implemented` (WF-35). */
export const TweakSchema = z
  .object({ description: nonBlankText, createdAt: isoTimestamp })
  .strict();

/** Review snapshot: the content of the file when the previous review ended. */
export const SnapshotSchema = z
  .object({
    markdown: z.string(),
    version: z.string().regex(/^[0-9a-f]{64}$/),
    savedAt: isoTimestamp,
  })
  .strict();

export const ThreadSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["open", "resolved"]),
    anchor: AnchorSchema,
    messages: z.array(MessageSchema).min(1),
    createdAt: isoTimestamp,
    /** Time of the first Submit that sent the thread to Claude. Absent or null: not sent. */
    sentAt: isoTimestamp.nullable().optional(),
    /** No longer used (removed at the next write). */
    blockVersions: z.array(BlockVersionSchema).optional(),
  })
  .strict()
  .refine((t) => t.messages[0]?.author === "user", {
    message: "the first message must be from the user",
    path: ["messages"],
  });

export const CommentFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    planFile: z.string().min(1),
    threads: z.array(ThreadSchema),
    reviewSnapshot: SnapshotSchema.nullable().optional(),
    /** Plan status (lifecycle BR1). Plans only: docs files have no status. Absent: `in-review`. */
    status: z.enum(["in-review", "approved", "implementing", "implemented"]).optional(),
    /** SHA-256 hash of the file content when the status was set (lifecycle BR2). */
    statusContentSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
    statusChangedAt: isoTimestamp.nullable().optional(),
    /** Plan content when the plan became `implementing` (locked plan). */
    lockedMarkdown: z.string().nullable().optional(),
    /** True after a pivot: the plan went from `implementing` or `implemented` back to `in-review`, and its code stays. Absent: false. */
    implementationStarted: z.boolean().optional(),
    /** Tweaks made while the plan was `implemented`, for its consolidation. Kept after a pivot. Absent: none. */
    tweaks: z.array(TweakSchema).optional(),
    /** Deprecated: replaced by `tweaks`. The store moves the records at the next write. */
    quickChanges: z.array(TweakSchema).optional(),
    /** Deprecated: replaced by `lockedMarkdown`. The store moves the value at the next write. */
    implementedMarkdown: z.string().nullable().optional(),
  })
  .strict()
  .refine((f) => new Set(f.threads.map((t) => t.id)).size === f.threads.length, {
    message: "thread IDs must be unique",
    path: ["threads"],
  });

export type TextAnchor = z.infer<typeof TextAnchorSchema>;
export type DiagramAnchor = z.infer<typeof DiagramAnchorSchema>;
export type PlanAnchor = z.infer<typeof PlanAnchorSchema>;
export type Anchor = z.infer<typeof AnchorSchema>;
export type AnchorType = "text" | "diagram" | "plan";

export function anchorType(anchor: Anchor): AnchorType {
  return anchor.type ?? "text";
}
export type ElementKind = DiagramAnchor["elementKind"];

export function isDiagramAnchor(anchor: Anchor): anchor is DiagramAnchor {
  return anchor.type === "diagram";
}
export type Message = z.infer<typeof MessageSchema>;
export type BlockLink = z.infer<typeof BlockLinkSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;
export type Thread = z.infer<typeof ThreadSchema>;
export type CommentFile = z.infer<typeof CommentFileSchema>;
export type Tweak = z.infer<typeof TweakSchema>;

// HTTP API request bodies (section 8).

export const CreateThreadRequestSchema = z
  .object({ anchor: AnchorSchema, body: nonBlankText })
  .strict();

export const AddMessageRequestSchema = z.object({ body: nonBlankText }).strict();

/** The optional comment on the whole review, and the decision when there are no comments (lifecycle BR4). */
export const SubmitRequestSchema = z
  .object({ comment: z.string().optional(), decision: z.enum(["implement", "discuss"]).optional() })
  .strict();

export const CloseRequestSchema = z.object({}).strict();

/** Approve button: the content version that the page shows, and approve (true, default) or undo (false). */
export const ApproveRequestSchema = z
  .object({ version: z.string().regex(/^[0-9a-f]{64}$/), approved: z.boolean().optional() })
  .strict();

export const PatchThreadRequestSchema = z
  .object({
    status: z.enum(["open", "resolved"]).optional(),
    anchor: AnchorSchema.optional(),
  })
  .strict()
  .refine((p) => p.status !== undefined || p.anchor !== undefined, {
    message: "status or anchor is required",
  });

export type CreateThreadRequest = z.infer<typeof CreateThreadRequestSchema>;
export type AddMessageRequest = z.infer<typeof AddMessageRequestSchema>;
export type PatchThreadRequest = z.infer<typeof PatchThreadRequestSchema>;
export type SubmitRequest = z.infer<typeof SubmitRequestSchema>;

// HTTP API responses.

export type FileRole = "review" | "view-only";

/** One entry of the navigation pane. */
export interface SessionFile {
  /** Path relative to the project directory, with `/` separators. */
  path: string;
  role: FileRole;
  /** Content version on disk. */
  version: string;
  /** Content version of the review snapshot. Null if none. */
  reviewVersion: string | null;
  openThreads: number;
  /** Count of pending threads, for the Submit button. */
  pendingThreads: number;
  /** Effective status of a plan. Null for any other file: only plans have a status. */
  status: Status | null;
}

export interface SessionResponse {
  targetPath: string;
  targetKind: "file" | "directory";
  /** True if the review target is one plan file: only then the submit dialog offers Implement now. */
  targetIsPlan: boolean;
  startFile: string;
  /** Files of the review target, in navigation order. */
  files: SessionFile[];
  /** Linked files opened in this review, in the order of opening. */
  linkedFiles: SessionFile[];
}

export interface FileResponse {
  path: string;
  role: FileRole;
  markdown: string;
  /** Content version: SHA-256 hash of `markdown`. */
  version: string;
  /** Count of external comment changes at the time of the response. */
  commentChanges: number;
  /** Null for a view-only file. */
  commentFile: CommentFile | null;
  /** The content that the saved anchors refer to. Null if none. */
  anchorBase: string | null;
}

/** Review state, pushed on the event stream. */
export interface ReviewState {
  files: Array<{ path: string; version: string; commentChanges: number }>;
  fileListVersion: string;
}

export type ReviewOutcome = "submitted" | "closed" | "disconnected";
export type Status = "in-review" | "approved" | "implementing" | "implemented";
export type ReviewDecision = "comments" | "implement" | "discuss";

export interface ApproveResponse {
  status: Status;
}

export interface SubmitResponse {
  pendingCount: number;
}

// Review result (stdout of the review subcommand).

export interface ReviewResult {
  /** How the review ended. Only `submitted` has pending threads. */
  outcome: ReviewOutcome;
  targetPath: string;
  /** Review decision (lifecycle BR4). Null unless the outcome is `submitted`. */
  decision: ReviewDecision | null;
  /** Status of the review target plan after the review. Null if the review target is not one plan file. */
  status: Status | null;
  /** Absolute paths of the files that became `approved` in this review, in the order of approval. */
  approvedFiles: string[];
  pendingThreads: Array<{
    filePath: string;
    threadId: string;
    anchorType: AnchorType;
    exact: string;
    startLine: number;
    endLine: number;
    detached: boolean;
    /** True for a comment on deleted text. */
    deleted: boolean;
    diagramElement: Pick<
      DiagramAnchor,
      "diagramType" | "elementKind" | "elementId" | "from" | "to" | "label"
    > | null;
    messages: Array<{ author: Message["author"]; body: string }>;
  }>;
}
