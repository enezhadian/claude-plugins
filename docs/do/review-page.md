# Review page

## 1. Purpose

The review page is the browser user interface of a review. It renders the Markdown files of the review, lets the user move between them through links and a navigation pane, shows what changed since the previous review, and lets the user comment on selected text, on deleted text, on one diagram element or on the whole review. It shows which blocks Claude linked to each comment, shows when a file changes on disk, lets the user approve the open plan or undo its approval, and lets the user end the review with Submit, Implement now, Continue in Claude Code, or Close. Domain concepts are in [OVERVIEW.md](OVERVIEW.md#3-domain-concepts).

## 2. Component

| Aspect | Spec |
|---|---|
| Kind | HTML page with a JavaScript bundle and CSS, served by the review server ([cli.md](cli.md)). |
| Consumes | Session response, file responses and review state events from the review server ([cli.md](cli.md)). User actions. |
| Produces | The rendered open file, with Mermaid diagrams, LaTeX math and heading IDs. A navigation pane. Change markers, green additions, deletion markers, earlier and current versions of tables, diagrams and formulas. Highlights on anchored open text threads. Outlines on diagram elements with open threads. A side column of thread cards in file order, with a status chip ("Waiting for Claude", "Claude replied", "Resolved"), and lines from the active card to its linked blocks. A panel of detached threads. **Delete** on cards of threads that are not sent. The approve button of the open plan. **Close**, and **Submit** with the pending thread count. A submit dialog with an optional comment on the whole review, and **Continue in Claude Code** and (for one plan file) **Implement now** when there are no comments. The changed-file banner with **Reload**, the connection-lost banner, and the view-only banner. After the end: a confirmation with a "Close tab" button. Thread changes, sent to the server at once. |
| User actions | Open a file from the navigation pane or a link; go back and forward. Select text or deleted text, or click a diagram element, then add a comment. Click a highlight or an element to show its thread card; click a card to show its location and linked blocks; click a link badge to show the cards of a block. Expand and collapse deletions and earlier versions. Move to the previous or next change. Reply, resolve, reopen, delete. Reload after a change on disk. Approve a plan, or undo its approval. Submit, Implement now, Continue in Claude Code, or Close. |
| Contract | Light and dark color schemes follow the operating system. API errors show in a banner. The top bar and all banners stay at the top of the window at every scroll position. The page opens the event stream after the first load and uses the browser's own reconnect. The URL fragment holds the open file. |
| Rules | PAGE-1 to PAGE-41 |

## 3. Business rules

### 3.1 Rendering

| # | Rule |
|---|---|
| PAGE-1 | The page renders CommonMark with markdown-it. Raw HTML in the file is not rendered; it shows as text. Every block element carries its source line range (1-based) from the markdown-it block line map. |
| PAGE-2 | The page renders LaTeX math in the GitHub Markdown math syntax: inline `$…$`, display `$$…$$`, and fenced code blocks with the language `math`. |
| PAGE-3 | Fenced code blocks with the language `mermaid` render as Mermaid diagrams, with Mermaid's `strict` security level and a theme that follows the color scheme. |
| PAGE-4 | If a Mermaid diagram or a LaTeX formula fails to render, the page shows its source text and the parser error message in its place. The rest of the page renders normally. |

### 3.2 Text anchors

| # | Rule |
|---|---|
| PAGE-5 | A new text thread anchors to one contiguous selection in the rendered file, with whitespace at the two ends removed. A selection with only whitespace, outside the file, that starts or ends inside a Mermaid diagram, or that mixes deleted and current text, is rejected. In a view-only file, no selection can get a comment. |
| PAGE-6 | A text anchor holds the exact selected text, up to 32 characters of rendered text before it (prefix), up to 32 characters after it (suffix), and the source line range of the blocks that contain the selection. |
| PAGE-7 | Anchors use rendered text, not Markdown source text. A rendered LaTeX formula counts as its LaTeX source text, and a selection that cuts a formula takes the whole formula. Deleted text and the change controls are never part of the rendered text of the current content. |
| PAGE-8 | On page load, the page re-anchors each text thread: (a) find all matches of the exact text, with whitespace differences ignored; (b) if more than one, pick the match with the longest prefix + suffix agreement; (c) on a tie, pick the match nearest the stored source line range; (d) if no match, carry the anchor over (PAGE-21); (e) if that fails too, mark the thread detached. The page then saves the anchor if it changed. A deleted-text anchor re-anchors by PAGE-24. |
| PAGE-9 | Detached threads are never deleted. The page lists them in a separate panel. |

### 3.3 Diagram anchors

| # | Rule |
|---|---|
| PAGE-10 | In a rendered Mermaid diagram, the user selects one diagram element with a click. A click on an edge label or on the text of a node selects that edge or node. Thin lines (edges, messages, life lines) have a wider invisible click area. A new diagram thread anchors to exactly one diagram element (section 4). |
| PAGE-11 | A diagram anchor holds the Mermaid diagram type, the element kind, the element key, the element label, and the source line range of the Mermaid code block. |
| PAGE-12 | On page load, the page re-anchors each diagram thread: (a) find all elements in all rendered diagrams with the same diagram type, element kind and element key (for kinds with no key: the same label); (b) if more than one, prefer the elements with the same label; (c) then pick the element in the diagram nearest the stored source line range; (d) if no match, mark the thread detached. The page then saves the anchor if it changed. Diagram anchors are not carried over. |

### 3.4 End of the review

| # | Rule |
|---|---|
| PAGE-13 | The submit button label is "Submit", followed by the pending thread count of all review files in parentheses when the count is not zero. It opens a dialog, titled "Submit", with an optional comment on the whole review and the number of threads that will go to Claude. If there are pending threads or a comment, the dialog has **Submit** (decision `comments`). If not, it has **Continue in Claude Code** (decision `discuss`), and **Implement now** (decision `implement`) if the review target is one plan file (session field `targetIsPlan`) ([workflow.md](workflow.md), WF-4). The dialog has no approve button. A thread with a plan anchor is always attached. |
| PAGE-14 | A **Close** button is next to Submit. It asks the user to confirm, then asks the server to end the review with nothing sent ([cli.md](cli.md), CLI-3). The page then tries to close its browser tab. If the browser does not allow it, the page shows "Review closed", says that nothing was sent to Claude, and tells the user to close the tab by hand. |
| PAGE-40 | The top bar has one approve button for the open file, if it is a review file and a plan. Docs files and other files have no status, so they have no approve button ([workflow.md](workflow.md), WF-1). The button shows the approval state and toggles it. A click sends the approve request with the content version that the page shows, and `approved` true or false ([cli.md](cli.md), CLI-22), with no confirmation dialog. If the server answers 409 because the file changed on disk, the page shows the changed-file banner (PAGE-15). The button does not end the review: the user can still comment, submit or close. |
| PAGE-41 | Not approved: the label is "Approve", with the background color of the top bar; the button is disabled while the open plan has pending threads or the page has unsent text. Approved: the label is "Approved", in green; while the mouse is over the button, the label is "Undo", and a click sets the plan back to `in-review`. The navigation pane shows `approved` for each approved plan (PAGE-38). |

### 3.5 Changes on disk

| # | Rule |
|---|---|
| PAGE-15 | If the content version or the external comment change count of the open file in a review state event differs from the page, or the version of the file list of the review target changes, the page shows the changed-file banner: it names what changed, and has a **Reload** button. The banner is red, and stays visible at every scroll position. The page never reloads by itself. |
| PAGE-16 | **Reload** reloads the page with the same open file. If there is unsent text in a comment, reply or submit box, the page first asks the user to confirm that it will be lost. After the reload, the page re-anchors all saved threads to the new content. |
| PAGE-17 | If the event stream is lost for more than 5 seconds, the page shows that the connection to the review server is lost, and blocks all changes. If the browser reconnects, the page removes the message. The message tells the user to run `/do:review` again if the connection does not come back, and that the saved comments stay. |

### 3.6 Delete

| # | Rule |
|---|---|
| PAGE-18 | The card of a thread that is not sent ([comment-store.md](comment-store.md), STORE-6) has a **Delete** button. After the user confirms, the page asks the server to delete the thread and removes its card. |
| PAGE-19 | Saved threads are never lost by a reload, a Close or a disconnect. Only Delete removes a thread. |

### 3.7 Anchor carry-over

| # | Rule |
|---|---|
| PAGE-20 | The anchor base content of a file comes with the file response ([cli.md](cli.md), CLI-19). The saved anchors refer to it. |
| PAGE-21 | Carry-over (PAGE-8, step d), only if the anchor base content differs from the current content: (a) find the anchor in the anchor base content with PAGE-8 steps (a)–(c); (b) map its start and end through the block diff and the word diff from the anchor base content to the current content (PAGE-25, PAGE-26); a position in deleted text or in a removed block maps to the nearest kept position after it (start) or before it (end); (c) the new range runs from the mapped start to the mapped end, and includes text inserted between them; (d) if (a) finds nothing, or the new range has only whitespace, carry-over fails. Else the page saves the new anchor and sets `previousExact` to the earlier exact text. |
| PAGE-22 | The card of a thread with `previousExact` shows that text, struck through, above the current anchored text. The next carry-over replaces it. |

### 3.8 Comments on deleted text

| # | Rule |
|---|---|
| PAGE-23 | In an expanded deletion marker or earlier version (PAGE-29, PAGE-30), the user can select deleted text and comment on it. The selection must be all in one deletion marker or earlier version. |
| PAGE-24 | A deleted-text anchor has `deleted` true. Its exact text, prefix and suffix come from the deleted text. Its line range is that of the current leaf block at the deletion (for a removed block: the next leaf block, or the previous one at the end of the file). On page load, the page searches the anchor in all deleted text of the current diff with PAGE-8 steps (a)–(c), and picks the match nearest the stored line range; it expands that deletion when the thread is active. If the text is not found (e.g. after the next review), the thread stays attached, with no location. The card always shows the chip "On deleted text" and the quote struck through. |

### 3.9 Change display

| # | Rule |
|---|---|
| PAGE-25 | Block diff. The page compares the review snapshot of the open file with its current content. It renders both with the same renderer and splits each into leaf blocks in document order. The key of a leaf block is its kind plus its rendered text with each run of whitespace as one space (a Mermaid diagram: its source). A Myers diff of the two key sequences gives unchanged, added and removed blocks. In a run of removed and added blocks, the blocks pair in order, while the kind is the same, as changed blocks. A file with no review snapshot, and a view-only file, show no changes. |
| PAGE-26 | Word diff. For each changed text block, the page diffs the words, the runs of whitespace and the formulas of the two blocks. A formula is one unit: a changed inline formula is replaced as a whole. Changes of only whitespace are not shown. |
| PAGE-27 | Change markers. Each added or changed leaf block, and each removed block, has a change marker at the right side of the document column: green for added, blue for changed, red for removed. A click on the change marker of a block with deletions or an earlier version expands or collapses all of them. |
| PAGE-28 | Added text is always green: an added block has a green background; inserted words in a changed text block have a green highlight. |
| PAGE-29 | Deleted words show as a small red inline mark at their position, and a removed block as a red horizontal line at its position. A click on the mark or the line expands it and shows the deleted text, red and struck through. A second click collapses it. |
| PAGE-30 | A changed table, Mermaid diagram or display math block gets no word diff and no marks inside it. Expanded, the page shows the earlier version above the current one, as two renderings: the earlier one with a red tint and the label "Before", the current one with the label "After". |
| PAGE-31 | The top bar shows the count of changes in the open file, with **Previous change** and **Next change** buttons that scroll to the change. A change is one run of consecutive blocks that are not unchanged. The change display has no switch; it is always on. |

### 3.10 Block links

| # | Rule |
|---|---|
| PAGE-32 | The linked blocks of an open thread are found from the block links of its last Claude reply ([comment-store.md](comment-store.md), section 4.6): for each block link, the run of current source lines that equals its source text, nearest to its stored line range, then the leaf blocks that overlap that run. A block link whose text is not found is out of date: the card shows "n linked block(s) changed since Claude's reply". |
| PAGE-33 | When a thread is active, the page draws a line from its card to each of its linked blocks, and outlines those blocks. A linked block of an open thread has a link badge at the right side, with the count of open threads linked to it. A click on the badge draws lines from that block to the cards of those threads. The lines follow scrolling and the window size. |
| PAGE-34 | A resolved thread has no link lines and no link badges. A Claude message with block links has a **Blocks** button that shows the linked source text as it was at that reply, rendered. |

### 3.11 Links and navigation

| # | Rule |
|---|---|
| PAGE-35 | A relative link to a `.md` file inside the project directory opens that file in the review page, in the same tab. A fragment (`#…`) scrolls to the heading with that ID; a link with only a fragment scrolls in the open file. Links with the scheme `http`, `https` or `mailto` open in a new tab. All other links show as plain text with the tooltip "Not available in the review page". |
| PAGE-36 | Headings get IDs by the slug rules of GitHub, so a link with a fragment goes to the same heading on GitHub and in the review page. |
| PAGE-37 | The URL fragment of the page holds the path of the open file. The browser Back and Forward buttons move between opened files. A reload opens the same file again. If there is unsent text, a click on a link to another file asks the user to confirm first. |
| PAGE-38 | The navigation pane shows when the review target is a directory or a linked file was opened. It lists the files of the review target as a tree in navigation order, then "Linked files" with the linked files opened in this review. Each entry of a review file shows `changed` if its content differs from its review snapshot, `new` if it has no review snapshot, `approved` if its status is `approved`, and its count of open threads. The open file is marked. |
| PAGE-39 | A view-only file shows a banner that says it is not part of the review, and how to review it. It has no threads and no change display. |

## 4. Selectable diagram elements

| Mermaid diagram type | Element kind | Element key | Label |
|---|---|---|---|
| Flowchart | `node` (box, or subgraph) | Node ID | Node text |
| Flowchart | `edge` (arrow) | Start node ID, end node ID | Edge label (may be empty) |
| Sequence diagram | `participant` (participant or actor, with its life line) | Participant name | Display name |
| Sequence diagram | `message` | Sender name, receiver name | Message text |
| Sequence diagram | `note` | — | Note text |
| Class diagram | `node` (class) | Class name | Class name |
| Class diagram | `edge` (relation) | The two class names | Relation label (may be empty) |
| State diagram | `node` (state) | State ID | State text |
| State diagram | `edge` (transition) | Start state ID, end state ID | Transition label (may be empty) |
| Entity relationship diagram | `node` (entity) | Entity name | Entity name |
| Entity relationship diagram | `edge` (relationship) | The two entity names | Relationship label |
| Any other Mermaid diagram type | `labelled` (any element with a text label) | — | Label text (must not be empty) |

The page finds the elements from Mermaid's SVG output (`data-et`, `data-id`, `data-from`, `data-to` attributes and node DOM IDs) together with the data that Mermaid parses from the source. If it cannot find the elements of a diagram, the diagram still renders, but its elements are not selectable.

## 5. Known limitations

| # | Limitation |
|---|---|
| L1 | In Mermaid diagram types that are not in section 4 by name, an element without a text label (e.g. an arrow with no label) cannot get a comment. |
| L2 | Carry-over is by position (PAGE-21). If Claude moves the commented text to another place, the thread goes to the text that is now at the earlier position, or becomes detached. Diagram anchors are not carried over; if the element key changes, the thread becomes detached. |
| L3 | Diagram element detection depends on the SVG output of Mermaid 12. A Mermaid upgrade can need changes. The Vitest diagram tests detect this. |
| L4 | If two diagram elements have the same type, kind, key and label (e.g. two arrows between the same nodes), a thread can move to the other element. |
| L5 | Highlights need the CSS Custom Highlight API. In a browser without it, anchored text is not highlighted. |
| L6 | Blocks pair only in order and by kind (PAGE-25). A moved block shows as removed and added. A heavily rewritten paragraph next to other changes can show as removed and added, not as changed. |
| L7 | Block links are only as good as Claude's judgement. If the file changes after Claude's reply, a block link whose source text changed is out of date (PAGE-32). |
| L8 | Link lines show only for the active thread or block, so that the page stays readable (PAGE-33). |
| L9 | A selection that mixes deleted and current text cannot get a comment (PAGE-5). |
| L10 | The approve button and Undo act at once, with no confirmation. A wrong click is corrected with one more click. |
