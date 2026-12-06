# Overview: `do` plugin

## 1. Purpose

`do` is a Claude Code plugin for one workflow of change in a repository, with Markdown plans and docs, and for review of Markdown files in a web browser. One workflow covers the whole repository: one `plans/` and one `docs/` at the repository root, with docs for all software projects of the repository ([workflow.md](workflow.md), WF-38), in the single-project or the multi-project docs layout (WF-39). The user confirms the docs layout (WF-41). This plugin is one software project of the repository that [../OVERVIEW.md](../OVERVIEW.md) describes. With it, the user:

1. Writes a plan for one change with Claude (`/do:plan`), relative to the docs. For a change that is easier to judge by trying it out (e.g. a user interface), first lets Claude build a spike and iterates on it in the chat (`/do:spike`).
2. Reviews the plan, rendered in a web browser with its Mermaid diagrams and LaTeX math, and attaches comments to selected text (also deleted text), to one element of a Mermaid diagram, or to the whole review. Claude revises the plan, replies to each comment, and links each reply to the blocks of the file that belong to it.
3. Approves the plan, lets Claude implement it (`/do:implement`), and then lets Claude consolidate the change into the docs (`/do:consolidate`). Before the consolidation, the user tests the result, and makes small fixes with Claude in the chat (`/do:tweak`). If the plan turns out wrong during the implementation, or the result shows that the plan was not good enough, Claude pivots (`/do:pivot`): it updates the plan for a new review and keeps the code. The final plan moves to `plans-archive/` as a record.
4. Makes a small change with no plan file (`/do:tweak`), and reviews the docs at any time (`/do:review-docs`).

Each slash command has a one-letter form, e.g. `/do:i` for `/do:implement` ([workflow.md](workflow.md), WF-36).

It answers these questions: what does the reviewer want changed, and where exactly? What did Claude change for each comment, and what changed since the previous review? What is the current state of the software (the docs), and which changes are in progress (the plans and their statuses)?

The workflow is in [workflow.md](workflow.md).

## 2. Constraints

| # | Constraint |
|---|---|
| C1 | The plugin runs on the user's local computer only. No cloud service, no account. |
| C2 | The user's computer must have Node.js 22 LTS or later. |
| C3 | The plugin works offline. All web page assets are part of the plugin. |
| C4 | The plugin needs no `npm install` after plugin install. The built files in `dist/` are part of the plugin. |
| C5 | The plugin never changes a plan or docs Markdown file. Only Claude changes them. The one exception is the restore of a changed locked plan ([workflow.md](workflow.md), WF-7). |
| C6 | One user per review. |
| C7 | The plugin does not run Git, and does not assume that the project uses Git. All state is in project files. It only reads whether `.git` exists in the project directory, and then keeps the data directory in `.gitignore` ([comment-store.md](comment-store.md), STORE-13). `/do:init` tells Claude to read whether a parent directory has `.git` ([workflow.md](workflow.md), WF-40). |
| C8 | No plan, docs file or plugin function depends on a file in `plans-archive/`. The user can delete an archived plan at any time. |

## 3. Domain concepts

This is the full list of domain concepts of the plugin (WF-21).

