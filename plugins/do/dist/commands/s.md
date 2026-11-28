---
description: (/do:spike) Build a quick, rough version of a change (a spike) to check and iterate on in the chat, before the plan is written
argument-hint: <description of the change>
---

# Spike

The description of the change is:

$ARGUMENTS

Use the rules skill (`do:rules`) for all of this command.

1. **Check the description.** If it is empty, ask the user what the change is, and stop until they answer.
2. **Check the gate.** Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" spike`. If it fails (e.g. a plan is implemented but not consolidated), tell the user the error and stop.
3. **Build the spike.** Read `docs/OVERVIEW.md`, in the multi-project layout the project overview of each affected software project, and the docs files that the change affects. Build a quick, rough version of the change in the project code, so that the user can see it (e.g. a user interface). Do not write tests. Keep a list of the files that you change.
4. **Show it.** Tell the user in one or two sentences how to see the spike (e.g. which command to run, which page to open). Tell them to give feedback in the chat, and to run `/do:plan` when the spike is good, to write the plan from it.
5. **Iterate.** Change the spike from the user's feedback in the chat until the user runs `/do:plan`. Do not create a plan file before that.
