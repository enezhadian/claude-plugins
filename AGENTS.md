# Git branches

**Only look at the current branch and `main`.** Never read, diff, check out or otherwise inspect any other branch (local or remote), its commits or its files, unless the user explicitly asks for that specific branch.

# do workflow

This repository uses the `do` plugin workflow for all its software projects, and Claude Code starts at the repository root. A plan in `plans/` is reviewed, approved and implemented, then consolidated into `docs/` (entry point `docs/OVERVIEW.md`, which describes all software projects of the repository) and archived in `plans-archive/`. Use the rules skill (`do:rules`) for every plan and docs file, and the `/do:*` slash commands for every step. Never refer to `plans-archive/`.

Docs layout: multi-project. `docs/OVERVIEW.md` is the root overview. Software projects:

| Software project | Project root | Docs |
|---|---|---|
| `do` | `plugins/do/` | `docs/do/` |
