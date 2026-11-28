---
description: (/do:implement) Implement an approved plan; the plan is locked during the work and becomes implemented when it is done and tested
argument-hint: "[plan-file.md]"
---

# Implement a plan

The plan file is: `$ARGUMENTS`

Use the rules skill (`do:rules`) for all of this command.

1. **Find the plan.** If the plan file is empty, use the plan that was used most recently in this conversation, and tell the user in one sentence which plan you use. If the conversation has no plan, ask the user for the path and stop.
2. **Lock the plan.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>" implementing`. If it fails, tell the user the error and stop. (Only an `approved` plan can be implemented; suggest `/do:review <plan path>` if it is not approved. While another plan has implementation work in progress, or a plan is `implemented` but not consolidated, no implementation can start.) From now on, the plan is locked: it never changes.
3. **Implement.** Read the plan and the docs it refers to, and implement the plan. If the status output has `implementationStarted` true, the implementation was started before a pivot: first read the current code changes and the plan changes, then continue from the current code and adapt it to the updated plan. If the plan has a delivery step that updates the docs layout record in the "do workflow" section of `CLAUDE.md`, do it. Keep a list of the files that you change.
4. **Pivot, if the plan must change.** If you find that the plan cannot be implemented as written:
   1. Stop the work. Tell the user the issue in short. If the fix is not clear, ask the user, and wait for the answer.
   2. Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>" in-review`. Keep all code changes; do not ask whether to keep or revert them.
   3. Update the plan by the plan file rules of the rules skill.
   4. Start a review round of the plan by the steps of `/do:review` (the file `${CLAUDE_PLUGIN_ROOT}/commands/review.md`). If the user clicks **Implement now**, that review continues the implementation.
5. **If the user asks to stop.** Stop the work. The plan stays `implementing`. Tell the user which files you changed.
6. **Test.** Run the tests of the project. If they do not pass, fix the implementation. If you cannot make them pass, report this to the user and stop; the plan stays `implementing`.
7. **Mark it.** When the work is done and all tests pass, run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>" implemented`, with no question to the user. Then give the user a short summary and suggest `/do:consolidate <plan path>`. From now on, only files in `docs/` can change until the consolidation is done, except with `/do:quick`.
