// `do` CLI: `review` subcommand (section 6.2) and `reply` subcommand (section 6.5).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import open from "open";
import { isInside, listMarkdownFiles } from "./files.ts";
import { startReviewServer } from "./server.ts";
import { assertLockedIntact, isLockedStatus, isPlan } from "./status.ts";
import { type InitProject, runArchive, runHook, runInit, runPlan, runTweakEnd, runTweakStart, runRestore, runSpikeCheck, runStatus } from "./workflow.ts";
import {
  addMessage,
  blockLinksFor,
  commentFilePathFor,
  ensureCommentFile,
  readCommentFileOrEmpty,
  useProjectDirectory,
} from "./store.ts";

const USAGE = [
  "Usage:",
  "  do review <file.md | directory>     Open the review page in the browser. Prints the review result when the review ends.",
  "  do init [--project <name> <root>]...",
  "                                      Create plans/, the docs overviews and the do workflow section of CLAUDE.md, if missing.",
  "                                      No --project: single-project docs layout. With --project (repeated): multi-project",
  "                                      docs layout, with docs/<name>/OVERVIEW.md for the software project at <root>.",
  "  do plan <name>                      Create a plan file plans/<timestamp>-<name>.md.",
  "  do spike                            Check that a spike can start now. Creates no file.",
  "  do status <plan> [<status>]         Print the plan status, or set it: implementing (from approved),",
  "                                      implemented (from implementing), or in-review (pivot, from implementing",
  "                                      or implemented).",
  "  do restore <plan>                   Write the stored content back to a changed locked plan.",
  "  do archive <plan>                   Move a consolidated plan to plans-archive/.",
  "  do tweak start                      Start a tweak. With an implemented plan, creates the marker",
  "                                      that opens the gate. Prints {marker, implementedPlans} as JSON.",
  "  do tweak end <plan> | --abort       End the tweak: record it on the plan (description on stdin),",
  "                                      or delete the marker with no record.",
  "  do hook pre-tool-use|user-prompt    Claude Code hooks. Read the hook input on stdin.",
  "  do reply <file.md> <thread-id> [--blocks <ranges>]",
  "                                      Add a reply from Claude. Reads the reply body (Markdown) from stdin.",
  "                                      --blocks: source line ranges of the file that belong to the comment, e.g. 12-14,30.",
].join("\n");

export class CliError extends Error {}

/** Resolves and checks the plan path argument. */
export function resolvePlanPath(arg: string | undefined): string {
  if (!arg) throw new CliError(`The plan path is missing.\n${USAGE}`);
  const planPath = path.resolve(arg);
  if (!fs.existsSync(planPath) || !fs.statSync(planPath).isFile()) {
    throw new CliError(`The plan file does not exist: ${planPath}`);
  }
  return planPath;
}

/** `reply`: appends one message from Claude to a thread (BR12, BR13). */
export function runReply(args: readonly string[], body: string): void {
  const positional: string[] = [];
  let blockSpec: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--blocks") {
      blockSpec = args[++i];
      if (blockSpec === undefined) throw new CliError(`--blocks needs line ranges.\n${USAGE}`);
    } else if (arg.startsWith("--blocks=")) blockSpec = arg.slice("--blocks=".length);
    else positional.push(arg);
  }
  const [planArg, threadId, ...extra] = positional;
  const planPath = resolvePlanPath(planArg);
  if (!threadId) throw new CliError(`The thread ID is missing.\n${USAGE}`);
  if (extra.length > 0) throw new CliError(`Too many arguments.\n${USAGE}`);
  if (!fs.existsSync(commentFilePathFor(planPath))) {
    throw new CliError(`The plan has no comment file: ${commentFilePathFor(planPath)}`);
  }
  // BR2: the block links come from the file as Claude left it.
  const blocks = blockSpec === undefined ? undefined : blockLinksFor(fs.readFileSync(planPath, "utf8"), blockSpec);
  addMessage(planPath, threadId, "claude", body, blocks);
}

/** BR1, BR2: resolves and checks the review target. Returns the review files. */
export function resolveReviewTarget(arg: string | undefined, projectDir: string): { targetPath: string; files: string[] } {
  if (!arg) throw new CliError(`The review target is missing.\n${USAGE}`);
  const targetPath = path.resolve(projectDir, arg);
  if (!fs.existsSync(targetPath)) throw new CliError(`The review target does not exist: ${targetPath}`);
  if (!isInside(fs.realpathSync(projectDir), fs.realpathSync(targetPath))) {
    throw new CliError(`The review target is outside the project directory ${projectDir}: ${targetPath}`);
  }
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    const files = listMarkdownFiles(targetPath);
    if (files.length === 0) throw new CliError(`The directory has no Markdown file: ${targetPath}`);
    return { targetPath, files };
  }
  if (!stat.isFile() || !targetPath.endsWith(".md")) {
    throw new CliError(`The review target must be a Markdown (.md) file or a directory: ${targetPath}`);
  }
  return { targetPath, files: [targetPath] };
}

