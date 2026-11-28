---
description: (/do:review-docs) Review the docs (docs/, or one docs file or subdirectory) in the browser, then revise them from the comments
argument-hint: "[docs file or directory]"
---

# Docs review

The argument is: `$ARGUMENTS`

The review target is the argument, or `docs/` if the argument is empty. It must be `docs/`, a Markdown file in `docs/`, or a subdirectory of `docs/`. If it is not, tell the user and stop.

Do a review round of the review target by the steps of `/do:review` (the file `${CLAUDE_PLUGIN_ROOT}/commands/review.md`; read it and follow it, with this review target). Docs files have no status, so the review gives no approval. At the end, suggest `/do:review-docs` again for the next review round.
