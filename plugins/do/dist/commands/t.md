---
description: (/do:tweak) Make a small change with no plan file, also a small fix of an implemented plan before its consolidation; agree on it in the chat, implement it and update the docs
argument-hint: <description of the small change>
---

# Tweak

The description of the change is:

$ARGUMENTS

Use the rules skill (`do:rules`) for all of this command.

1. **Check the description.** If it is empty, ask the user what the change is, and stop until they answer.
2. **Agree on the change.** Read `docs/OVERVIEW.md`, in the multi-project layout the project overview of each affected software project, and the docs files and the code that the change affects. If the change is not clear, ask the user in the chat first. If the change needs new components, new data or new business rules, or adds, removes or moves a software project, tell the user that it is too large for a tweak, and stop. Suggest `/do:pivot <plan path>` if the change belongs to a plan that is `implemented` and that plan must be revisited, else `/do:plan <description>`. Never create a plan file.
3. **Start.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" tweak start`. If it fails, tell the user the error and stop. Its stdout is JSON: `marker` is true if a plan is implemented but not consolidated, and `implementedPlans` lists those plans. Then the consolidation gate is open for this tweak. If there is more than one implemented plan, pick the plan that the change belongs to, and tell the user which one.
4. **Implement.** Implement the change and run the tests of the project. If the tests do not pass, fix the change. If you cannot make them pass, tell the user, and if `marker` is true run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" tweak end --abort`. Stop.
5. **Record it.**
   - With `marker` false (no implemented plan): update the files in `docs/` so that they describe the new current state, by the docs file rules of the rules skill.
   - With `marker` true: do not change the docs. Run this command, with a short description of the change (what changed, and which docs it affects) as Markdown on stdin. The consolidation of that plan updates the docs.

     ```
     node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" tweak end "<plan path>" <<'DO_TWEAK_END'
     <description>
     DO_TWEAK_END
     ```
6. **Summarize.** Tell the user in one or two sentences what changed.