| Term | Owner | Meaning |
|---|---|---|
| Plugin | Claude Code | A package that adds slash commands, skills, hooks and other features to Claude Code. |
| Slash command | Claude Code | A command the user types in Claude Code, e.g. `/do:review`. A plugin defines it as a Markdown file of instructions for Claude. |
| Skill | Claude Code | A Markdown file of instructions in a plugin. Claude Code loads it when its description matches the task, or when a command tells Claude to use it. |
| Hook | Claude Code | A command that Claude Code runs at a defined event. A `PreToolUse` hook runs before a tool call and can block it. A `UserPromptSubmit` hook runs when the user sends a message, and its output is added to Claude's context. |
| Background Bash task | Claude Code | A shell command that Claude starts with the Bash tool in background mode. It has no timeout. Claude Code wakes Claude when the command exits. |
| `CLAUDE_PLUGIN_ROOT` | Claude Code | Placeholder for the plugin's install directory. Claude Code replaces it in slash command and hook text. |
| Repository | Standard (version control) | The directory tree of all files that are maintained together, e.g. the working tree of a Git repository. |
| Software project | Standard | One piece of software with its own code in the repository, e.g. an app, a library or a Claude Code plugin. |
| Monorepo | Standard | A repository that holds more than one software project, or whose structure is made for more than one (e.g. a directory of packages or plugins). |
| Docs layout | This project (coined) | How `docs/` is split: the single-project layout or the multi-project layout ([workflow.md](workflow.md), WF-39). |
| Single-project layout | This project (coined) | The docs layout of a repository with one software project: `docs/OVERVIEW.md` is the project overview, and the other docs files are linked from it. |
| Multi-project layout | This project (coined) | The docs layout of a monorepo: `docs/OVERVIEW.md` is the root overview, and each software project has its docs in `docs/<project docs name>/`. |
| Root overview | This project (coined) | `docs/OVERVIEW.md` in the multi-project layout: a purpose section and the software projects table (WF-18). |
| Project overview | This project (coined) | The entry docs file of one software project: `docs/OVERVIEW.md` in the single-project layout, `docs/<project docs name>/OVERVIEW.md` in the multi-project layout. It holds the full list of domain concepts of its project (WF-21). |
| Project docs name | This project (coined) | The name of the docs subdirectory of a software project: lowercase ASCII letters, digits and `-`, unique in the repository (WF-39). |
| Project root | This project (coined) | The directory of the repository that holds the code of one software project, e.g. `plugins/do/` (WF-44). |
| Docs layout record | This project (coined) | The lines of the "do workflow" section of `CLAUDE.md` that state the docs layout and, for the multi-project layout, each software project with its project docs name, project root and docs directory (WF-44). |
| Project directory | This project (coined) | The root directory of the repository. Claude Code starts there, and it is the working directory of the `do` CLI that Claude runs. All paths of the workflow are in it ([workflow.md](workflow.md), WF-38). |
| Plan | This project | A Markdown file in `plans/` that describes one change over the docs. |
| Docs | This project | The Markdown files in `docs/` that describe the current state of the software. `docs/OVERVIEW.md` is the entry point. |
| Plan status | This project (coined) | The stage of a plan: `in-review`, `approved`, `implementing` or `implemented` ([workflow.md](workflow.md)). Docs files have no status. |
| Locked plan | This project (coined) | A plan with status `implementing` or `implemented`. Its content never changes ([workflow.md](workflow.md), WF-7). |
| Approval state | This project (coined) | The status of a plan as the review page shows it, through the approve button: `approved`, or not approved for any other status ([review-page.md](review-page.md), PAGE-41). Docs files have no approval state. |
| Approve button | This project (coined) | The button in the top bar of the review page that shows the approval state of the open plan and toggles it ([review-page.md](review-page.md), PAGE-40). |
| Pivot | This project (coined) | The change of an `implementing` or `implemented` plan when the plan cannot be implemented as written, or the result shows that the plan was not good enough. Claude starts it during `/do:implement`, or the user starts it with `/do:pivot`. The plan goes back to `in-review`, the code stays, and the implementation continues after the next approval ([workflow.md](workflow.md), WF-28, WF-45). |
| Started implementation | This project (coined) | The state of a plan that was `implementing` or `implemented` and went back to `in-review` by a pivot (comment file field `implementationStarted`). Its code changes stay in the project. |
| Spike | Standard (agile software development) | A quick, rough version of a feature, built to learn what the design should be before the plan is written ([workflow.md](workflow.md), WF-31, WF-32). |
| Tweak | This project (coined) | A small change that the user and Claude agree on in the Claude Code chat, with no plan file and no browser review (`/do:tweak`). Also a small fix of an implemented plan before its consolidation ([workflow.md](workflow.md), WF-33). |
| Tweak marker | This project (coined) | A file in the data directory that exists while a tweak is in progress and a plan is `implemented`. It opens the consolidation gate for Claude's file edits (WF-34). |
| Tweak record | This project (coined) | A short description of a tweak that was made while a plan was `implemented`, stored in the comment file of that plan for its consolidation (WF-35). |
| Default plan | This project (coined) | The plan that a slash command uses when it gets no plan path: the plan that was used most recently in the conversation (WF-37). |
| Solution summary | This project (coined) | The first subsection of the goal section of a plan, before the constraints. It describes the solution in short, with a focus on its business logic (WF-24). |
| Consolidation | This project (coined) | The step that updates the docs with one implemented plan, then archives that plan. |
| Consolidation gate | This project (coined) | The rules that block new implementation work and spikes while an implemented plan is not consolidated. Plans can be created and changed at all times ([workflow.md](workflow.md), WF-8 to WF-11). |
| Archived plan | This project (coined) | The final version of a consolidated plan, in `plans-archive/`, with no comment file. Only a record for the user (C8). |
| Rules skill | This project (coined) | The skill `do:rules` of the plugin that holds all writing and workflow rules for plans and docs. |
| Review target | This project (coined) | The argument of a review: one Markdown file, or one directory. |
| Linked file | This project (coined) | A Markdown file in the project directory, outside the review target, that the user opens through a link in the review page. |
| Review file | This project (coined) | A Markdown file that the user can comment on in a review: a file of the review target, or a linked file in `docs/` or `plans/`. A locked plan is never a review file. |
| View-only file | This project (coined) | A file that the review page shows with no comments: a linked file that is not a review file, or a locked plan. |
| Start file | This project (coined) | The file that the review page shows first. |
| Data directory | This project (coined) | The directory `.do/` in the project directory. It holds all comment files and the tweak marker. Git ignores it. |
| Comment file | This project (coined) | A JSON file directly in the data directory that holds the threads, the review snapshot and the status of one Markdown file. |
| `.gitignore` | Git | A text file in which each line names files that Git does not track. |
| Thread | Standard (review tools) | One anchor plus an ordered list of messages from the user and from Claude. |
| Anchor | This project (coined) | The data that ties a thread to a location in the file. There are three anchor types: a text anchor (a text span, based on the W3C Web Annotation `TextQuoteSelector`), a diagram anchor (one diagram element) and a plan anchor (the whole review). |
| Deleted-text anchor | This project (coined) | A text anchor on text that is in the review snapshot but not in the current content. |
| Diagram element | This project (coined) | One part of a rendered Mermaid diagram that the user can select, e.g. a flowchart node (box) or edge (arrow). |
| Element key | This project (coined) | The Mermaid source IDs that identify a diagram element, e.g. the start and end node IDs of a flowchart edge. |
| Detached thread | This project (coined) | A thread whose anchor is no longer found in the file. |
| Anchor base content | This project (coined) | The content that the saved anchors of a file refer to: the content the review server last gave to a page in this review, else the review snapshot. |
| Anchor carry-over | This project (coined) | The move of a text anchor through the diff to the text that replaced it. |
| Pending thread | This project (coined) | A thread with status `open` whose last message is from the user. Claude must act on it. |
| Sent thread | This project (coined) | A thread that was in a submitted review result. Only a thread that is not sent can be deleted. |
| Unsent text | This project (coined) | Text in a comment, reply or submit box on the review page that is not yet sent to the review server. |
| Content version | This project (coined) | The SHA-256 hash of the content of a Markdown file. |
| External comment change | This project (coined) | A change of a comment file on disk that the review server did not make itself. |
| Review state | This project (coined) | The content version and the count of external comment changes of each loaded file, and the version of the file list of the review target, as the review server sends them to the review page. |
| Event stream | Standard (HTML Server-Sent Events) | A long-lived HTTP response through which the review server pushes events to the review page. |
| Review outcome | This project (coined) | How a review ended: `submitted` (Submit), `closed` (Close) or `disconnected` (the review page was closed with no button). |
| Review decision | This project (coined) | The result of a submit: `comments`, `implement` or `discuss`. |
| Review snapshot | This project (coined) | The content of a review file as the review page showed it when the previous review ended. The page shows changes against it. |
| Leaf block | This project (coined) | A rendered block element that contains no other block element: a paragraph, heading, list item, table, code block, Mermaid diagram, display math block or horizontal rule. |
| Block change | This project (coined) | The diff result for a leaf block: `unchanged`, `added`, `changed` or `removed`. |
| Change marker | This project (coined) | The mark at the right side of the document column, next to a changed, added or removed block. |
| Deletion marker | This project (coined) | The red mark at the position of deleted text: inline for deleted words, a horizontal line for a removed block. |
| Block link | This project (coined) | A link from a Claude reply to one range of source lines of the file, with the source text of those lines at the time of the reply. |
| Linked blocks (of a thread) | This project (coined) | The leaf blocks that the block links of the last Claude reply of a thread point to. |
| Review round | This project (coined) | One cycle: the user comments in the browser and submits, then Claude revises the files, replies and links blocks. |
| Rule ID | This project (coined) | The ID of a business rule in the docs: a prefix for the docs file and a number, e.g. the rule `PAGE-1` is in [review-page.md](review-page.md). |

