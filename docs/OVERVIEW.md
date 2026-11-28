# Overview: Claude Code plugins

## 1. Purpose

This repository is a Claude Code plugin marketplace, with the plugins that it lists. The marketplace file `.claude-plugin/marketplace.json` at the repository root lists the name and the source directory of each plugin, so that Claude Code users can add the marketplace and install a plugin from it. `README.md` at the repository root describes the marketplace and its plugins for users. The marketplace is not a software project.

The repository uses the multi-project docs layout of the `do` plugin ([do/workflow.md](do/workflow.md), WF-39): each software project has its docs in a subdirectory of `docs/`.

## 2. Software projects

| Software project | Directory | Purpose | Docs |
|---|---|---|---|
| `do` plugin | `plugins/do/` | Claude Code plugin for one workflow of change in a repository, with Markdown plans and docs, and for review of Markdown files in a web browser. | [do/OVERVIEW.md](do/OVERVIEW.md) |
