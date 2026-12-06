---
description: (/do:pivot) Pivot an implementing or implemented plan; the code stays, the plan is updated and reviewed, then the implementation continues from the current code
argument-hint: "[plan-file.md] [<what must change>]"
---

# Pivot a plan

The arguments are: `$ARGUMENTS`

The first argument is the plan file, if it is a path to a Markdown file. The rest is the description of what must change.

Use the rules skill (`do:rules`) for all of this command.

1. **Find the plan.** If no plan file is given, use the plan that was used most recently in this conversation, and tell the user in one sentence which plan you use. If the conversation has no plan, ask the user for the path and stop.
2. **Check the status.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>"`. If it fails, tell the user the error and stop. If the status is not `implementing` or `implemented`, tell the user the status, that only an implementing or implemented plan can pivot, and stop.
3. **Agree on the change.** Read the plan, the docs it refers to, the current code changes, and the tweak records of the plan (the comment file `.do/<plan path>.json`, field `tweaks`, or `quickChanges` in an older comment file; do not edit that file). If the description is empty and the chat does not make clear what must change, or the fix is not clear, ask the user, and wait for the answer.
4. **Unlock the plan.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>" in-review`. If it fails, tell the user the error and stop (e.g. a tweak is in progress: it must end first). Keep all code changes; do not ask whether to keep or revert them.
5. **Update the plan.** Update the plan by the plan file rules of the rules skill, so that it describes the full change relative to the docs: the parts of the current implementation that stay, what changes, and the content of the tweak records of the plan.
6. **Review.** Start a review round of the plan by the steps of `/do:review` (the file `${CLAUDE_PLUGIN_ROOT}/commands/review.md`). If the user clicks **Implement now**, that review continues the implementation from the current code.