## 4. Architecture

### 4.1 Context

```mermaid
flowchart LR
    U([User])
    CC[Claude Code + Claude]
    P[do plugin]
    B[Web browser]
    FS[(Project files:<br/>plans, docs,<br/>.do/ comment files)]
    PA[(plans-archive/)]

    U -- types /do:* --> CC
    CC -- runs CLI, hooks, skill --> P
    P -- serves review page --> B
    U -- comments, approves --> B
    P -- reads Markdown, reads/writes comment files --> FS
    CC -- edits plans, docs, code --> FS
    P -- review result on stdout --> CC
    P -- moves final plan --> PA
```

### 4.2 Components

```mermaid
flowchart TB
    subgraph Plugin["do plugin"]
        CMDS["Slash commands and one-letter forms<br/>init, plan, spike, tweak, review,<br/>review-docs, implement, pivot, consolidate"]
        SKILL["Rules skill"]
        HOOKS["Hooks<br/>PreToolUse, UserPromptSubmit"]
        subgraph CLI["do CLI (Node.js)"]
            RV["review subcommand"]
            RS["Review server<br/>(HTTP, 127.0.0.1)"]
            RP["reply subcommand"]
            WF["Workflow subcommands<br/>init, new, status,<br/>restore, archive, tweak, hook"]
            CS["Comment store module"]
        end
        WP["Review page<br/>(HTML + JS bundle)"]
    end
    MD[(Markdown files)]
    CF[(Comment files)]

    CMDS -- instruct Claude to run --> RV
    CMDS -- instruct Claude to run --> RP
    CMDS -- instruct Claude to run --> WF
    CMDS -. use .-> SKILL
    HOOKS --> WF
    RV --> RS
    RS -- serves --> WP
    WP -- HTTP API --> RS
    RS --> CS
    RP --> CS
    WF --> CS
    CS -- read/write --> CF
    RS -- read only --> MD
    WF -- create, archive --> MD
```

