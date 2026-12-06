---
description: (/do:consolidate) Consolidate an implemented plan into docs/, then archive the plan
argument-hint: "[plan-file.md]"
---

# Consolidate a plan

The plan file is: `$ARGUMENTS`

Use the rules skill (`do:rules`) for all of this command.

1. **Find the plan.** If the plan file is empty, use the plan that was used most recently in this conversation, and tell the user in one sentence which plan you use. If the conversation has no plan, ask the user for the path and stop.
2. **Check the status.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" status "<plan path>"`. If it fails, tell the user the error and stop. If the status is not `implemented`, tell the user that only an implemented plan can be consolidated, and stop.
3. **Read the tweaks.** Read the comment file of the plan (`.do/<plan path>.json`, field `tweaks`; an older comment file can have them in the field `quickChanges`). Each record describes a tweak (`/do:tweak`) that was made after the implementation. Do not edit that file.
4. **Update the docs.** Read the plan, the tweak records, the docs and the code. Update the files in `docs/` so that they describe the current state of the software, with this plan and its tweaks included, by the docs file rules of the rules skill. Where the plan and the code differ, the docs follow the code. Merge the new domain concepts of the plan into the project overview of each affected software project (in the single-project layout, `docs/OVERVIEW.md`). If the plan moves the docs to the other layout, move the docs files, write or remove the root overview, split or merge the domain concepts, and fix all links between docs files, by the "Software project changes" rule of the rules skill. Change only files in `docs/`. Do not touch any other plan.
5. **Archive.** At once, with no question to the user, run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" archive "<plan path>"`. If it fails, tell the user the error and stop. Its stdout is the path of the archived plan.
6. **Summarize.** Tell the user in short which docs files changed and where the archived plan is. Tell them that they can review the docs with `/do:review-docs`.
