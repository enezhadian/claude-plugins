import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startReviewServer } from "../src/cli/server.ts";
import { effectiveStatus, implementedPlans, listPlans, planStatus, setStatus } from "../src/cli/status.ts";
import { commentFilePathFor, createThread, readCommentFileOrEmpty } from "../src/cli/store.ts";
import { useProjectDirectory } from "../src/cli/store.ts";
import {
  POINTER_HEADING,
  preToolUseBlock,
  runArchive,
  runHook,
  runInit,
  runPlan,
  runSpikeCheck,
  runTweakEnd,
  runTweakStart,
  runRestore,
  runStatus,
  timestamp,
  userPromptContext,
} from "../src/cli/workflow.ts";
import type { ReviewResult } from "../src/shared/schema.ts";

let dir: string;
const at = new Date(2026, 10, 11, 9, 5);

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-workflow-")));
  useProjectDirectory(dir);
  runInit(dir);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function newPlan(name = "add-login", content = "# Add login\n"): string {
  const plan = runPlan(dir, name, at);
  fs.writeFileSync(plan, content);
  return plan;
}

function approve(file: string): void {
  setStatus(file, "approved");
}

/** /do:implement: approved, then implementing, then implemented. */
function implement(plan: string): void {
  runStatus(dir, plan, "implementing");
  runStatus(dir, plan, "implemented");
}