| Component | Docs file |
|---|---|
| Workflow: plan lifecycle, pivot, spike, tweak, consolidation gate, workflow subcommands, hooks, rules skill, slash commands `/do:init`, `/do:plan`, `/do:spike`, `/do:tweak`, `/do:implement`, `/do:pivot`, `/do:consolidate`, one-letter forms | [workflow.md](workflow.md) |
| Review slash commands `/do:review`, `/do:review-docs` | [review-command.md](review-command.md) |
| `do` CLI: `review` and `reply` subcommands, review server, HTTP API, review result | [cli.md](cli.md) |
| Comment store module and comment file | [comment-store.md](comment-store.md) |
| Review page | [review-page.md](review-page.md) |

### 4.3 Review round

```mermaid
sequenceDiagram
    actor U as User
    participant C as Claude (Claude Code)
    participant R as review subcommand + Review server
    participant W as Review page (browser)
    participant F as Markdown + comment files

    U->>C: /do:review plans/x.md (or docs/)
    C->>R: start as background Bash task
    R->>W: open browser at local URL
    W->>R: load session and file
    W->>W: render, show changes, re-anchor threads, link lines
    U->>W: comment on text, deleted text or a diagram element
    W->>R: save each change
    R->>F: write comment file
    R-->>W: review state events, if a file changes on disk
    U->>W: Submit (or Implement now, or Continue in Claude Code)
    W->>R: submit
    R->>F: save review snapshots, statuses
    R-->>C: print review result, exit
    C->>F: edit the file of each pending thread
    C->>R: reply subcommand with block links, once per pending thread
    R->>F: append Claude message
    C->>U: summary, then run /do:review for next round (on Implement now: implement)
```

## 5. Technology choices

### 5.1 Runtime (part of the plugin)

