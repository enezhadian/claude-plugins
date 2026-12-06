# `do` plugin for Claude Code

> [!WARNING]
> This plugin is an early work in progress. Some features are still rough, and you may hit bugs or awkward workflows. Its commands and file formats can change without notice.

`do` gives [Claude Code](https://claude.com/claude-code) an opinionated, lightweight workflow for software development: plan each change, review it, build it, and keep the docs current.

Plan files usually pile up in a project. Each plan describes a change to the code (a delta, like an imperative program), so it is correct only for one point in the project history. `do` uses a plan only while the change is in progress. After the change, Claude merges the plan into the docs, which always give a current, declarative description of the software.

## How it works

1. **Plan.** Claude writes a plan for the change as a Markdown file in `plans/`. For a change that is easier to judge by trying it out (e.g. a user interface), Claude can first build a spike (a quick, rough version) and change it from feedback in the chat (`/do:spike`).
2. **Review.** The plan opens in the web browser. Comments attach to selected text or to a part of a diagram, as in a document review tool. Claude changes the plan and replies to each comment. This repeats until the plan is correct and approved.
3. **Implement.** Claude writes the code from the approved plan. You test the result. Claude makes small fixes in the chat (`/do:tweak`). If the plan was not good enough, Claude updates the plan for a new review and keeps the code (`/do:pivot`).
4. **Update the docs.** Claude adds the change to the docs in `docs/`. The docs always describe the current state of the software. The plan moves to `plans-archive/` as a record.

Each step is a slash command in Claude Code: `/do:plan`, `/do:review`, `/do:implement` and `/do:consolidate`. For a small change, `/do:tweak` skips the plan and the browser review.

## Requirements

- Claude Code
- Node.js 22 or later

The plugin runs only on the local computer and works offline. It has no account and sends no data to a server.

## Installation

In Claude Code, add the plugin marketplace and install the plugin:

```
/plugin marketplace add enezhadian/claude-plugins
/plugin install do@enezhadian
```

Then start Claude Code at the root of the repository and run `/do:init`. Claude proposes a docs layout, and you confirm it:

- **Single-project layout**, for a repository with one software project: `docs/OVERVIEW.md` is the overview of the project.
- **Multi-project layout**, for a monorepo: `docs/OVERVIEW.md` links to one overview per software project, in `docs/<project>/OVERVIEW.md`.

`/do:init` creates `plans/` and the docs overviews, and adds the workflow rules and the docs layout to the `CLAUDE.md` of the repository. One workflow covers the whole repository. When a later change adds, removes or moves a software project, Claude asks you to confirm the new layout.

For the full description, see [docs/do/OVERVIEW.md](../../docs/do/OVERVIEW.md).

## License

[MIT](../../LICENSE)
