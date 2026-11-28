import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runInit } from "../src/cli/workflow.ts";

describe("init docs layouts (WF-42, WF-44)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "do-layout-")));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const read = (rel: string) => fs.readFileSync(path.join(dir, rel), "utf8");

  it("single-project layout: project overview and its docs layout record", () => {
    expect(runInit(dir)).toContain("docs/OVERVIEW.md");
    expect(read("docs/OVERVIEW.md")).toContain("## 3. Domain concepts");
    expect(read("CLAUDE.md")).toContain("Docs layout: single-project.");
  });

  it("multi-project layout: root overview, project overviews and the record", () => {
    fs.mkdirSync(path.join(dir, "apps", "web"), { recursive: true });
    fs.mkdirSync(path.join(dir, "lib"));
    const created = runInit(dir, [
      { name: "web", root: "apps/web" },
      { name: "lib", root: "./lib/" },
    ]);
    expect(created).toEqual(expect.arrayContaining(["docs/OVERVIEW.md", "docs/web/OVERVIEW.md", "docs/lib/OVERVIEW.md"]));
    expect(read("docs/OVERVIEW.md")).toContain("## 2. Software projects");
    expect(read("docs/OVERVIEW.md")).not.toContain("Domain concepts");
    expect(read("docs/web/OVERVIEW.md")).toMatch(/^# Overview: web\n[\s\S]*## 3\. Domain concepts/);
    const claude = read("CLAUDE.md");
    expect(claude).toContain("Docs layout: multi-project.");
    expect(claude).toContain("| `web` | `apps/web/` | `docs/web/` |");
    expect(claude).toContain("| `lib` | `lib/` | `docs/lib/` |");
  });

  it("creates no docs file if docs/OVERVIEW.md exists, and keeps an existing do workflow section", () => {
    runInit(dir);
    fs.mkdirSync(path.join(dir, "a"));
    expect(runInit(dir, [{ name: "a", root: "a" }])).toEqual([]);
    expect(fs.existsSync(path.join(dir, "docs", "a"))).toBe(false);
    expect(read("CLAUDE.md")).toContain("Docs layout: single-project.");
  });

  it("refuses an invalid name, a repeated name and an invalid project root, with nothing created", () => {
    fs.mkdirSync(path.join(dir, "a"));
    expect(() => runInit(dir, [{ name: "A b", root: "a" }])).toThrow(/Invalid project docs name/);
    expect(() => runInit(dir, [{ name: "a", root: "a" }, { name: "a", root: "a" }])).toThrow(/twice/);
    expect(() => runInit(dir, [{ name: "a", root: "missing" }])).toThrow(/Invalid project root/);
    expect(() => runInit(dir, [{ name: "a", root: ".." }])).toThrow(/Invalid project root/);
    expect(fs.existsSync(path.join(dir, "docs"))).toBe(false);
  });
});