/** `review`: serves the review page until the review ends (CLI-3). */
async function runReview(args: readonly string[]): Promise<void> {
  const [targetArg, ...extra] = args;
  if (extra.length > 0) throw new CliError(`Too many arguments.\n${USAGE}`);
  const projectDir = process.cwd();
  useProjectDirectory(projectDir);
  const { targetPath, files } = resolveReviewTarget(targetArg, projectDir);
  assertLockedIntact(projectDir);
  const targetStatus = isPlan(projectDir, targetPath) ? readCommentFileOrEmpty(targetPath).status : undefined;
  if (isLockedStatus(targetStatus)) {
    throw new CliError(`The plan is ${targetStatus}. Locked plans never change, so they get no review.`);
  }
  if (files.length === 1 && files[0] === targetPath) ensureCommentFile(targetPath);
  else for (const file of files) readCommentFileOrEmpty(file); // An invalid comment file fails here.

  const pageDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "page");
  const server = await startReviewServer({
    targetPath,
    projectDir,
    pageDir,
    onFinish: (result) => {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => {
        void server.close().then(() => process.exit(0));
      });
    },
  });

  process.stderr.write(`do: review page for ${targetPath}\ndo: ${server.url}\n`);
  try {
    await open(server.url);
  } catch (error) {
    process.stderr.write(`do: cannot open the browser (${(error as Error).message}). Open the URL above.\n`);
  }
}

export async function main(argv: readonly string[]): Promise<void> {
  useProjectDirectory(process.cwd());
  const [command, ...args] = argv;
  switch (command) {
    case "review":
      await runReview(args);
      return;
    case "init": {
      const projects: InitProject[] = [];
      for (let i = 0; i < args.length; i += 3) {
        const [flag, name, root] = args.slice(i, i + 3);
        if (flag !== "--project" || name === undefined || root === undefined) {
          throw new CliError(`Invalid arguments of init.\n${USAGE}`);
        }
        projects.push({ name, root });
      }
      const created = runInit(process.cwd(), projects);
      process.stdout.write(created.length > 0 ? `${created.map((c) => `created: ${c}`).join("\n")}\n` : "Nothing to create.\n");
      return;
    }
    case "plan":
      if (args.length > 1) throw new CliError(`Too many arguments.\n${USAGE}`);
      process.stdout.write(`${runPlan(process.cwd(), args[0])}\n`);
      return;
    case "spike":
      if (args.length > 0) throw new CliError(`Too many arguments.\n${USAGE}`);
      runSpikeCheck(process.cwd());
      process.stdout.write("A spike can start.\n");
      return;
    case "tweak": {
      const [sub, ...rest] = args;
      if (sub === "start" && rest.length === 0) {
        process.stdout.write(`${JSON.stringify(runTweakStart(process.cwd()))}\n`);
        return;
      }
      if (sub === "end") {
        const abort = rest.length === 1 && rest[0] === "--abort";
        const description = abort || process.stdin.isTTY ? "" : fs.readFileSync(0, "utf8");
        process.stdout.write(`${runTweakEnd(process.cwd(), rest, description)}\n`);
        return;
      }
      throw new CliError(`Usage: do tweak start | do tweak end <plan> | do tweak end --abort\n${USAGE}`);
    }
    case "status":
      process.stdout.write(`${JSON.stringify(runStatus(process.cwd(), args[0], args[1]))}\n`);
      return;
    case "restore":
      process.stdout.write(`restored: ${runRestore(process.cwd(), args[0])}\n`);
      return;
    case "archive":
      process.stdout.write(`archived: ${runArchive(process.cwd(), args[0])}\n`);
      return;
    case "hook": {
      const result = runHook(args[0], process.stdin.isTTY ? "" : fs.readFileSync(0, "utf8"));
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      process.exitCode = result.exitCode;
      return;
    }
    case "reply": {
      if (process.stdin.isTTY) throw new CliError("Pass the reply body on stdin.");
      runReply(args, fs.readFileSync(0, "utf8"));
      process.stderr.write("do: reply added.\n");
      return;
    }
    default:
      throw new CliError(command ? `Unknown subcommand: ${command}\n${USAGE}` : USAGE);
  }
}
