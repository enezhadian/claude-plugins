// CLI subcommands of the plan lifecycle (lifecycle plan section 6.8) and the two hooks (section 6.7).

import fs from "node:fs";
import path from "node:path";
import type { Status } from "../shared/schema.ts";
import { isInside } from "./files.ts";
import {
  assertGateOpen,
  assertLockedIntact,
  effectiveStatus,
  implementationStarted,
  implementedPlans,
  isPlan,
  lockedChanged,
  lockedContent,
  lockedPlans,
  plansWithImplementationWork,
  setStatus,
  workflowDirs,
} from "./status.ts";
import {
  StoreError,
  commentFilePathFor,
  ensureCommentFile,
  ensureGitignore,
  dataDirectory,
  readCommentFileOrEmpty,
  updateCommentFile,
  useProjectDirectory,
  writeMarkdownAtomically,
} from "./store.ts";

const fail = (message: string): never => {
  throw new StoreError("invalid-input", message);
};

// ---------- init (BR19, WF-22, WF-41 to WF-44) ----------

/** The six sections of a project overview (BR23): the plan sections without the delivery sections. */
const PROJECT_SECTIONS = `## 1. Purpose

## 2. Constraints

## 3. Domain concepts

## 4. Architecture

## 5. Technology choices

## 6. Known limitations
`;

/** Single-project layout: `docs/OVERVIEW.md` is the project overview. */
const OVERVIEW_TEMPLATE = `# Overview

${PROJECT_SECTIONS}`;

/** Multi-project layout: `docs/OVERVIEW.md` is the root overview (purpose and software projects table). */
const ROOT_OVERVIEW_TEMPLATE = `# Overview

## 1. Purpose

## 2. Software projects
`;

const projectOverviewTemplate = (name: string): string => `# Overview: ${name}

${PROJECT_SECTIONS}`;

export const POINTER_HEADING = "# do workflow";

const POINTER_TEXT = `${POINTER_HEADING}

This repository uses the \`do\` plugin workflow for all its software projects, and Claude Code starts at the repository root. A plan in \`plans/\` is reviewed, approved and implemented, then consolidated into \`docs/\` (entry point \`docs/OVERVIEW.md\`, which describes all software projects of the repository) and archived in \`plans-archive/\`. Use the rules skill (\`do:rules\`) for every plan and docs file, and the \`/do:*\` slash commands for every step. Never refer to \`plans-archive/\`.
`;

/** One software project of the multi-project layout: project docs name and project root. */
export interface InitProject {
  name: string;
  root: string;
}

