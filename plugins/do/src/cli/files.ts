// Review target and file access rules (plan BR1–BR4, BR9).

import fs from "node:fs";
import path from "node:path";

/** Name order by code points (BR4), not by locale. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * BR1, BR4: all `.md` files in the directory and its subdirectories, in navigation order:
 * `OVERVIEW.md` first, then the other files, then the subdirectories, each in code-point order.
 * Entries whose name starts with `.` are skipped. Symbolic links are not followed.
 */
export function listMarkdownFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !e.name.startsWith("."));
  const files = entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => e.name)
    .sort((a, b) => (a === "OVERVIEW.md" ? -1 : b === "OVERVIEW.md" ? 1 : byCodePoint(a, b)));
  const dirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort(byCodePoint);
  return [
    ...files.map((name) => path.join(dir, name)),
    ...dirs.flatMap((name) => listMarkdownFiles(path.join(dir, name))),
  ];
}

/** BR3: the start file of a directory target. */
export function startFileOf(dir: string, files: readonly string[]): string | undefined {
  const overview = path.join(dir, "OVERVIEW.md");
  return files.includes(overview) ? overview : files[0];
}

/** True if `child` is `parent` or inside it. */
export function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * BR2: resolves a path relative to the project directory. Returns the absolute path only for an
 * existing `.md` file whose real path is inside the project directory. Else null.
 */
export function resolveProjectFile(projectDir: string, relativePath: string): string | null {
  if (relativePath === "" || relativePath.includes("\0") || !relativePath.endsWith(".md")) return null;
  const absolute = path.resolve(projectDir, relativePath);
  if (!isInside(projectDir, absolute)) return null;
  try {
    const real = fs.realpathSync(absolute);
    if (!isInside(fs.realpathSync(projectDir), real) || !real.endsWith(".md")) return null;
    if (!fs.statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return absolute;
}

/** Path relative to the project directory, with `/` separators. */
export function toProjectPath(projectDir: string, absolute: string): string {
  return path.relative(projectDir, absolute).split(path.sep).join("/");
}

/** BR9: a linked file in `docs/` or `plans/` of the project directory is a review file. */
export function isInReviewDirectory(projectDir: string, absolute: string): boolean {
  return ["docs", "plans"].some((name) => {
    const dir = path.join(projectDir, name);
    return absolute !== dir && isInside(dir, absolute);
  });
}
