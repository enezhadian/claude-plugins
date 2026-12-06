# Workflow: plan lifecycle and consolidation

## 1. Purpose

The workflow makes every change to a repository go through one lifecycle, with one workflow for the whole repository: a plan is written, reviewed, approved and implemented; then the change is consolidated into the docs, and the plan is archived. An implementation can pivot when the plan turns out wrong or the result shows that the plan was not good enough, a spike can come before the plan, and a small change can skip the plan as a tweak, also to fix an implemented plan before its consolidation. This docs file covers the plan statuses, the locked implementation, the pivot, the spike, the tweak, the consolidation gate, the file and name rules, the docs layouts, the rules skill, the hooks, the workflow subcommands of the `do` CLI, and the slash commands `/do:init`, `/do:plan`, `/do:spike`, `/do:tweak`, `/do:implement`, `/do:pivot`, `/do:consolidate` and their one-letter forms. Domain concepts are in [OVERVIEW.md](OVERVIEW.md#3-domain-concepts).

## 2. Architecture

### 2.1 Plan lifecycle

```mermaid
stateDiagram-v2
    [*] --> InReview : /do:plan (also to end a spike, WF-32)
    InReview --> InReview : review round with comments
    InReview --> Approved : approve button, or Implement now (WF-5)
    Approved --> InReview : plan content changes (WF-3), or Undo (WF-5)
    Approved --> Implementing : /do:implement (WF-6)
    Implementing --> InReview : pivot (by Claude, or /do:pivot), code stays (WF-28)
    Implementing --> Implemented : work done, tests pass (WF-6)
    Implemented --> Implemented : /do:tweak, tweak record (WF-35)
    Implemented --> InReview : /do:pivot, code stays (WF-28, WF-45)
    Implemented --> [*] : /do:consolidate, archived at once (WF-13)
```

### 2.2 Consolidation

```mermaid
sequenceDiagram
    actor U as User
    participant C as Claude
    participant P as do CLI

    U->>C: /do:consolidate plan
    C->>P: status of plan
    P-->>C: implemented
    C->>C: read the plan, its tweak records, the docs and the code
    C->>C: update docs to the new current state
    C->>P: archive plan (no question)
    P-->>C: plan moved to plans-archive/, its comment file deleted
    C->>U: changed docs files, archived plan, /do:review-docs is available
```

### 2.3 Pivot

```mermaid
sequenceDiagram
    actor U as User
    participant C as Claude
    participant P as do CLI
    participant R as Review page

    alt started by Claude
        C->>C: /do:implement finds an issue with the plan
    else started by the user
        U->>C: /do:pivot plan, what must change
    end
    C->>P: status plan
    P-->>C: implementing or implemented
    C->>U: the issue, and questions if needed
    U->>C: answers
    C->>P: status plan in-review
    P-->>C: in-review, implementationStarted true
    C->>C: update the plan, with its tweak records
    C->>R: review round of the plan
    U->>R: comments, or Implement now
    R-->>C: decision implement, plan approved
    C->>P: status plan implementing
    C->>C: continue from the current code
```

### 2.4 Spike

```mermaid
sequenceDiagram
    actor U as User
    participant C as Claude
    U->>C: /do:spike description
    C->>C: build the spike in the project code
    C->>U: how to see it (e.g. run the app, open a page)
    loop until the user runs /do:plan
        U->>C: feedback in the chat
        C->>C: change the spike
    end
    U->>C: /do:plan
    C->>C: create and write the plan, with the spike as the start
    C->>U: suggest /do:review
```

### 2.5 Tweak

```mermaid
flowchart TB
    S["/do:tweak description"] --> A{Clear and small?}
    A -- unclear --> Q[Claude asks in the chat] --> A
    A -- too large --> N[Suggest /do:pivot or /do:plan]
    A -- yes --> M[CLI tweak start]
    M --> G{A plan is implemented?}
    G -- no, no marker --> I1[Implement, test] --> D[Update docs]
    G -- yes, marker created --> I2[Implement, test] --> E[CLI tweak end: record on the plan, marker deleted]
    D --> Z[Short summary]
    E --> Z
```

## 3. Business rules

### 3.1 Status

| # | Rule |
|---|---|
| WF-1 | Every plan has exactly one status: `in-review`, `approved`, `implementing` or `implemented`. A plan with no stored status is `in-review`. A plan with status `implementing` or `implemented` is a locked plan. Docs files and all other files have no status: the CLI refuses to set one, and the comment store removes the status fields from their comment files at the next write ([comment-store.md](comment-store.md), STORE-15). |
| WF-2 | The status is stored in the comment file of the plan, with the SHA-256 hash of its content at the time the status was set ([comment-store.md](comment-store.md)). |
| WF-3 | If the status is `approved` and the current content hash differs from the stored hash, the status is `in-review`. The comment store stores this change at its next write (STORE-10). |
| WF-4 | On submit, the review page sends a review decision ([review-page.md](review-page.md), PAGE-13). If there are pending threads or a comment on the whole review, the decision is `comments`. If not, the user picks **Continue in Claude Code** (decision `discuss`), or **Implement now** (decision `implement`) if the review target is one plan file. |
| WF-5 | The decision `implement` sets the status `approved` for the review target plan, with the hash of the content that the page showed ([cli.md](cli.md), CLI-20). The decision `discuss` changes no status. The approve button of the review page ([review-page.md](review-page.md), PAGE-40) approves the open plan, or undoes its approval (status `in-review`), with the review still open. |
| WF-6 | At its start, `/do:implement` sets the status `implementing` with the CLI `status <plan> implementing`. The CLI accepts this only for an `approved` plan, and stores the plan content in the comment file. When the work is done and all tests pass, Claude runs the CLI `status <plan> implemented`, with no question to the user. The CLI accepts this only for an `implementing` plan. If the tests do not pass, Claude reports it, and the plan stays `implementing`. If the user asks to stop, Claude stops, and the plan stays `implementing`. The CLI `status` allows no other status changes, except the pivot of WF-28. |
| WF-7 | A locked plan never changes. It gets no review, and it is a view-only file in the review page. If its current content hash differs from the stored hash, the CLI subcommands `review`, `init`, `plan`, `spike`, `status`, `tweak` and `archive` report this and stop. Claude offers the user to restore the plan; on yes, it runs the CLI `restore`, which writes the stored content back. This is the only case in which the plugin writes a Markdown file. |
| WF-28 | Pivot. Claude starts a pivot during `/do:implement` when it finds that the plan cannot be implemented as written: it stops the work and tells the user the issue. The user starts a pivot with `/do:pivot` (WF-45). Both use the same steps: if the fix is not clear, Claude asks the user first. Then it runs the CLI `status <plan> in-review`, updates the plan so that it describes the full change relative to the docs (the parts of the implementation that stay, what changes, and the content of the tweak records of the plan), and starts a review round of the plan (as `/do:review`). It keeps all code changes and asks no keep-or-revert question. The CLI accepts `in-review` only for an `implementing` or `implemented` plan, and refuses while the tweak marker exists. It sets `implementationStarted` true, clears `lockedMarkdown`, and keeps the tweak records. The plan is then unlocked. |
| WF-29 | Only one plan can have implementation work at a time: a plan that is `implementing`, or a plan with `implementationStarted` true. While such a plan exists, the CLI refuses `status <other plan> implementing`, and names that plan. |
| WF-30 | `/do:implement` on a plan with `implementationStarted` true (shown in the output of the CLI `status`) continues from the current code. It first reads the current code changes and the plan changes, then adapts the code to the updated plan. The CLI removes `implementationStarted` when the plan becomes `implemented`. |
| WF-45 | `/do:pivot [<plan>] [<description>]` starts a pivot (WF-28). With no plan, Claude uses the default plan (WF-37). For a plan that is not `implementing` or `implemented`, Claude tells the user the status and stops. If the description is empty and the chat does not make clear what must change, Claude asks the user first. After a pivot of an `implemented` plan, no plan is `implemented`, so the consolidation gate opens; WF-29 still blocks the implementation of other plans. |

### 3.2 Consolidation gate

| # | Rule |
|---|---|
| WF-8 | While any plan is `implemented`, the CLI `spike` and the CLI `status <plan> implementing` refuse, so `/do:spike` and `/do:implement` cannot start. They name the plans to consolidate first. The CLI `plan` does not check the gate: plans can be created at all times. It still applies WF-7 and WF-17. |
| WF-9 | While any plan is `implemented`, the `PreToolUse` hook blocks Claude's file edits outside `docs/` and `plans/`, except while the tweak marker exists (WF-34). Edits in `plans/` still follow WF-11 (locked plans) and WF-16 (no new plan files). The block message names the plans to consolidate, says that docs and plans can change, names `/do:tweak` for a small fix of the implementation and `/do:pivot` to revisit the plan, and tells Claude to tell the user. |
| WF-10 | While any plan is `implemented`, the `UserPromptSubmit` hook adds this to Claude's context at each user message: the names of the plans that are implemented but not consolidated, the instruction to tell the user before Claude implements anything or builds a spike, with or without `do` slash commands, `/do:tweak` for a small fix of the implementation, `/do:pivot` to revisit the plan, and the note that plans can be created, changed and reviewed. While the tweak marker exists, it also adds a reminder that a tweak is in progress and how to end it. |
| WF-11 | The `PreToolUse` hook always blocks Claude's file edits to a locked plan, to any file in the data directory, and to any file named `*.comments.json`. |
| WF-12 | `/do:implement` refuses a plan that is not `approved`. `/do:consolidate` refuses a plan that is not `implemented`. Consolidation affects only the one plan that it consolidates; other plans stay in `plans/`, unchanged. |
| WF-13 | `/do:consolidate` updates the docs from the plan, its tweak records (WF-35) and the code, with the docs move of WF-43 if the plan has one, then runs the CLI `archive` at once, with no question. Where a tweak record or the code differs from the plan, the docs follow the code. A docs review is not a step of the workflow; the user can run `/do:review-docs` at any time. The CLI `archive` needs only the plan status `implemented`, with the current content hash equal to the stored hash. It moves the plan file to `plans-archive/` with the same file name, creates that directory if needed, and deletes the comment file of the plan. The comment files of the docs files stay: their review snapshots are the base of the next change display. If `plans-archive/` has a file with the same name, the CLI refuses. |
| WF-14 | The plugin never reads `plans-archive/`. Plans and docs never link to or refer to an archived plan. |

### 3.3 Files and names

| # | Rule |
|---|---|
| WF-15 | A plan file name is `<timestamp>-<name>.md`. The timestamp is the local creation time, as year, month, day, hour and minute (12 digits). The name is a short form of the description of the change: lowercase ASCII letters and digits, words joined by `-`, at most 50 characters. |
| WF-16 | Only the CLI `plan` (run by `/do:plan`) creates plan files. The `PreToolUse` hook blocks Claude's creation of a new Markdown file in `plans/`. |
| WF-17 | If a plan with the same file name exists, the CLI `plan` refuses. |
| WF-18 | `docs/OVERVIEW.md` describes all software projects of the repository at the top level. In the single-project layout, it is the project overview. In the multi-project layout, it is the root overview, with two sections only: "Purpose" (what the repository is, and the repository-wide things that are not a software project, e.g. a plugin marketplace file) and "Software projects" (a table: name, directory, purpose, link to the project overview). A project overview has the sections of a docs file (WF-25) and links to the other docs files of its project. Every docs file of a project is in the docs directory of the project, and reachable from its project overview through links. |
| WF-19 | Docs describe the current state only. They never describe planned work, history or steps. |
| WF-20 | A plan describes its change relative to the docs. It names the docs files that the change affects in the subsection "Affected docs" of its delivery steps, and refers to docs rules by their rule IDs. |
| WF-21 | The domain concepts section of the project overview of a software project is the only full list of domain concepts of that project. The domain concepts section of a plan lists, per affected software project, only the concepts that the plan adds or changes. Consolidation merges them into the project overview of that project. |
| WF-22 | The CLI `init` changes nothing that exists. It creates only the missing items: `plans/`, the docs overviews of WF-42, and a "do workflow" section (heading `# do workflow`) in the `CLAUDE.md` of the project directory. The section names the workflow, says that it covers all software projects of the repository, that `docs/OVERVIEW.md` describes all of them and that Claude Code starts at the repository root, and points to the rules skill `do:rules` and the `/do:*` slash commands. The section ends with the docs layout record (WF-44). If `CLAUDE.md` is a symbolic link (e.g. to `AGENTS.md`), `init` writes to the file that it points to. In a Git repository, it also makes sure that `.gitignore` has the data directory ([comment-store.md](comment-store.md), STORE-13). It does not create `plans-archive/`. |
| WF-38 | The workflow covers the whole repository. The project directory is the repository root, and Claude Code starts there. The repository has one `plans/`, one `plans-archive/`, one `docs/` and one data directory, at the root. A plan can change one or more software projects. The consolidation gate (WF-8 to WF-11) and the one-implementation rule (WF-29) apply to the whole repository. |
| WF-39 | The docs describe all software projects of the repository, in one of two docs layouts. A monorepo (a repository that holds more than one software project, or whose structure is made for more than one, e.g. a plugin marketplace, a workspaces setup or a directory of packages) uses the multi-project layout: each software project has one docs directory `docs/<project docs name>/` with all its docs files. The project docs name is a short form of the project name: lowercase ASCII letters, digits and `-`, unique in the repository. Any other repository uses the single-project layout: all docs files in `docs/`. Rule IDs stay unique across all docs (WF-25). |
| WF-40 | Before `/do:init` runs the CLI `init`, Claude checks that the working directory is the repository root: it has `.git`, or no parent directory has `.git`. If a parent directory has `.git`, Claude tells the user the repository root, asks whether to set up the workflow in the current directory anyway, and stops on no. |
| WF-41 | Claude never picks the docs layout alone. It proposes the layout, and for the multi-project layout the software projects with their project roots and project docs names, and the user confirms or changes them. Claude does this at `/do:init` (WF-42), and in `/do:plan` when the change adds, removes or moves a software project (WF-43). |
| WF-42 | `/do:init` applies WF-41 before it runs the CLI `init`, and passes each confirmed software project as `--project <project docs name> <project root>`. With no `--project`, the CLI `init` uses the single-project layout. With no `docs/OVERVIEW.md`, it creates the project overview (single-project layout), or the root overview with the headings of WF-18 and one `docs/<project docs name>/OVERVIEW.md` per software project with the headings of a docs file (multi-project layout). If `docs/OVERVIEW.md` exists, it creates no docs file: a change of layout is a plan (WF-43). It refuses a name that does not match WF-39, a name given twice, and a project root that is not a directory inside the project directory, with nothing created. If the "do workflow" section exists but has no docs layout record, Claude adds the record to the section. |
| WF-43 | A plan that adds, removes or moves a software project, after the confirmation of WF-41, has a delivery step that updates the docs layout record; `/do:implement` does it, because `/do:consolidate` edits only `docs/`. The plan changes the software projects table of the root overview in its "Affected docs" subsection. If the other layout then applies, "Affected docs" also lists the move of the docs: the old and new path of each docs file, and the new or removed root overview. `/do:consolidate` moves the docs files, writes or removes the root overview, splits or merges the domain concepts by WF-21, and fixes all links between docs files. Rule IDs do not change. |
| WF-44 | The docs layout record is the end of the "do workflow" section of `CLAUDE.md`. It states the docs layout. For the multi-project layout, it has a table of the software projects: project docs name, project root, docs directory. Claude uses it to find the project overview of a file. The software projects table of the root overview has the same software projects (WF-43). |

### 3.4 Rules skill

| # | Rule |
|---|---|
| WF-23 | The rules skill holds: the general principles (ASD-STE100 simplified technical English, keep it simple, do only what is asked, when in doubt ask, prefer quality over development cost); the precision rules (name the concrete thing, say whose concept it is); the plan file rules; the docs file rules; and the workflow rules WF-14 to WF-21, WF-38, WF-39 and WF-41 to WF-44. |
| WF-24 | Plan file rules: top-down at several levels of abstraction; start with the goal, its solution summary and the constraints, then domain concepts (WF-21), then zoom in; the goal section starts with the subsection "Solution summary", before the constraints, a short description of the solution with a focus on its business logic, as a summary of the rest of the plan; architecture as diagrams; for each primary component what it consumes, what it produces, its contract and its business rules; a field-level spec and the store for each dataset; numbered business rules, referenced from the components; established tools with a one-line reason; every technology with a short reason; no code, no examples, no detailed folder layouts; close with delivery steps (the first subsection is "Affected docs", WF-20), done criteria, known limitations and out of scope; concise, with tables and diagrams over prose. |
| WF-25 | Docs file rules: the plan file rules of WF-24, except the solution summary, delivery steps, done criteria and out of scope. Docs keep known limitations. Each docs file starts with a purpose section. Business rules in docs have rule IDs: a prefix for the docs file and a number, unique across all docs. |
| WF-26 | Claude uses the rules skill when it writes or edits a file in `plans/` or `docs/`, and in every `do` slash command. The commands tell Claude to use it. |
| WF-27 | A rule in the project `CLAUDE.md` takes precedence over the rules skill. |

### 3.5 Spike and tweak

| # | Rule |
|---|---|
| WF-31 | `/do:spike <description>` needs an open consolidation gate. It runs the CLI `spike`, which applies WF-7 and WF-8 with no file created, and stops with its error. |
| WF-32 | Claude builds the spike in the project code, fast and rough, with no tests. It tells the user how to see it, and that `/do:plan` ends the spike. It changes the spike from the user's feedback in the chat. When the user runs `/do:plan` in the same conversation, the description is optional; Claude writes the plan from the description, the chat and the spike, with a section "Spike" that lists the spike files and what the implementation keeps, changes or removes. The spike code stays in the project as the start of the implementation. |
| WF-33 | `/do:tweak <description>` makes a tweak, also a small fix of an implemented plan before its consolidation. Claude asks in the chat if the change is not clear. It refuses if the change needs new components, new data or new business rules, and suggests `/do:pivot` if the change belongs to an `implemented` plan that must be revisited, else `/do:plan`. It never creates or changes a plan file; WF-11 still applies. |
| WF-34 | Claude starts a tweak with the CLI `tweak start`. With no `implemented` plan, the CLI creates no marker; Claude implements the change, runs the tests, and updates the docs to the new state. With an `implemented` plan, the CLI creates the tweak marker (it refuses if the marker exists); while the marker exists, the `PreToolUse` hook does not apply WF-9. Claude implements the change and runs the tests, and does not update the docs. |
| WF-35 | Claude ends a tweak with an `implemented` plan with the CLI `tweak end <plan>` and a short description on stdin. The CLI accepts only an `implemented` plan and a description that is not empty. It appends a tweak record to the comment file of that plan and deletes the marker. If more than one plan is `implemented`, Claude picks the plan that the change belongs to and names it to the user. The CLI `tweak end --abort` deletes the marker with no record. |
| WF-46 | When `/do:implement` sets the status `implemented`, its summary tells the user, before `/do:consolidate`: test the result, fix small issues with `/do:tweak`, and revisit the plan with `/do:pivot` if it was not good enough. |
| WF-47 | Older versions of the plugin used the marker file `.do/quick-change.json`. The CLI and the hooks treat it as the tweak marker. The CLI `tweak start` and `tweak end` first move it to `.do/tweak.json`, or delete it if `.do/tweak.json` exists. |

### 3.6 Slash commands

| # | Rule |
|---|---|
| WF-36 | Each slash command has a one-letter form with the same instructions and arguments: `p` (`plan`), `n` (`init`), `r` (`review`), `d` (`review-docs`), `i` (`implement`), `c` (`consolidate`), `s` (`spike`), `t` (`tweak`), `v` (`pivot`). The build creates each one-letter command file in `dist/commands/` from the full command file in `commands/`, so their instructions cannot differ. The plugin manifest lists both directories. |
| WF-37 | If `/do:review`, `/do:implement` or `/do:consolidate` gets no path, Claude uses the default plan and tells the user in one sentence which plan it uses. If the conversation has no plan, Claude asks the user for the path. |

## 4. Components

### 4.1 Slash commands

| Command | Consumes | Produces | Contract | Rules |
|---|---|---|---|---|
| `/do:init` (`n`) | The working directory and the repository tree. The "do workflow" section, if it exists. | The root check of WF-40, the confirmed docs layout (WF-41), then the missing items of WF-22 and WF-42, through the CLI `init`. A missing docs layout record. Claude shows what was created. | Safe to run again. Asks before it sets up the workflow in a subdirectory of a Git repository. Always asks the user to confirm the docs layout. | WF-22, WF-40 to WF-42, WF-44 |
| `/do:plan <description>` (`p`) | A description of the change, of any length; optional after a spike. The docs layout record, `docs/OVERVIEW.md`, the project overview of each affected software project, and the other affected docs. | Claude derives the name from the description, runs the CLI `plan`, and writes the plan content relative to the docs, by WF-24. After a spike, from the spike (WF-32). If a requirement is unclear, Claude asks first. Then it suggests `/do:review`. | Without a description and with no spike, Claude asks what the change is. Asks the user to confirm a change of the software projects (WF-41). Stops with the CLI error if a locked plan was changed or the name exists. Works also while a plan is `implemented`. | WF-8, WF-15, WF-17, WF-20, WF-21, WF-24, WF-26, WF-32, WF-41, WF-43 |
| `/do:spike <description>` (`s`) | A description of the change. `docs/OVERVIEW.md`, the project overview of each affected software project, and the other affected docs. | The spike code, changed from the user's feedback. | Stops with the CLI error of `spike`. Ends with `/do:plan`. Creates no plan file. | WF-31, WF-32 |
| `/do:tweak <description>` (`t`) | A description of a small change, or of a small fix of an implemented plan. `docs/OVERVIEW.md`, the project overview of each affected software project, the other affected docs, and the code. | The code change, and a docs update or a tweak record. A short summary. | Never creates a plan file. Refuses a change that is too large, or that adds, removes or moves a software project, and suggests `/do:pivot` or `/do:plan`. | WF-33 to WF-35, WF-47 |
| `/do:implement [<plan>]` (`i`) | An `approved` plan, or the default plan. The docs. | The status `implementing` at the start. The implementation, continued from the current code after a pivot, and a run of the project tests. The update of the docs layout record, if the plan has that step (WF-43). When the tests pass, the status `implemented`, a short summary, and the message of WF-46. A pivot by the steps of `/do:pivot` when the plan must change. | Stops with the CLI error if the plan is not `approved`, another plan has implementation work, or the gate is closed. | WF-6, WF-8, WF-12, WF-28 to WF-30, WF-37, WF-43, WF-46 |
| `/do:pivot [<plan>] [<description>]` (`v`) | An `implementing` or `implemented` plan, or the default plan; an optional description of what must change. The plan, its docs, the current code changes and the tweak records of the plan. | The status `in-review` through the CLI, the updated plan, and a review round. After **Implement now**, the implementation continues from the current code (WF-30). | Never reverts code. Edits only the plan file. Stops with the CLI error (e.g. a tweak is in progress). | WF-28, WF-30, WF-37, WF-45 |
| `/do:consolidate [<plan>]` (`c`) | An `implemented` plan, or the default plan, and its tweak records. The docs. The code. | Updated docs, with the new domain concepts merged into the project overview of each affected software project (WF-21), and the docs move of WF-43. The CLI `archive`, at once. The list of changed docs files. | Edits only files in `docs/`. Touches no other plan. Asks no question. | WF-9, WF-12, WF-13, WF-14, WF-18, WF-19, WF-21, WF-25, WF-26, WF-37, WF-43 |

`/do:review` (`r`) and `/do:review-docs` (`d`) are in [review-command.md](review-command.md).

### 4.2 Rules skill

| Aspect | Spec |
|---|---|
| Kind | Claude Code plugin skill (Markdown file of rules). |
| Consumes | Nothing. Claude Code loads it for the tasks of WF-26. |
| Produces | The rules of WF-23 to WF-25 in Claude's context. |
| Contract | Its description names the trigger: writing or editing a file in `plans/` or `docs/`, and every `do` slash command. |
| Rules | WF-23 to WF-27 |

### 4.3 Hooks

| Aspect | `PreToolUse` hook | `UserPromptSubmit` hook |
|---|---|---|
| Kind | Claude Code plugin hook, for the file edit tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`). | Claude Code plugin hook, at each user message. |
| Consumes | The hook input from Claude Code (tool input file path, working directory). Plan statuses. The tweak marker. | Plan statuses. The tweak marker. |
| Produces | Allow (exit code 0), or block (exit code 2) with a message on stderr that tells Claude which rule applies and what to do. | Nothing while no plan is `implemented` and no marker exists. Else the context text of WF-10 on stdout. |
| Contract | Runs the CLI `hook pre-tool-use`. | Runs the CLI `hook user-prompt`. |
| Rules | WF-9, WF-11, WF-16, WF-34 | WF-10 |

For both hooks: the project directory is `CLAUDE_PROJECT_DIR`, else the working directory of the hook input. Any internal error allows the action and prints a warning, so a hook never blocks normal work by a fault.

### 4.4 Workflow subcommands of the `do` CLI

| Subcommand | Consumes | Produces | Rules |
|---|---|---|---|
| `init [--project <name> <root>]...` | The project directory; zero or more software projects, each as project docs name and project root | The missing items of WF-22 and WF-42, with the docs layout record (WF-44); a list of what it created | WF-7, WF-22, WF-42, WF-44 |
| `plan <name>` | The name that Claude derived from the description. The CLI checks it and adds the timestamp. | An empty plan file and its comment file with status `in-review`; the path of the plan on stdout | WF-7, WF-8, WF-15, WF-17 |
| `spike` | The project directory | Exit code 0, or 1 with the error of WF-7 or WF-8; creates no file | WF-7, WF-8, WF-31 |
| `status <plan> [<status>]` | Plan path; optional new status `implementing` (from `approved`), `implemented` (from `implementing`) or `in-review` (pivot, from `implementing` or `implemented`) | The effective status and `implementationStarted` as JSON; or sets the new status (WF-6, WF-28), and stores the content at `implementing` | WF-1 to WF-3, WF-6 to WF-8, WF-28 to WF-30 |
| `restore <plan>` | Plan path | Writes the stored content back to a changed locked plan | WF-7 |
| `archive <plan>` | Plan path | Moves the plan to `plans-archive/` and deletes its comment file; the new path | WF-7, WF-13 |
| `tweak start` | The project directory | JSON with `marker` (true if it created the marker) and `implementedPlans` (paths) | WF-7, WF-34, WF-47 |
| `tweak end <plan>`, `tweak end --abort` | Plan path and description on stdin, or `--abort` | The tweak record on the plan; the marker deleted | WF-7, WF-35, WF-47 |
| `hook pre-tool-use` | Hook input on stdin | Exit code 0 (allow) or 2 (block, message on stderr) | WF-9, WF-11, WF-16 |
| `hook user-prompt` | Hook input on stdin | Exit code 0; the context text of WF-10 on stdout, or nothing | WF-10 |

A failed subcommand prints a message on stderr and exits with code 1.

## 5. Data

The status fields are in the comment file of a plan ([comment-store.md](comment-store.md), section 4.1): `status`, `statusContentSha256`, `statusChangedAt`, `lockedMarkdown`, `implementationStarted` and `tweaks` (tweak records, section 4.7 there; older name `quickChanges`, STORE-16).

### 5.1 Tweak marker

Store: the file `.do/tweak.json` in the data directory (older name `.do/quick-change.json`, WF-47). It exists only during a tweak with an `implemented` plan (WF-34, WF-35).

| Field | Type | Meaning |
|---|---|---|
| `startedAt` | string (ISO 8601 UTC) | Time of `tweak start`. |

## 6. Known limitations

| # | Limitation |
|---|---|
| L1 | The `PreToolUse` hook sees only Claude Code's file edit tools. A file change through the Bash tool, or by the user outside Claude Code, is not blocked. WF-3 and WF-7 still detect plan changes through the content hash. |
| L2 | The user can still edit a locked plan in an editor. The CLI subcommands then report it, and `restore` puts it back (WF-7). |
| L3 | The timestamp has minute precision. Two plans with the same name in the same minute cannot both be created (WF-17). |
| L4 | Outside the `do` slash commands, Claude Code decides from the skill description whether to load the rules skill. The "do workflow" section in `CLAUDE.md` makes this more reliable, but not certain. |
| L5 | The `UserPromptSubmit` reminder (WF-10) is an instruction to Claude. Claude Code does not enforce that Claude acts on it; only the `PreToolUse` hook blocks. |
| L6 | Plans in `plans/` are found by the `.md` extension, also in subdirectories. |
| L7 | Statuses are in the comment files (WF-2), so they are local to one working copy and not shared through Git. One person's implemented plan does not close the gate for another person. |
| L8 | The default plan (WF-37) comes from the conversation. After `/clear` or in a new session, Claude asks for the path. |
| L9 | A spike lives only in the code and the chat until `/do:plan` ends it. A spike that is not ended in the same conversation has no record. |
| L10 | If Claude Code stops during a tweak, the marker stays and WF-9 stays open until `tweak end --abort`. The `UserPromptSubmit` reminder (WF-10) tells Claude about it. |
| L11 | What is a small change (WF-33), and whether a fix needs `/do:tweak` or `/do:pivot`, is the judgment of Claude and the user. |
| L12 | Only `/do:init` checks for the repository root (WF-40). If Claude Code starts in a subdirectory, the CLI and the hooks use that subdirectory as the project directory. |
