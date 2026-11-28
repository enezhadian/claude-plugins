---
description: (/do:review) Review a Markdown file or a directory of Markdown files in the browser, then revise the files from the comments
argument-hint: "[file.md | directory]"
---

# Review round

The review target is: `$ARGUMENTS`

The review target is one Markdown file (e.g. a plan) or a directory (e.g. `docs/`). For a directory, the review covers all Markdown files in it. In the review page, the user can also open linked Markdown files and comment on those in `docs/` and `plans/`.

Use the rules skill (`do:rules`) for all of this command.

Do these steps in order.

1. **Check the argument.** If the review target is empty, use the plan that was used most recently in this conversation, and tell the user in one sentence which plan you use; if the conversation has no plan, ask the user for the path and stop. If the review target does not exist, tell the user and stop. Do not continue.

2. **Start the review.** Run this command with the Bash tool and `run_in_background: true`:

   `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" review "<review target>"`

   The command opens the review page in the browser. Tell the user, in one short sentence, to add comments there and click **Submit** (or **Close** to end with nothing sent). Then end your turn. Do not poll the task output. Claude Code notifies you when the command exits.

3. **Read the result.** When the command exits with code 0, its stdout is one JSON object (the review result). Lines that start with `do:` are messages on stderr. Ignore them. The review result has these fields:
   - `outcome`: how the review ended. `submitted`: the user clicked Submit. `closed`: the user clicked Close. `disconnected`: the user closed the review page with no button.
   - `targetPath`: absolute path of the review target.
   - `decision`: `comments` (there are pending threads), `implement` (no comments, and the user clicked **Implement now**: the plan is approved) or `discuss` (no comments, and the user wants to continue in Claude Code). Null unless `outcome` is `submitted`.
   - `status`: the status of the review target plan after the review: `in-review`, `approved`, `implementing` or `implemented`. Null if the review target is not one plan file (only plans have a status).
   - `approvedFiles`: absolute paths of the plans that became `approved` in this review (with the **Approve** button or with **Implement now**), in the order of approval.
   - `pendingThreads`: the comment threads you must act on. Each has:
     - `filePath`: absolute path of the Markdown file that the thread is on.
     - `threadId`.
     - `anchorType`: `text` (a comment on selected text), `diagram` (a comment on one Mermaid diagram element) or `plan` (the user's comment on the whole review, not only on the file in `filePath`).
     - `exact`: the text the user selected, as rendered (a LaTeX formula appears as its LaTeX source). For a comment on a diagram element: the element label. Empty for `plan`.
     - `diagramElement`: null for a text comment. For a comment on one element of a Mermaid diagram: `diagramType` (Mermaid's diagram type ID), `elementKind` (`node`, `edge`, `participant`, `message`, `note` or `labelled`), `elementId` (Mermaid source ID of a node or participant), `from` and `to` (Mermaid source IDs at the two ends of an edge or message) and `label`. Find the element in the Mermaid code block at `startLine`–`endLine`.
     - `startLine` and `endLine`: source lines of the file at the time of the review.
     - `detached`: true if the text or diagram element is no longer in the file.
     - `deleted`: true if the user commented on text that was deleted from the file since the previous review. `exact` is the deleted text, and `startLine`–`endLine` is where it was deleted.
     - `messages`: the conversation, oldest first; `author` is `user` or `claude`.

   If the command exits with a code other than 0, tell the user the error from stderr and stop. (For example, a locked plan, `implementing` or `implemented`, gets no review.)

4. **Closed or disconnected.** If `outcome` is `closed`, tell the user that the review was closed and nothing was sent. If `outcome` is `disconnected`, tell the user that the review page was closed without Submit or Close, and nothing was sent. In both cases say that the saved comments stay for the next review. If `approvedFiles` is not empty, name those files as approved. Change nothing and stop.

5. **No comments.** If `decision` is `implement`, tell the user in one sentence that the plan is approved, then at once, with no question, implement it by the steps of `/do:implement` (the file `${CLAUDE_PLUGIN_ROOT}/commands/implement.md`) for this plan. If the implementation cannot start (e.g. the consolidation gate is closed), tell the user the error; the plan stays `approved`. If `decision` is `discuss`, name the files in `approvedFiles` as approved (if any), and ask the user what they want to discuss; change nothing in the files, and stop.

6. **Revise the files.** For each pending thread, read the whole conversation. The last user message is the request. Edit the file in `filePath` as the comment requests. If you make no change for a thread, you must have a clear reason. Follow the project instructions for that kind of file (e.g. plan files or docs).

   Then, for each pending thread with `anchorType` `text` or `diagram`, find all blocks of the updated file that belong to the comment by meaning: the blocks you changed or added for it, and the blocks that answer it without a change. A block is a paragraph, heading, list item, table, code block, Mermaid diagram or math block. Note their source line ranges in the file as it is now, after all your edits. A thread with `anchorType` `plan` (the comment on the whole review) gets no blocks.

7. **Reply to every pending thread.** Add exactly one reply per pending thread, after all edits to that file are done. The reply states what you changed, or why you made no change. Keep it short. Give the line ranges of step 6 with `--blocks` (e.g. `--blocks 12-14,30`; leave the option out if there are none). Use this command, and give the reply body as Markdown on stdin:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" reply "<filePath>" "<threadId>" --blocks "<line ranges>" <<'DO_REPLY_END'
   <reply body>
   DO_REPLY_END
   ```

   Never edit the `.comments.json` file directly.

8. **Summarize.** Give the user a short summary of the changes. If `approvedFiles` is not empty, name those files as approved. Tell them to run `/do:review <review target>` again for the next review round. If this review round was a pivot of `/do:implement`, the implementation continues when the user clicks **Implement now** in a later round.