describe("init (BR19)", () => {
  it("creates only the missing items, and is safe to run again", () => {
    expect(fs.existsSync(path.join(dir, "plans"))).toBe(true);
    expect(fs.readFileSync(path.join(dir, "docs", "OVERVIEW.md"), "utf8")).toContain("## 1. Purpose");
    expect(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8")).toContain(POINTER_HEADING);
    // WF-22: the section says that the workflow covers the whole repository.
    expect(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8")).toContain("Claude Code starts at the repository root");
    expect(fs.existsSync(path.join(dir, "plans-archive"))).toBe(false);
    fs.writeFileSync(path.join(dir, "docs", "OVERVIEW.md"), "Mine.\n");
    expect(runInit(dir)).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "docs", "OVERVIEW.md"), "utf8")).toBe("Mine.\n");
  });

  it("BR5: init adds .do/ to .gitignore in a Git repository", () => {
    expect(runInit(dir)).toEqual([]); // No .git: no .gitignore.
    expect(fs.existsSync(path.join(dir, ".gitignore"))).toBe(false);
    fs.mkdirSync(path.join(dir, ".git"));
    expect(runInit(dir)).toEqual([".gitignore (.do/ line)"]);
    expect(fs.readFileSync(path.join(dir, ".gitignore"), "utf8")).toBe(".do/\n");
    expect(runInit(dir)).toEqual([]);
  });

  it("adds the do workflow section to an existing CLAUDE.md once", () => {
    const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-init-")));
    try {
      fs.writeFileSync(path.join(other, "CLAUDE.md"), "# Rules\n\nBe nice.");
      expect(runInit(other)).toContain("CLAUDE.md (do workflow section)");
      runInit(other);
      const text = fs.readFileSync(path.join(other, "CLAUDE.md"), "utf8");
      expect(text.startsWith("# Rules\n\nBe nice.\n")).toBe(true);
      expect(text.split(POINTER_HEADING)).toHaveLength(2);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});

describe("plan (WF-15 to WF-17)", () => {
  it("creates plans/<timestamp>-<name>.md with status in-review", () => {
    const plan = runPlan(dir, "add-login", at);
    expect(path.relative(dir, plan)).toBe("plans/202611110905-add-login.md");
    expect(timestamp(at)).toBe("202611110905");
    expect(readCommentFileOrEmpty(plan).status).toBe("in-review");
    expect(() => runPlan(dir, "add-login", at)).toThrow(/exists/);
  });

  it("rejects invalid names", () => {
    for (const name of ["Add-Login", "add login", "add--login", "-x", "a".repeat(51), "über"]) {
      expect(() => runPlan(dir, name, at)).toThrow(/Invalid name/);
    }
    expect(() => runPlan(dir, undefined, at)).toThrow(/missing/);
  });
});

describe("status (BR1–BR3, BR6, BR7, BR11)", () => {
  it("BR1, BR3: no status is in-review; an approved plan that changes is in-review", () => {
    const plan = newPlan();
    expect(effectiveStatus(plan)).toBe("in-review");
    approve(plan);
    expect(effectiveStatus(plan)).toBe("approved");
    fs.appendFileSync(plan, "More.\n");
    expect(effectiveStatus(plan)).toBe("in-review");
    createThread(plan, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "x"); // Next write stores it.
    expect(readCommentFileOrEmpty(plan).status).toBe("in-review");
  });

  it("BR8, BR10: approved to implementing to implemented; no other change", () => {
    const plan = newPlan();
    expect(() => runStatus(dir, plan, "implementing")).toThrow(/not approved/);
    approve(plan);
    expect(() => runStatus(dir, plan, "implemented")).toThrow(/not implementing/);
    expect(runStatus(dir, plan, "implementing")).toEqual({
      plan: "plans/202611110905-add-login.md",
      status: "implementing",
      implementationStarted: false,
    });
    expect(readCommentFileOrEmpty(plan).lockedMarkdown).toBe("# Add login\n");
    expect(runStatus(dir, plan, "implemented").status).toBe("implemented");
    expect(readCommentFileOrEmpty(plan).lockedMarkdown).toBe("# Add login\n");
    expect(() => runStatus(dir, plan, "approved")).toThrow(/Only "implementing"/);
    expect(() => runStatus(dir, newPlan("other"), "in-review")).toThrow(/not implementing or implemented/);
  });

  it("workflow BR1–BR3: a pivot makes the plan in-review and unlocked, with implementationStarted until implemented", () => {
    const plan = newPlan();
    approve(plan);
    runStatus(dir, plan, "implementing");
    expect(runStatus(dir, plan, "in-review")).toMatchObject({ status: "in-review", implementationStarted: true });
    expect(readCommentFileOrEmpty(plan).lockedMarkdown).toBeNull();
    fs.appendFileSync(plan, "Changed.\n");
    expect(() => runStatus(dir, plan)).not.toThrow();
    approve(plan);
    expect(runStatus(dir, plan, "implementing")).toMatchObject({ status: "implementing", implementationStarted: true });
    expect(runStatus(dir, plan, "implemented")).toMatchObject({ status: "implemented", implementationStarted: false });
    expect(readCommentFileOrEmpty(plan).implementationStarted).toBeUndefined();
  });

  it("WF-28, WF-45: a pivot of an implemented plan keeps its tweak records; it is refused during a tweak", () => {
    const plan = newPlan();
    approve(plan);
    implement(plan);
    runTweakStart(dir);
    expect(() => runStatus(dir, plan, "in-review")).toThrow(/tweak is in progress/);
    runTweakEnd(dir, [path.relative(dir, plan)], "Fix.\n", at);
    expect(runStatus(dir, plan, "in-review")).toMatchObject({ status: "in-review", implementationStarted: true });
    const file = readCommentFileOrEmpty(plan);
    expect(file.lockedMarkdown).toBeNull();
    expect(file.tweaks).toEqual([{ description: "Fix.", createdAt: at.toISOString() }]);
    expect(implementedPlans(dir)).toEqual([]); // The gate opens for this plan.
  });

  it("workflow BR4: a plan with implementationStarted blocks other plans from implementing", () => {
    const a = newPlan("a");
    const b = newPlan("b");
    approve(a);
    approve(b);
    runStatus(dir, a, "implementing");
    runStatus(dir, a, "in-review"); // Pivot.
    expect(() => runStatus(dir, b, "implementing")).toThrow(/202611110905-a\.md/);
  });

  it("BR12: only one plan is implementing at a time", () => {
    const a = newPlan("a");
    const b = newPlan("b");
    approve(a);
    approve(b);
    runStatus(dir, a, "implementing");
    expect(() => runStatus(dir, b, "implementing")).toThrow(/202611110905-a\.md/);
    runStatus(dir, a, "implemented");
    expect(() => runStatus(dir, b, "implementing")).toThrow(/not consolidated/); // The consolidation gate.
  });

  it("BR9: a changed implementing plan stops every command until it is restored", () => {
    const plan = newPlan("a", "# A\n");
    approve(plan);
    runStatus(dir, plan, "implementing");
    fs.writeFileSync(plan, "# Changed\n");
    expect(() => runStatus(dir, plan)).toThrow(/never change/);
    runRestore(dir, plan);
    expect(fs.readFileSync(plan, "utf8")).toBe("# A\n");
    expect(runStatus(dir, plan).status).toBe("implementing");
  });

  it("moves the old implementedMarkdown field to lockedMarkdown at the next write", () => {
    const plan = newPlan("a", "# A\n");
    approve(plan);
    implement(plan);
    const file = JSON.parse(fs.readFileSync(commentFilePathFor(plan), "utf8"));
    file.implementedMarkdown = file.lockedMarkdown;
    delete file.lockedMarkdown;
    fs.writeFileSync(commentFilePathFor(plan), JSON.stringify(file));
    fs.writeFileSync(plan, "# Changed\n");
    runRestore(dir, plan);
    expect(fs.readFileSync(plan, "utf8")).toBe("# A\n");
    createThread(plan, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "x");
    const stored = JSON.parse(fs.readFileSync(commentFilePathFor(plan), "utf8"));
    expect(stored.implementedMarkdown).toBeUndefined();
    expect(stored.lockedMarkdown).toBe("# A\n");
  });

  it("BR7: a changed implemented plan stops every command until it is restored", () => {
    const plan = newPlan("a", "# A\n");
    approve(plan);
    implement(plan);
    fs.writeFileSync(plan, "# Changed\n");
    expect(() => runStatus(dir, plan)).toThrow(/never change/);
    expect(() => runPlan(dir, "b", at)).toThrow(/never change/);
    expect(runRestore(dir, plan)).toBe("plans/202611110905-a.md");
    expect(fs.readFileSync(plan, "utf8")).toBe("# A\n");
    expect(runStatus(dir, plan).status).toBe("implemented");
  });
});

describe("consolidation gate and archive (BR8, BR11, BR12, BR12a)", () => {
  function implemented(name: string): string {
    const plan = newPlan(name);
    approve(plan);
    implement(plan);
    return plan;
  }

  it("WF-8: plan creates a plan while a plan is implemented", () => {
    implemented("done");
    const next = runPlan(dir, "next", new Date(2026, 10, 11, 10, 0));
    expect(path.relative(dir, next)).toBe("plans/202611111000-next.md");
    expect(readCommentFileOrEmpty(next).status).toBe("in-review");
  });

  it("BR1: archive moves the plan and deletes its comment file", () => {
    const other = newPlan("other", "# Other\n");
    const plan = implemented("done");
    const overview = path.join(dir, "docs", "OVERVIEW.md");
    createThread(overview, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "x");
    expect(runArchive(dir, plan)).toBe("plans-archive/202611110905-done.md");
    expect(fs.existsSync(plan)).toBe(false);
    expect(fs.existsSync(commentFilePathFor(plan))).toBe(false);
    expect(fs.existsSync(path.join(dir, "plans-archive", "202611110905-done.md"))).toBe(true);
    expect(fs.existsSync(commentFilePathFor(overview))).toBe(true); // Docs comment files stay.
    expect(fs.readFileSync(other, "utf8")).toBe("# Other\n"); // BR11: other plans unchanged.
    expect(readCommentFileOrEmpty(other).status).toBe("in-review");
  });

  it("BR12: archive refuses a plan that is not implemented, and a name that is in the archive", () => {
    const plan = newPlan("x");
    expect(() => runArchive(dir, plan)).toThrow(/Only an implemented plan/);
    approve(plan);
    implement(plan);
    fs.mkdirSync(path.join(dir, "plans-archive"));
    fs.writeFileSync(path.join(dir, "plans-archive", path.basename(plan)), "old");
    expect(() => runArchive(dir, plan)).toThrow(/same name/);
  });

  it("BR12a: the plugin never reads plans-archive/", () => {
    const plan = implemented("done");
    runArchive(dir, plan);
    expect(listPlans(dir)).toEqual([]);
    expect(implementedPlans(dir)).toEqual([]);
    fs.rmSync(path.join(dir, "plans-archive"), { recursive: true });
    expect(() => runPlan(dir, "next", new Date(2026, 10, 12, 8, 0))).not.toThrow();
  });
});

describe("hooks (BR9, BR9a, BR10, BR14)", () => {
  const edit = (file: string) => ({ cwd: dir, tool_name: "Edit", tool_input: { file_path: file } });

  it("BR10, BR14: blocks comment files and new plan files; allows other edits", () => {
    const plan = newPlan();
    expect(preToolUseBlock(edit(commentFilePathFor(plan)), dir)).toMatch(/comment files/);
    expect(preToolUseBlock(edit(path.join(dir, ".do", "x.md.json")), dir)).toMatch(/comment files/);
    expect(preToolUseBlock(edit(path.join(dir, "docs", "a.md.comments.json")), dir)).toMatch(/comment files/);
    expect(preToolUseBlock(edit(path.join(dir, "plans", "my-plan.md")), dir)).toMatch(/\/do:plan/);
    expect(preToolUseBlock(edit(plan), dir)).toBeNull();
    expect(preToolUseBlock(edit("src/x.ts"), dir)).toBeNull();
    expect(preToolUseBlock({ cwd: dir, tool_name: "Edit", tool_input: {} }, dir)).toBeNull();
  });

  it("WF-9: while a plan is implemented, only docs/ and unlocked plans can change", () => {
    const draft = newPlan("draft");
    const plan = newPlan();
    approve(plan);
    implement(plan);
    expect(preToolUseBlock(edit(plan), dir)).toMatch(/is locked \(implemented\)/);
    expect(preToolUseBlock(edit(path.join(dir, "src", "x.ts")), dir)).toMatch(/not consolidated.*Tell the user/);
    expect(preToolUseBlock(edit(path.join(dir, "docs", "OVERVIEW.md")), dir)).toBeNull();
    expect(preToolUseBlock(edit(draft), dir)).toBeNull();
    expect(preToolUseBlock(edit(path.join(dir, "plans", "x.md")), dir)).toMatch(/\/do:plan/);
  });

  it("BR9a: the user-prompt hook adds a reminder only while a plan is implemented", () => {
    expect(userPromptContext(dir)).toBeNull();
    const plan = newPlan();
    approve(plan);
    implement(plan);
    expect(userPromptContext(dir)).toMatch(/202611110905-add-login\.md.*tell the user.*Plans can be created/);
  });

  it("returns the exit codes of Claude Code hooks, and allows on an internal error", () => {
    expect(runHook("pre-tool-use", JSON.stringify(edit(path.join(dir, "plans", "x.md"))))).toMatchObject({ exitCode: 2 });
    expect(runHook("pre-tool-use", JSON.stringify(edit(path.join(dir, "README.md"))))).toMatchObject({ exitCode: 0 });
    expect(runHook("pre-tool-use", "{not json")).toMatchObject({ exitCode: 0, stderr: expect.stringMatching(/allowed/) });
    expect(runHook("user-prompt", JSON.stringify({ cwd: dir }))).toEqual({ exitCode: 0, stdout: "", stderr: "" });
  });
});

describe("review decision (BR4, BR5)", () => {
  async function review(target: string, body: unknown, loads: string[] = [target]): Promise<ReviewResult> {
    const pageDir = path.join(dir, ".page");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html>");
    let result: ReviewResult | undefined;
    const server = await startReviewServer({
      targetPath: path.join(dir, target),
      projectDir: dir,
      pageDir,
      onFinish: (r) => (result = r),
    });
    try {
      for (const load of loads) await fetch(`${server.url}api/file?path=${encodeURIComponent(load)}`);
      await fetch(`${server.url}api/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return result!;
    } finally {
      await server.close();
    }
  }

  it("workflow BR15: implement approves the target plan; discuss changes nothing", async () => {
    const plan = newPlan();
    const target = path.relative(dir, plan);
    expect(await review(target, { decision: "discuss" })).toMatchObject({ decision: "discuss", status: "in-review" });
    expect(await review(target, { decision: "implement" })).toMatchObject({
      decision: "implement",
      status: "approved",
      approvedFiles: [plan],
    });
    expect(effectiveStatus(plan)).toBe("approved");
  });

  it("BR4: with comments, the decision is comments and the status does not change", async () => {
    const plan = newPlan();
    const result = await review(path.relative(dir, plan), { comment: "Change X.", decision: "implement" });
    expect(result).toMatchObject({ decision: "comments", status: "in-review" });
  });

  it("workflow BR14, BR24: a docs review has no status and refuses implement and approve", async () => {
    fs.writeFileSync(path.join(dir, "docs", "a.md"), "# A\n");
    expect(await review("docs", { decision: "discuss" }, ["docs/a.md"])).toMatchObject({ decision: "discuss", status: null });
    expect(await review("docs", { decision: "implement" }, ["docs/a.md"])).toBeUndefined(); // 400: the review stays open.
    expect(await review("docs", { decision: "approve" }, ["docs/a.md"])).toBeUndefined(); // 400: `approve` is removed.
    expect(planStatus(path.join(dir, "docs", "a.md"))).toBeNull();
  });

  it("BR9: the hook blocks edits to an implementing plan, and allows other edits", () => {
    const plan = newPlan();
    approve(plan);
    runStatus(dir, plan, "implementing");
    const edit = { cwd: dir, tool_name: "Edit", tool_input: { file_path: plan } };
    expect(preToolUseBlock(edit, dir)).toMatch(/is locked \(implementing\)/);
    expect(preToolUseBlock({ ...edit, tool_input: { file_path: path.join(dir, "src", "x.ts") } }, dir)).toBeNull();
  });

  it("BR7: an implemented plan is view only in the review page", async () => {
    const plan = newPlan();
    approve(plan);
    implement(plan);
    const pageDir = path.join(dir, ".page");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html>");
    const server = await startReviewServer({ targetPath: path.join(dir, "docs"), projectDir: dir, pageDir, onFinish: () => {} });
    try {
      const file = await (await fetch(`${server.url}api/file?path=${encodeURIComponent(path.relative(dir, plan))}`)).json();
      expect(file).toMatchObject({ role: "view-only", commentFile: null });
    } finally {
      await server.close();
    }
  });
});

describe("Approve file (BR3–BR7)", () => {
  async function withServer(target: string, body: (url: string, result: () => ReviewResult | undefined) => Promise<void>) {
    const pageDir = path.join(dir, ".page");
    fs.mkdirSync(pageDir, { recursive: true });
    fs.writeFileSync(path.join(pageDir, "index.html"), "<!doctype html>");
    let result: ReviewResult | undefined;
    const server = await startReviewServer({ targetPath: path.join(dir, target), projectDir: dir, pageDir, onFinish: (r) => (result = r) });
    try {
      await body(server.url, () => result);
    } finally {
      await server.close();
    }
  }
  const post = (url: string, body: unknown) =>
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const q = (p: string) => `?path=${encodeURIComponent(p)}`;

  it("workflow BR28: the approve button approves the plan and undoes it; the review stays open", async () => {
    const plan = newPlan();
    const target = path.relative(dir, plan);
    await withServer(target, async (url, result) => {
      const file = await (await fetch(`${url}api/file${q(target)}`)).json();
      const session = await (await fetch(`${url}api/session`)).json();
      expect(session).toMatchObject({ targetIsPlan: true, files: [{ status: "in-review" }] });
      const response = await post(`${url}api/approve${q(target)}`, { version: file.version });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: "approved" });
      expect(effectiveStatus(plan)).toBe("approved");
      expect(result()).toBeUndefined(); // The review stays open.
      const undo = await post(`${url}api/approve${q(target)}`, { version: file.version, approved: false });
      expect(await undo.json()).toEqual({ status: "in-review" });
      expect((await post(`${url}api/approve${q(target)}`, { version: file.version, approved: false })).status).toBe(409);
      await post(`${url}api/approve${q(target)}`, { version: file.version, approved: true });
      await post(`${url}api/submit`, { decision: "discuss" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(result()).toMatchObject({ decision: "discuss", status: "approved", approvedFiles: [plan] });
    });
  });

  it("workflow BR17: an undone approval is not in approvedFiles", async () => {
    const plan = newPlan();
    const target = path.relative(dir, plan);
    await withServer(target, async (url, result) => {
      const file = await (await fetch(`${url}api/file${q(target)}`)).json();
      await post(`${url}api/approve${q(target)}`, { version: file.version });
      await post(`${url}api/approve${q(target)}`, { version: file.version, approved: false });
      await post(`${url}api/submit`, { decision: "discuss" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(result()).toMatchObject({ status: "in-review", approvedFiles: [] });
    });
  });

  it("BR3: 409 if the plan changed on disk or has pending threads; 404 for a docs file", async () => {
    const plan = newPlan();
    const target = path.relative(dir, plan);
    fs.writeFileSync(path.join(dir, "docs", "a.md"), "# A\n");
    await withServer(target, async (url) => {
      const file = await (await fetch(`${url}api/file${q(target)}`)).json();
      fs.writeFileSync(plan, "# Changed\n");
      expect((await post(`${url}api/approve${q(target)}`, { version: file.version })).status).toBe(409);
      const reloaded = await (await fetch(`${url}api/file${q(target)}`)).json();
      createThread(plan, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "Fix it.");
      expect((await post(`${url}api/approve${q(target)}`, { version: reloaded.version })).status).toBe(409);
      expect(effectiveStatus(plan)).toBe("in-review");
      const docs = await (await fetch(`${url}api/file${q("docs/a.md")}`)).json();
      expect((await post(`${url}api/approve${q("docs/a.md")}`, { version: docs.version })).status).toBe(404);
    });
  });
});

describe("docs files have no status (workflow BR23)", () => {
  it("setStatus refuses a docs file, and the store removes old status fields at the next write", () => {
    const overview = path.join(dir, "docs", "OVERVIEW.md");
    expect(() => setStatus(overview, "approved")).toThrow(/Only plans/);
    createThread(overview, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "x");
    const file = JSON.parse(fs.readFileSync(commentFilePathFor(overview), "utf8"));
    file.status = "approved";
    file.statusContentSha256 = "0".repeat(64);
    fs.writeFileSync(commentFilePathFor(overview), JSON.stringify(file));
    expect(planStatus(overview)).toBeNull();
    createThread(overview, { type: "plan", startLine: 1, endLine: 1, state: "attached" }, "y");
    const stored = JSON.parse(fs.readFileSync(commentFilePathFor(overview), "utf8"));
    expect(stored.status).toBeUndefined();
    expect(stored.statusContentSha256).toBeUndefined();
  });
});

describe("spike (WF-31)", () => {
  it("passes while the gate is open, and fails while a plan is implemented", () => {
    expect(() => runSpikeCheck(dir)).not.toThrow();
    const plan = newPlan();
    approve(plan);
    implement(plan);
    expect(() => runSpikeCheck(dir)).toThrow(/not consolidated/);
    expect(listPlans(dir)).toEqual([plan]); // No file created.
  });
});

describe("tweak (WF-34, WF-35, WF-47)", () => {
  const edit = (file: string) => ({ cwd: dir, tool_name: "Edit", tool_input: { file_path: file } });
  const marker = () => path.join(dir, ".do", "tweak.json");

  it("with no implemented plan, tweak start creates no marker", () => {
    expect(runTweakStart(dir)).toEqual({ marker: false, implementedPlans: [] });
    expect(fs.existsSync(marker())).toBe(false);
  });

  it("the marker opens the gate; tweak end records the change on the plan and deletes the marker", () => {
    const plan = newPlan();
    approve(plan);
    implement(plan);
    const src = path.join(dir, "src", "x.ts");
    expect(preToolUseBlock(edit(src), dir)).toMatch(/not consolidated/);
    expect(runTweakStart(dir)).toEqual({ marker: true, implementedPlans: ["plans/202611110905-add-login.md"] });
    expect(() => runTweakStart(dir)).toThrow(/in progress/);
    expect(preToolUseBlock(edit(src), dir)).toBeNull();
    expect(preToolUseBlock(edit(plan), dir)).toMatch(/is locked/); // BR13: never a plan file.
    expect(userPromptContext(dir)).toMatch(/tweak is in progress/);
    expect(() => runTweakEnd(dir, [path.relative(dir, plan)], "  ")).toThrow(/description/);
    runTweakEnd(dir, [path.relative(dir, plan)], "Button color is blue.\n", at);
    expect(readCommentFileOrEmpty(plan).tweaks).toEqual([
      { description: "Button color is blue.", createdAt: at.toISOString() },
    ]);
    expect(fs.existsSync(marker())).toBe(false);
    expect(preToolUseBlock(edit(src), dir)).toMatch(/not consolidated/);
    expect(runStatus(dir, plan).status).toBe("implemented"); // The plan is unchanged.
  });

  it("tweak end --abort deletes the marker with no record; tweak end needs an implemented plan", () => {
    const other = newPlan("other");
    const plan = newPlan();
    approve(plan);
    implement(plan);
    runTweakStart(dir);
    expect(() => runTweakEnd(dir, [path.relative(dir, other)], "x")).toThrow(/implemented plan/);
    runTweakEnd(dir, ["--abort"], "");
    expect(fs.existsSync(marker())).toBe(false);
    expect(readCommentFileOrEmpty(plan).tweaks).toBeUndefined();
  });
  it("WF-47: an old marker file counts as the tweak marker, and tweak end moves and deletes it", () => {
    const plan = newPlan();
    approve(plan);
    implement(plan);
    const old = path.join(dir, ".do", "quick-change.json");
    fs.writeFileSync(old, "{}\n");
    const src = path.join(dir, "src", "x.ts");
    expect(preToolUseBlock(edit(src), dir)).toBeNull();
    expect(() => runTweakStart(dir)).toThrow(/in progress/);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(marker())).toBe(true);
    runTweakEnd(dir, ["--abort"], "");
    expect(fs.existsSync(marker())).toBe(false);
  });
});
