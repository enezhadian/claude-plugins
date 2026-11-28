---
description: (/do:plan) Create a new plan in plans/ from a description of the change, or from the spike in this conversation
argument-hint: <description of the change>
---

# New plan

The description of the change is:

$ARGUMENTS

Use the rules skill (`do:rules`) for all of this command.

1. **Check the description.** If it is empty and this conversation has no spike (`/do:spike`), ask the user what the change is, and stop until they answer. After a spike, the description is optional: the spike and the chat about it are the description.
2. **Clarify.** Read the docs layout record in the "do workflow" section of `CLAUDE.md`, `docs/OVERVIEW.md`, in the multi-project layout the project overview of each affected software project, and the docs files that the change affects. If the description leaves a requirement or term unclear, ask the user first. If the change adds, removes or moves a software project, propose the new docs layout record to the user (by the "Confirm the layout" rule of the rules skill), and stop until they confirm it.
3. **Create the file.** Derive the name from the description (or the spike): a short form, lowercase ASCII letters and digits, words joined by `-`, at most 50 characters. Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" plan <name>`. Its stdout is the path of the new, empty plan file. If it fails (e.g. a locked plan was changed, or the name exists), tell the user the error and stop.
4. **Write the plan.** Write the plan content into that file from the description, relative to the docs, by the plan file rules of the rules skill. The goal section starts with the subsection "Solution summary", before the constraints. The first subsection of the delivery steps is "Affected docs". If the change adds, removes or moves a software project, apply the "Software project changes" rule of the rules skill. After a spike, add a section "Spike" that lists the spike files and what the implementation keeps, changes or removes; the spike code stays as the start of the implementation.
5. **Next step.** Tell the user in one or two sentences what the plan covers, and suggest `/do:review <plan path>`.
