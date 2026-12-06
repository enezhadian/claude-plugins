---
name: rules
description: Writing and workflow rules of the `do` plugin. Use it whenever you write or edit a file in plans/ or docs/, and in every /do:* slash command.
---

# Rules of the `do` plugin

A rule in the project `CLAUDE.md` takes precedence over a rule here.

## General principles

- **Use ASD-STE100** simplified technical English.
- **Keep it simple.** Choose the simplest design that meets the stated goal. No extra features, options, layers or tools "for later".
- **Do only what is asked.** Do not add things the user did not request, such as extra interfaces, tools, steps or files. Do not introduce tools or concepts the user never mentioned unless they are needed, and then say why.
- **When in doubt, ask.** If a requirement or term is unclear, interview the user to identify all the functional and non-functional requirements instead of guessing.
- When you make technical decisions, **do not give much weight to development cost**. Prefer quality, simplicity, robustness, scalability and long-term maintainability.

## Precision (all responses and documents)

- **Name the concrete thing.** Never leave a term that could mean several things. E.g. say "Jupyter notebook", not "notebook".
- **Say whose concept it is.** Make clear whether a term belongs to a specific tool, or is a standard concept. Avoid coined terms as much as possible. If one is necessary, define it where it is first used.

## Workflow

1. A **plan** in `plans/` describes one change, as steps over the current state of the software.
2. The plan is reviewed (`/do:review`), approved, and implemented (`/do:implement`). If the plan cannot be implemented as written, or the result shows that the plan was not good enough, the implementation pivots (`/do:pivot`): the plan goes back to review, the code stays.
3. The change is consolidated into the **docs** in `docs/` (`/do:consolidate`), which describe the current state of the software.
4. The final plan moves to `plans-archive/`, only as a record.

Workflow rules:

- **Plan names.** A plan file name is `<timestamp>-<name>.md`: the local creation time as 12 digits (year, month, day, hour, minute), and a short form of the description of the change in lowercase ASCII letters and digits, words joined by `-`, at most 50 characters. Only `/do:plan` creates plan files.
- **Whole repository.** The workflow covers the whole repository. Claude Code starts at the repository root. The repository has one `plans/`, one `plans-archive/`, one `docs/` and one data directory (`.do/`), at the root. A plan can change one or more software projects of the repository. The consolidation gate and the rule of one implementation at a time apply to the whole repository.
- **Docs layout.** The docs use one of two layouts. The **single-project layout**: `docs/OVERVIEW.md` is the project overview, and links to the other docs files. The **multi-project layout**, for a monorepo (a repository that holds more than one software project, or whose structure is made for more than one, e.g. a plugin marketplace, a workspaces setup or a directory of packages): `docs/OVERVIEW.md` is the root overview, and each software project has its docs in `docs/<project docs name>/`, with its project overview `docs/<project docs name>/OVERVIEW.md`. The project docs name is a short form of the project name, in lowercase ASCII letters, digits and `-`.
- **Confirm the layout.** Never pick the docs layout alone. Propose the layout, and for the multi-project layout the software projects with their project roots (the directory of the code of each project) and project docs names, and let the user confirm or change them. Do this at `/do:init`, and in `/do:plan` when the change adds, removes or moves a software project.
- **Docs layout record.** The "do workflow" section of `CLAUDE.md` states the docs layout. For the multi-project layout, it has a table of the software projects: project docs name, project root, docs directory. Use it to find the project overview of a file. The software projects table of the root overview has the same software projects.
- **Root overview.** In the multi-project layout, `docs/OVERVIEW.md` has two sections only: "Purpose" (what the repository is, and the repository-wide things that are not a software project, e.g. a plugin marketplace file) and "Software projects" (a table: name, directory, purpose, link to the project overview).
- **Project overview.** A project overview has the sections of a docs file: purpose, constraints, domain concepts, architecture, technology choices, known limitations. It links to the other docs files of its project. Every docs file of the project is in the docs directory of the project, and reachable from its project overview through links. Rule IDs stay unique across all docs.
- **Software project changes.** A plan that adds, removes or moves a software project has a delivery step that updates the docs layout record (done by `/do:implement`, because `/do:consolidate` edits only `docs/`), and updates the root overview table in its "Affected docs". If the other layout then applies, the "Affected docs" subsection also lists the move of the docs: the old and new path of each docs file, and the new or removed root overview. `/do:consolidate` moves the docs files, writes or removes the root overview, splits or merges the domain concepts, and fixes all links between docs files. Rule IDs do not change.
- **Docs are current.** Docs describe the current state only. They never describe planned work, history or steps.
- **Plans are relative to the docs.** A plan names the docs files that the change affects, and refers to docs rules by their rule IDs.
- **One list of domain concepts per project.** The domain concepts section of the project overview of a software project is the only full list of domain concepts of that project. The domain concepts section of a plan lists, per affected software project, only the concepts that the plan adds or changes. Consolidation merges them into the project overview of that project.
- **Implemented plans never change.**
- **Archive.** Never read, link to or refer to a file in `plans-archive/`. The user can delete it at any time, and no plan or docs file may become incomplete.

## Plan files (`plans/`)

Write plans top-down, at several levels of abstraction:

- **Self-contained and forward-looking.** Describe what *will* be built and how. Never refer to earlier versions of the plan, and never describe planned things as if they exist. Referring to the existing docs is correct.
- **Readable top to bottom.** Start with the goal (the questions or understanding the work delivers), its solution summary, and the constraints. Then the domain concepts. Then zoom in.
- **Solution summary.** The goal section starts with the subsection "Solution summary", before the constraints: a short description of the solution, with a focus on its business logic, as a summary of the rest of the plan.
- **Architecture as diagrams.** Use Mermaid diagrams or another relevant notation (e.g. C4, UML, ER, flowchart and sequence diagrams).
- **Explicit boundaries.** For each primary component: what it consumes, what it produces, its contract and the business rules it applies.
- **Specified data.** Every dataset passed between components gets a field-level spec (field, type, meaning) and the store it is persisted in.
- **Precise business rules**, numbered, and referenced from the components that apply them.
- **Established tools** where relevant, with a one-line reason each.
- **No code and no examples.** Leave out code snippets, sample JSON or YAML, and detailed project or folder layouts.
- **Clear technology choices.** Every programming language, library, framework or other technology for the implementation, with a short reason.
- **Close with** delivery steps, done criteria, known limitations and out of scope. The first subsection of the delivery steps is "Affected docs": each docs file that the change affects, with the change and the rule IDs.
- **Concise.** Tables and diagrams over prose.

## Docs files (`docs/`)

- The plan file rules apply, except: no delivery steps, no done criteria, no out of scope. Docs keep known limitations.
- Each docs file starts with a purpose section.
- Business rules in docs have rule IDs: a prefix for the docs file and a number (e.g. `PAGE-1`), unique across all docs.
