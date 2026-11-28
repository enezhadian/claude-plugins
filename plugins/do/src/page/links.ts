// Links between Markdown files and the URL fragment of the page (plan BR5, BR7).

export type LinkTarget =
  | { kind: "external" }
  | { kind: "fragment"; id: string }
  | { kind: "file"; path: string; fragment: string | null }
  | { kind: "unavailable" };

/** Normalizes a path with `/` separators. Returns null if it leaves the project directory. */
function normalize(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

function decode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** BR5: what a link in the file at `currentPath` (relative to the project directory) points to. */
export function classifyLink(href: string, currentPath: string): LinkTarget {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  if (scheme) return ["http", "https", "mailto"].includes(scheme[1]!.toLowerCase()) ? { kind: "external" } : { kind: "unavailable" };
  if (href.startsWith("#")) {
    const id = decode(href.slice(1));
    return id ? { kind: "fragment", id } : { kind: "unavailable" };
  }
  if (href.startsWith("/") || href.includes("?")) return { kind: "unavailable" };
  const hash = href.indexOf("#");
  const rawPath = hash >= 0 ? href.slice(0, hash) : href;
  const fragment = hash >= 0 ? decode(href.slice(hash + 1)) : null;
  const decoded = decode(rawPath);
  if (!decoded || !decoded.endsWith(".md")) return { kind: "unavailable" };
  const dir = currentPath.includes("/") ? currentPath.slice(0, currentPath.lastIndexOf("/")) : "";
  const path = normalize(`${dir}/${decoded}`);
  if (!path) return { kind: "unavailable" };
  return { kind: "file", path, fragment: fragment || null };
}

/** BR7: the URL fragment `#/<path>` or `#/<path>#<heading ID>`. */
export function routeHash(path: string, fragment: string | null = null): string {
  return `#/${encodeURI(path)}${fragment ? `#${encodeURIComponent(fragment)}` : ""}`;
}

export function parseRoute(hash: string): { path: string; fragment: string | null } | null {
  if (!hash.startsWith("#/")) return null;
  const rest = hash.slice(2);
  const index = rest.indexOf("#");
  try {
    const path = decodeURI(index >= 0 ? rest.slice(0, index) : rest);
    const fragment = index >= 0 ? decodeURIComponent(rest.slice(index + 1)) : null;
    return path === "" ? null : { path, fragment: fragment || null };
  } catch {
    return null;
  }
}

/** BR3: the run of lines equal to a block link's source text, nearest to its stored start line. */
export function locateLink(lines: readonly string[], markdown: string, startLine: number): { start: number; end: number } | null {
  const wanted = markdown.split("\n");
  let best: { start: number; end: number } | null = null;
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    if (!wanted.every((line, k) => lines[i + k] === line)) continue;
    if (!best || Math.abs(i + 1 - startLine) < Math.abs(best.start - startLine)) best = { start: i + 1, end: i + wanted.length };
  }
  return best;
}
