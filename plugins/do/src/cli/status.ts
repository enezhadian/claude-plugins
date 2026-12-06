// Plan and docs status, and the consolidation gate (lifecycle plan BR1–BR3, BR7, BR8, BR12).

import fs from "node:fs";
import path from "node:path";
import type { Status } from "../shared/schema.ts";
import { listMarkdownFiles } from "./files.ts";
import {
  StoreError,
  commentFilePathFor,
  contentVersion,
  isPlanPath,
  readCommentFileOrEmpty,
  updateCommentFile,
} from "./store.ts";

/** The directories of the workflow, in the project directory. */
export function workflowDirs(projectDir: string): { plans: string; docs: string; archive: string } {
  return {
    plans: path.join(projectDir, "plans"),
    docs: path.join(projectDir, "docs"),
    archive: path.join(projectDir, "plans-archive"),
  };
}

function readContent(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * BR1, BR3: the effective status. No stored status is `in-review`. An `approved` file whose
 * content changed since the approval is `in-review`.
 */
export function effectiveStatus(filePath: string): Status {
  const file = readCommentFileOrEmpty(filePath);
  const stored = file.status ?? "in-review";
  if (stored !== "approved") return stored;
  const content = readContent(filePath);
  return content !== null && contentVersion(content) === file.statusContentSha256 ? "approved" : "in-review";
}

/** The effective status of a plan, or null for any other file: only plans have a status (workflow BR23). */
export function planStatus(filePath: string): Status | null {
  return isPlanPath(filePath) ? effectiveStatus(filePath) : null;
}

/** True after a pivot, until the plan becomes `implemented` (workflow BR2). */
export function implementationStarted(filePath: string): boolean {
  return readCommentFileOrEmpty(filePath).implementationStarted === true;
}

/** A locked plan has status `implementing` or `implemented`. Its content never changes. */
export function isLockedStatus(status: Status | undefined): boolean {
  return status === "implementing" || status === "implemented";
}

/** The content of a locked plan at the time it was locked. */
export function lockedContent(filePath: string): string | null {
  const file = readCommentFileOrEmpty(filePath);
  return file.lockedMarkdown ?? file.implementedMarkdown ?? null;
}

/** True if a locked plan's content differs from the content at the time it was locked. */
export function lockedChanged(filePath: string): boolean {
  const file = readCommentFileOrEmpty(filePath);
  if (!isLockedStatus(file.status)) return false;
  const content = readContent(filePath);
  return content === null || contentVersion(content) !== file.statusContentSha256;
}

/**
 * Sets the status with the hash of `content` (default: the file content now). At `implementing`,
 * the content is stored as `lockedMarkdown`; at `implemented`, the stored content stays.
 * `in-review` from `implementing` is a pivot: `implementationStarted` becomes true (workflow BR2).
 * At `implemented`, `implementationStarted` is removed.
 */
export function setStatus(filePath: string, status: Status, content?: string): void {
  if (!isPlanPath(filePath)) throw new StoreError("invalid-input", `Only plans have a status: ${filePath}`);
  const markdown = content ?? fs.readFileSync(filePath, "utf8");
  updateCommentFile(filePath, (file) => {
    const locked = file.lockedMarkdown ?? file.implementedMarkdown ?? null;
    if (status === "in-review" && (file.status === "implementing" || file.status === "implemented")) {
      file.implementationStarted = true; // Pivot (WF-28): the code stays.
    }
    if (status === "implemented") delete file.implementationStarted;
    file.status = status;
    file.statusContentSha256 = status === "in-review" ? null : contentVersion(markdown);
    file.statusChangedAt = new Date().toISOString();
    file.lockedMarkdown = status === "implementing" ? markdown : status === "implemented" ? (locked ?? markdown) : null;
  });
}

/** Plans in `plans/` (never `plans-archive/`, BR12a). */
export function listPlans(projectDir: string): string[] {
  const { plans } = workflowDirs(projectDir);
  return fs.existsSync(plans) ? listMarkdownFiles(plans) : [];
}

export function isPlan(projectDir: string, filePath: string): boolean {
  const relative = path.relative(workflowDirs(projectDir).plans, filePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative) && filePath.endsWith(".md");
}

function plansWithStatus(projectDir: string, test: (status: Status | undefined) => boolean): string[] {
  return listPlans(projectDir).filter((plan) => test(readCommentFileOrEmpty(plan).status));
}

/** BR8: plans that are `implemented` and not yet consolidated. */
export function implementedPlans(projectDir: string): string[] {
  return plansWithStatus(projectDir, (s) => s === "implemented");
}

/** Plans that are `implementing`. */
export function implementingPlans(projectDir: string): string[] {
  return plansWithStatus(projectDir, (s) => s === "implementing");
}

/** Plans with implementation work: `implementing`, or `implementationStarted` after a pivot (workflow BR4). */
export function plansWithImplementationWork(projectDir: string): string[] {
  return listPlans(projectDir).filter((plan) => {
    const file = readCommentFileOrEmpty(plan);
    return file.status === "implementing" || file.implementationStarted === true;
  });
}

/** Locked plans: `implementing` or `implemented`. */
export function lockedPlans(projectDir: string): string[] {
  return plansWithStatus(projectDir, isLockedStatus);
}

/** Every `do` CLI command stops while a locked plan was changed. */
export function assertLockedIntact(projectDir: string): void {
  const changed = lockedPlans(projectDir).filter(lockedChanged);
  if (changed.length === 0) return;
  const names = changed.map((p) => path.relative(projectDir, p)).join(", ");
  throw new StoreError(
    "conflict",
    `Locked plans (implementing or implemented) never change, but these were changed: ${names}. ` +
      `Ask the user whether to restore them with: do restore <plan>.`,
  );
}

/** BR8: the gate is closed while any plan is implemented. */
export function assertGateOpen(projectDir: string): void {
  const pending = implementedPlans(projectDir);
  if (pending.length === 0) return;
  const names = pending.map((p) => path.relative(projectDir, p)).join(", ");
  throw new StoreError(
    "conflict",
    `These plans are implemented but not consolidated: ${names}. Run /do:consolidate <plan> first.`,
  );
}

/** Exists for tests and for the comment file path in messages. */
export { commentFilePathFor };