/** The docs layout record (WF-44) of the "do workflow" section. */
function layoutRecord(projects: readonly InitProject[]): string {
  if (projects.length === 0) {
    return "Docs layout: single-project. `docs/OVERVIEW.md` is the project overview.\n";
  }
  const rows = projects.map((p) => `| \`${p.name}\` | \`${p.root}\` | \`docs/${p.name}/\` |`);
  return [
    "Docs layout: multi-project. `docs/OVERVIEW.md` is the root overview. Software projects:",
    "",
    "| Software project | Project root | Docs |",
    "|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}

/** WF-42: checks the project docs names and project roots. Returns the roots as `<relative path>/`. */
function checkProjects(projectDir: string, projects: readonly InitProject[]): InitProject[] {
  const names = new Set<string>();
  return projects.map(({ name, root }) => {
    if (!NAME.test(name) || name.length > 50) {
      fail(`Invalid project docs name "${name}": lowercase ASCII letters and digits, words joined by "-", at most 50 characters.`);
    }
    if (names.has(name)) fail(`The project docs name "${name}" is given twice.`);
    names.add(name);
    const absolute = path.resolve(projectDir, root);
    if (!isInside(projectDir, absolute) || !fs.existsSync(absolute) || !fs.statSync(absolute).isDirectory()) {
      fail(`Invalid project root "${root}": it must be a directory inside the project directory.`);
    }
    const relative = path.relative(projectDir, absolute).split(path.sep).join("/");
    return { name, root: relative === "" ? "./" : `${relative}/` };
  });
}

/** BR19, WF-22, WF-42: creates only the missing items. Returns the paths it created or changed. */
export function runInit(projectDir: string, projects: readonly InitProject[] = []): string[] {
  useProjectDirectory(projectDir);
  assertLockedIntact(projectDir);
  const checked = checkProjects(projectDir, projects);
  const created: string[] = [];
  const { plans, docs } = workflowDirs(projectDir);
  if (!fs.existsSync(plans)) {
    fs.mkdirSync(plans);
    created.push("plans/");
  }
  const overview = path.join(docs, "OVERVIEW.md");
  if (!fs.existsSync(overview)) {
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(overview, checked.length === 0 ? OVERVIEW_TEMPLATE : ROOT_OVERVIEW_TEMPLATE, { flag: "wx" });
    created.push("docs/OVERVIEW.md");
    for (const { name } of checked) {
      const projectOverview = path.join(docs, name, "OVERVIEW.md");
      if (fs.existsSync(projectOverview)) continue;
      fs.mkdirSync(path.dirname(projectOverview), { recursive: true });
      fs.writeFileSync(projectOverview, projectOverviewTemplate(name), { flag: "wx" });
      created.push(`docs/${name}/OVERVIEW.md`);
    }
  }
  const section = `${POINTER_TEXT}\n${layoutRecord(checked)}`;
  const claudeMd = path.join(projectDir, "CLAUDE.md");
  const current = fs.existsSync(claudeMd) ? fs.readFileSync(claudeMd, "utf8") : null;
  if (current === null) {
    fs.writeFileSync(claudeMd, section, { flag: "wx" });
    created.push("CLAUDE.md");
  } else if (!current.split("\n").some((line) => line.trim() === POINTER_HEADING)) {
    fs.appendFileSync(claudeMd, `${current.endsWith("\n") ? "" : "\n"}\n${section}`);
    created.push("CLAUDE.md (do workflow section)");
  }
  // BR5: the .gitignore entry of the data directory, in a Git repository.
  if (ensureGitignore(projectDir)) created.push(".gitignore (.do/ line)");
  return created;
}

// ---------- plan, spike (WF-8, WF-15 to WF-17, WF-31) ----------

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** BR13: local time as year, month, day, hour and minute (12 digits). */
export function timestamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}${two(date.getHours())}${two(date.getMinutes())}`;
}

function assertPlansDirectory(projectDir: string): void {
  if (!fs.existsSync(workflowDirs(projectDir).plans)) fail("The project has no plans/ directory. Run /do:init first.");
}

/** `spike` (WF-31): the checks before a spike, with no file created. The consolidation gate applies (WF-8). */
export function runSpikeCheck(projectDir: string): void {
  useProjectDirectory(projectDir);
  assertLockedIntact(projectDir);
  assertGateOpen(projectDir);
  assertPlansDirectory(projectDir);
}

/** `plan <name>` (WF-15 to WF-17): creates an empty plan file. Plans can be created at all times; no gate check (WF-8). */
export function runPlan(projectDir: string, name: string | undefined, now = new Date()): string {
  useProjectDirectory(projectDir);
  assertLockedIntact(projectDir);
  assertPlansDirectory(projectDir);
  if (!name) fail("The name is missing.");
  if (!NAME.test(name!) || name!.length > 50) {
    fail(`Invalid name "${name}": lowercase ASCII letters and digits, words joined by "-", at most 50 characters.`);
  }
  const { plans } = workflowDirs(projectDir);
  const planPath = path.join(plans, `${timestamp(now)}-${name}.md`);
  try {
    fs.writeFileSync(planPath, "", { flag: "wx" });
  } catch {
    fail(`A plan with this file name exists: ${path.relative(projectDir, planPath)}`);
  }
  ensureCommentFile(planPath);
  setStatus(planPath, "in-review");
  return planPath;
}

// ---------- status, restore, archive (BR1–BR3, BR6, BR7, BR11, BR12) ----------

function planArg(projectDir: string, arg: string | undefined): string {
  useProjectDirectory(projectDir);
  if (!arg) fail("The plan path is missing.");
  const planPath = path.resolve(projectDir, arg!);
  if (!isPlan(projectDir, planPath) || !fs.existsSync(planPath)) fail(`Not a plan in plans/: ${arg}`);
  return planPath;
}

/** The allowed status changes of the CLI `status` subcommand: new status, and the statuses it can come from. */
const ALLOWED_CHANGES: Record<string, readonly Status[]> = {
  implementing: ["approved"],
  implemented: ["implementing"],
  // Pivot (WF-28, WF-45): from an implementing or an implemented plan.
  "in-review": ["implementing", "implemented"],
};

export interface StatusOutput {
  plan: string;
  status: Status;
  /** True after a pivot: the implementation continues from the current code (workflow BR3). */
  implementationStarted: boolean;
}

export function runStatus(projectDir: string, arg: string | undefined, set?: string): StatusOutput {
  assertLockedIntact(projectDir);
  const planPath = planArg(projectDir, arg);
  if (set !== undefined) {
    const from: readonly Status[] =
      ALLOWED_CHANGES[set] ?? fail(`Only "implementing", "implemented" or "in-review" can be set here, not "${set}".`);
    const current = effectiveStatus(planPath);
    if (!from.includes(current)) fail(`The plan is ${current}, not ${from.join(" or ")}. It cannot become ${set}.`);
    if (set === "in-review" && tweakInProgress(projectDir)) {
      fail("A tweak is in progress. End it first with: do tweak end <plan>, or do tweak end --abort.");
    }
    if (set === "implementing") {
      // The consolidation gate, and one plan with implementation work at a time (workflow BR4).
      assertGateOpen(projectDir);
      const others = plansWithImplementationWork(projectDir).filter((p) => p !== planPath);
      if (others.length > 0) {
        fail(`This plan has implementation work in progress: ${names(projectDir, others)}. Finish it first.`);
      }
    }
    setStatus(planPath, set as Status);
  }
  return {
    plan: path.relative(projectDir, planPath),
    status: effectiveStatus(planPath),
    implementationStarted: implementationStarted(planPath),
  };
}

/** Writes the stored content back to a changed locked plan. */
export function runRestore(projectDir: string, arg: string | undefined): string {
  const planPath = planArg(projectDir, arg);
  const content = lockedContent(planPath);
  if (!lockedPlans(projectDir).includes(planPath) || content === null) {
    fail("Only a locked plan (implementing or implemented) can be restored.");
  }
  if (lockedChanged(planPath)) writeMarkdownAtomically(planPath, content!);
  return path.relative(projectDir, planPath);
}

/** Moves a consolidated plan to plans-archive/ and deletes its comment file. No docs check. */
export function runArchive(projectDir: string, arg: string | undefined): string {
  assertLockedIntact(projectDir);
  const planPath = planArg(projectDir, arg);
  if (effectiveStatus(planPath) !== "implemented") fail("Only an implemented plan can be archived.");
  const { archive } = workflowDirs(projectDir);
  const target = path.join(archive, path.basename(planPath));
  if (fs.existsSync(target)) fail(`plans-archive/ has a file with the same name: ${path.relative(projectDir, target)}`);
  fs.mkdirSync(archive, { recursive: true });
  fs.renameSync(planPath, target);
  fs.rmSync(commentFilePathFor(planPath), { force: true });
  return path.relative(projectDir, target);
}

// ---------- tweak (WF-34, WF-35, WF-47) ----------

/** The tweak marker: it exists while a tweak is in progress and a plan is `implemented`. */
export function tweakMarkerPath(projectDir: string): string {
  useProjectDirectory(projectDir);
  return path.join(dataDirectory(), "tweak.json");
}

/** The marker file of older versions of the plugin (WF-47). */
function oldTweakMarkerPath(projectDir: string): string {
  useProjectDirectory(projectDir);
  return path.join(dataDirectory(), "quick-change.json");
}

export function tweakInProgress(projectDir: string): boolean {
  return fs.existsSync(tweakMarkerPath(projectDir)) || fs.existsSync(oldTweakMarkerPath(projectDir));
}

/** WF-47: moves an old marker file to the tweak marker path. */
function takeOverOldMarker(projectDir: string): void {
  const old = oldTweakMarkerPath(projectDir);
  const marker = tweakMarkerPath(projectDir);
  if (!fs.existsSync(old)) return;
  if (fs.existsSync(marker)) fs.rmSync(old, { force: true });
  else fs.renameSync(old, marker);
}

/**
 * `tweak start`: with an `implemented` plan, creates the marker (refuses if it exists). With none, the
 * gate is open, so it creates no marker. Returns the implemented plans and whether the marker was created.
 */
export function runTweakStart(projectDir: string, now = new Date()): { marker: boolean; implementedPlans: string[] } {
  assertLockedIntact(projectDir);
  takeOverOldMarker(projectDir);
  const implemented = implementedPlans(projectDir).map((p) => path.relative(projectDir, p));
  if (implemented.length === 0) return { marker: false, implementedPlans: [] };
  const marker = tweakMarkerPath(projectDir);
  const created = !fs.existsSync(dataDirectory());
  fs.mkdirSync(dataDirectory(), { recursive: true });
  if (created) ensureGitignore(projectDir);
  try {
    fs.writeFileSync(marker, `${JSON.stringify({ startedAt: now.toISOString() }, null, 2)}\n`, { flag: "wx" });
  } catch {
    fail("A tweak is in progress. End it with: do tweak end <plan>, or do tweak end --abort.");
  }
  return { marker: true, implementedPlans: implemented };
}

/**
 * `tweak end <plan>`: appends a tweak record with the description to the `implemented` plan,
 * then deletes the marker. `tweak end --abort`: deletes the marker with no record.
 */
export function runTweakEnd(projectDir: string, args: readonly string[], description: string, now = new Date()): string {
  takeOverOldMarker(projectDir);
  const marker = tweakMarkerPath(projectDir);
  if (args.length === 1 && args[0] === "--abort") {
    fs.rmSync(marker, { force: true });
    return "The tweak marker is deleted. No record was added.";
  }
  if (args.length !== 1) fail("Give one plan path, or --abort.");
  assertLockedIntact(projectDir);
  const planPath = planArg(projectDir, args[0]);
  if (effectiveStatus(planPath) !== "implemented") fail("A tweak record goes only on an implemented plan.");
  if (description.trim() === "") fail("Give the description of the tweak on stdin.");
  updateCommentFile(planPath, (file) => {
    file.tweaks = [...(file.tweaks ?? []), ...(file.quickChanges ?? []), { description: description.trim(), createdAt: now.toISOString() }];
    delete file.quickChanges;
  });
  fs.rmSync(marker, { force: true });
  return `The tweak is recorded on ${path.relative(projectDir, planPath)}.`;
}

// ---------- Hooks (BR9, BR9a, BR10, BR14) ----------

interface HookInput {
  cwd?: string;
  tool_name?: string;
  tool_input?: { file_path?: string; notebook_path?: string };
}

/** The project directory of a hook call. */
export function hookProjectDir(input: HookInput): string {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}

function names(projectDir: string, plans: readonly string[]): string {
  return plans.map((p) => path.relative(projectDir, p)).join(", ");
}

/** `PreToolUse`: the reason to block a file edit, or null to allow it. */
export function preToolUseBlock(input: HookInput, projectDir = hookProjectDir(input)): string | null {
  const raw = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!raw) return null;
  const target = path.resolve(input.cwd ?? projectDir, raw);
  useProjectDirectory(projectDir);
  // Comment files change only through the plugin: all files in the data directory, and old *.comments.json files.
  if (target.endsWith(".comments.json") || isInside(dataDirectory(), target)) {
    return "do: comment files change only through the `do` CLI (reply subcommand) and the review page. Do not edit them.";
  }
  const implemented = implementedPlans(projectDir);
  // A locked plan (implementing or implemented) never changes.
  if (lockedPlans(projectDir).includes(target)) {
    return (
      `do: ${path.relative(projectDir, target)} is locked (${readCommentFileOrEmpty(target).status}). ` +
      "Locked plans never change. To change it, start a pivot with /do:pivot <plan>."
    );
  }
  // BR14: only /do:plan creates plan files.
  if (isPlan(projectDir, target) && !fs.existsSync(target)) {
    return "do: new plan files are created only with /do:plan <description>, so that the name follows the naming rule.";
  }
  // WF-9: the consolidation gate. Docs and plans can change at all times; a tweak opens it for other files (WF-34).
  const { docs, plans } = workflowDirs(projectDir);
  const openArea = isInside(docs, target) || isInside(plans, target);
  if (implemented.length > 0 && !openArea && !tweakInProgress(projectDir)) {
    return (
      `do: these plans are implemented but not consolidated: ${names(projectDir, implemented)}. ` +
      "Until /do:consolidate is done, only files in docs/ and plans/ can change, except during /do:tweak. Tell the user about this: " +
        "a small fix of the implementation can use /do:tweak, and /do:pivot <plan> revisits the plan."
    );
  }
  return null;
}

/** `UserPromptSubmit` (BR9a): context for Claude, or null. */
export function userPromptContext(projectDir: string): string | null {
  useProjectDirectory(projectDir);
  const parts: string[] = [];
  const implemented = implementedPlans(projectDir);
  if (implemented.length > 0) {
    parts.push(
      `do: these plans are implemented but not consolidated: ${names(projectDir, implemented)}. ` +
        "Before you implement anything else or build a spike, with or without `do` slash commands, tell the user that " +
        "the consolidation is not done, and suggest /do:consolidate <plan>. A small fix of the implementation can use /do:tweak, " +
        "and /do:pivot <plan> revisits the plan if it was not good enough. " +
        "Plans can be created, changed and reviewed at all times.",
    );
  }
  if (tweakInProgress(projectDir)) {
    parts.push(
      "do: a tweak is in progress (/do:tweak), so the consolidation gate is open for file edits. " +
        "When it is done, run do tweak end <plan> with its description on stdin; to cancel it, run do tweak end --abort.",
    );
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

/** Hook entry point. Any internal error allows the action, with a warning (section 6.7). */
export function runHook(kind: string | undefined, stdin: string): { exitCode: number; stdout: string; stderr: string } {
  try {
    const input = (stdin.trim() === "" ? {} : JSON.parse(stdin)) as HookInput;
    const projectDir = hookProjectDir(input);
    if (kind === "pre-tool-use") {
      const reason = preToolUseBlock(input, projectDir);
      return reason ? { exitCode: 2, stdout: "", stderr: `${reason}\n` } : { exitCode: 0, stdout: "", stderr: "" };
    }
    if (kind === "user-prompt") {
      const context = userPromptContext(projectDir);
      return { exitCode: 0, stdout: context ? `${context}\n` : "", stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: `do: unknown hook ${kind ?? ""}; allowed.\n` };
  } catch (error) {
    return { exitCode: 0, stdout: "", stderr: `do: hook failed (${(error as Error).message}); allowed.\n` };
  }
}
