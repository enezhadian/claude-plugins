# Review slash commands (`/do:review`, `/do:review-docs`)

## 1. Purpose

The slash command `/do:review` (`r`) runs one review round from Claude Code: it opens the review page for a Markdown file or a directory, waits for the user to submit, then makes Claude act on the review decision: revise the files and reply to each pending thread with block links, or start the implementation of the approved plan. `/do:review-docs` (`d`) runs the same review round for the docs. Domain concepts are in [OVERVIEW.md](OVERVIEW.md#3-domain-concepts).

## 2. Components

### 2.1 `/do:review`

| Aspect | Spec |
|---|---|
| Kind | Claude Code plugin slash command (Markdown file of instructions to Claude). |
| Consumes | Optional argument: the review target, a Markdown file (e.g. a plan) or a directory (e.g. `docs/`). Without it, the default plan ([workflow.md](workflow.md), WF-37). The review result of the `review` subcommand ([cli.md](cli.md#5-data)). |
| Produces | Claude actions: start the `review` subcommand as a background Bash task; wait for it to exit; act on the review outcome and decision; revise the file of each pending thread; call the `reply` subcommand once per pending thread, with block links; give the user a short summary. |
| Contract | If the review target does not exist, or the argument is missing and the conversation has no plan, Claude stops and tells the user. If the `review` subcommand exits with a code other than 0 (e.g. for a locked plan), Claude tells the user the error and stops. |
| Rules | CMD-1 to CMD-8 |

### 2.2 `/do:review-docs`

| Aspect | Spec |
|---|---|
| Kind | Claude Code plugin slash command. |
| Consumes | Optional argument: a docs file or a subdirectory of `docs/`. Without it, `docs/`. |
| Produces | One review round of the docs, by the steps of `/do:review`. |
| Contract | Refuses a path outside `docs/`. Not a step of the workflow: the user can run it at any time. |
| Rules | CMD-9 |

## 3. Business rules

| # | Rule |
|---|---|
| CMD-1 | Claude starts the `review` subcommand as a background Bash task, tells the user in one sentence to comment and click **Submit** (or **Close** to end with nothing sent), and ends its turn. It does not poll the task output. |
| CMD-2 | On review decision `implement`, Claude tells the user that the plan is approved, then at once, with no question, implements it by the steps of `/do:implement` ([workflow.md](workflow.md), WF-6). If the implementation cannot start (e.g. the consolidation gate is closed), Claude tells the user the error, and the plan stays `approved`. On decision `discuss`, Claude asks the user what to discuss, and changes no file. |
| CMD-3 | On decision `comments`, Claude acts on every pending thread: it reads the whole conversation, edits the file in the thread's `filePath` as the last user message requests, or explains why it made no change. A thread with a plan anchor is a comment on the whole review. A thread with a diagram anchor names one element of the Mermaid code block at its line range. A thread with `deleted` true is a comment on text that was deleted from the file near its line range. |
| CMD-4 | Claude never edits a comment file directly. It uses the `reply` subcommand only, with the reply body on stdin. |
| CMD-5 | On review outcome `closed`, Claude tells the user that the review was closed and nothing was sent. On outcome `disconnected`, Claude tells the user that the review page was closed without Submit or Close, and nothing was sent. In both cases Claude says that the saved comments stay, and changes nothing. CMD-2 and CMD-3 apply only to outcome `submitted`. |
| CMD-6 | After all edits of a file, for each pending thread with a text or diagram anchor, Claude finds all blocks of the updated file that belong to the comment by meaning: the blocks it changed or added for it, and the blocks that answer it without a change. Claude adds exactly one reply per pending thread, with the source line ranges of those blocks as block links (`--blocks`). A thread with a plan anchor gets no block links. |
| CMD-7 | Claude uses the rules skill for the whole command ([workflow.md](workflow.md), WF-26). |
| CMD-8 | In every outcome and decision, if `approvedFiles` of the review result is not empty, Claude names those plans as approved in its message to the user ([cli.md](cli.md), CLI-23). |
| CMD-9 | `/do:review-docs [<path>]` runs a review round of `docs/`, or of the docs file or the subdirectory of `docs/` in the argument, by CMD-1 to CMD-8. It refuses a path outside `docs/`. Docs files have no status, so the review gives no approval ([workflow.md](workflow.md), WF-1). |
