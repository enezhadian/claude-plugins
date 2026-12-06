// Builds the self-contained plugin files in dist/ (C3, C4):
//   dist/do.js          `do` CLI (Node.js)
//   dist/page/          Review page (HTML, JS, CSS, KaTeX fonts)
//   dist/commands/      One-letter slash commands, made from the full command files (workflow BR20, BR21)

import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

fs.rmSync(dist, { recursive: true, force: true });

await build({
  entryPoints: [path.join(root, "src/cli/bin.ts")],
  outfile: path.join(dist, "do.js"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  minify: false,
  legalComments: "eof",
  logLevel: "warning",
});

await build({
  entryPoints: [path.join(root, "src/page/main.ts")],
  outdir: path.join(dist, "page/assets"),
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  assetNames: "fonts/[name]-[hash]",
  bundle: true,
  splitting: true,
  platform: "browser",
  target: ["chrome120", "firefox140", "safari17"],
  format: "esm",
  minify: true,
  legalComments: "eof",
  loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
  logLevel: "warning",
});

fs.copyFileSync(path.join(root, "src/page/index.html"), path.join(dist, "page/index.html"));

// One-letter forms of the slash commands: the same instructions as the full command file.
const SHORT_COMMANDS = {
  p: "plan",
  n: "init",
  r: "review",
  d: "review-docs",
  i: "implement",
  c: "consolidate",
  s: "spike",
  t: "tweak",
  v: "pivot",
};
fs.mkdirSync(path.join(dist, "commands"));
for (const [letter, name] of Object.entries(SHORT_COMMANDS)) {
  const full = fs.readFileSync(path.join(root, "commands", `${name}.md`), "utf8");
  const short = full.replace(/^(---\n(?:.*\n)*?description: )(.*)$/m, `$1(/do:${name}) $2`);
  if (short === full) throw new Error(`commands/${name}.md has no description line.`);
  fs.writeFileSync(path.join(dist, "commands", `${letter}.md`), short);
}

console.log("Built dist/do.js, dist/page/ and dist/commands/.");
