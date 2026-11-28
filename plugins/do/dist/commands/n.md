---
description: (/do:init) Set up the `do` workflow in this project (docs layout, plans/, docs overviews, "do workflow" section in CLAUDE.md)
---

# Set up the `do` workflow

1. **Check the repository root.** If the working directory has no `.git`, but a parent directory has `.git`, the working directory is not the repository root. Then tell the user the repository root, and that the workflow covers the whole repository and Claude Code starts there. Ask whether to set up the workflow in the current directory anyway. On no, stop.
2. **Pick the docs layout.** Read the repository tree, and the "do workflow" section of `CLAUDE.md` if it exists. Find the software projects of the repository, by the "Docs layout" rule of the rules skill. Propose the docs layout to the user: the single-project layout, or the multi-project layout with each software project, its project root and its project docs name. Let the user confirm or change it, and stop until they answer.
3. Run `node "${CLAUDE_PLUGIN_ROOT}/dist/do.js" init` with the Bash tool, in the project directory. For the multi-project layout, add `--project <project docs name> <project root>` once for each confirmed software project.
4. Tell the user, in a short list, what the command created (its stdout). If it says "Nothing to create.", tell the user that the project is already set up. The command never changes what exists.
5. If the "do workflow" section existed before and has no docs layout record (the line that starts with "Docs layout:"), add the record of the confirmed layout at the end of that section, by the "Docs layout record" rule of the rules skill.
6. If docs overviews were created, tell the user that they have only the section headings, and that the first plan or consolidation fills them in.