| Technology | Used by | Reason |
|---|---|---|
| Claude Code plugin system | Plugin manifest, slash commands | The plugin extends Claude Code. |
| Claude Code plugin skills | rules skill | Ships the rules with the plugin, so they update with the plugin and no copy in a project can drift. |
| Claude Code plugin hooks (`PreToolUse`, `UserPromptSubmit`) | Consolidation gate, file rules, reminder | The only way to block Claude's file edits before they happen, and to add a reminder to every user message. |
| Node.js 22 LTS (minimum) | `do` CLI, review server | Common JavaScript runtime with long-term support. Its built-in modules supply all server needs. |
| Node.js built-in `http` module | Review server | Small local API. A web framework adds nothing here. |
| Node.js built-in `crypto` module | Review server, comment store, workflow | UUIDs, the random session token, and SHA-256 hashes of Markdown and comment files. |
| Node.js built-in `fs` module | Comment store, review server, workflow | Atomic write through temporary file and rename. `fs.watch` (with the `recursive` option for a directory) uses the change notification of the operating system, so changes on disk are detected at once. `rename` moves a plan to the archive in one step. |
| TypeScript | All code (CLI, server, page) | One language for server and browser. Static types for the data contracts. |
| Zod | Comment store, review server | Validates the comment file and API bodies at run time. TypeScript types come from the same schema, so types and validation cannot differ. |
| markdown-it | Review page | CommonMark renderer that gives the source line range of each block. |
| `markdown-it-anchor` and `github-slugger` | Review page | Heading IDs by the slug rules of GitHub, so links with fragments work the same on GitHub and in the review page. |
| `diff` (npm package, also called jsdiff) | Review page | Established Myers diff for block sequences and words. No dependencies. |
| Mermaid 12 | Review page | Renders Mermaid diagrams. Its SVG output marks diagram elements with their Mermaid source IDs, which diagram anchors need. |
| KaTeX 0.19 | Review page | Renders LaTeX math fast, offline (fonts and CSS are bundled). Its output keeps the LaTeX source, which text anchors need. One KaTeX version for all packages (npm `overrides`). |
| `@vscode/markdown-it-katex` | Review page | markdown-it plugin, maintained by Microsoft for Visual Studio Code, that finds `$…$` and `$$…$$` math. |
| Server-Sent Events, with the browser `EventSource` API | Review server, review page | Web standard for one-way push from server to page, with automatic reconnect, and no library. The open connection also tells the server whether a page is still there. |
| `open` (npm package) | `review` subcommand | Opens the default browser on macOS, Linux and Windows. |
| Browser DOM APIs (`Selection`, `Range`, `TreeWalker`, `caretPositionFromPoint`) | Review page | Standard APIs to read the text selection, find anchor text and find the comment under a click. |
| CSS Custom Highlight API | Review page | Highlights anchored text with no change to the rendered DOM, so anchor ranges stay valid. |
| SVG (inline, in the page) | Review page | Draws the link lines from comment cards to blocks. |
| Plain HTML and CSS, no UI framework | Review page | One view and few controls. A UI framework adds size and upkeep with no gain. |
| W3C Web Annotation `TextQuoteSelector` (standard data model) | Text anchors | Proven anchor model that survives edits to the document. |
| JSON | Comment file, review result, HTTP API | Native to Node.js and the browser. Easy for Claude to read. |

### 5.2 Development only

| Technology | Used for | Reason |
|---|---|---|
| npm | Development dependencies | Package manager that comes with Node.js. |
| esbuild | Bundles the CLI and the page into self-contained files in `dist/` | Removes the need for `npm install` at plugin install (C3, C4). Fast, and compiles TypeScript. |
| Vitest | Unit tests | Runs TypeScript tests with no extra setup. |
| jsdom | DOM for page tests in Vitest | Runs page logic without a real browser. Mermaid renders in jsdom when the tests stub SVG text measurement. |

## 6. Known limitations

The limitations of each component are in its docs file. These apply to the whole plugin:

| # | Limitation |
|---|---|
| L1 | The plugin has no list of all plans and their statuses, except the CLI `status` of one plan at a time. |
| L2 | One consolidation gate for the whole repository: an implemented plan for one software project blocks implementation work in all software projects until it is consolidated ([workflow.md](workflow.md), WF-38). |
| L3 | A "do workflow" section that the CLI `init` wrote with an earlier text keeps that text, because `init` changes nothing that exists ([workflow.md](workflow.md), WF-22). Only a missing docs layout record is added, by `/do:init` (WF-42). |
| L4 | The software projects are in two places: the docs layout record and the root overview table (WF-44). Only WF-43 keeps them the same; no tool checks it. Claude detects a change of the software projects by judgment. |
