---
name: refine-feature
description: Refine a rough idea from the README "Wanted features" list into a clear, buildable spec by asking the user questions, then move it to "Refined features". Use for /refine-feature, "refine the next feature", "refine <feature name>", or when the user wants to work through the wanted features list. Does not write code.
---

# Refine a wanted feature

OpenKoma is the storyboard tool for a point-and-click adventure game. The story and scripts live in a separate game repo; OpenKoma's storyboards get exported into it. Keep that use in mind when asking questions (for example: how will this export, does the game project need it).

## Feature pipeline in README.md

1. `## Wanted features`: rough ideas from the backlog.
2. `## Refined features`: specs that are clear enough to build. **This skill moves features here.**
3. `## Untested features`: built, waiting for a test by hand.
4. `### Done` under `## Roadmap`: tested and working. The feature is also described in `## Features`.

## Steps

1. **Pick the feature.** Read `## Wanted features` in `README.md`. Take the one the user named, otherwise the first one. Do one feature per run unless the user asks for more.
2. **Look at the code first.** Check what already exists that the feature touches (stores, inspector, exports, file format). Use it to make the questions concrete and to spot problems early.
3. **Say what you understood.** In 2–4 short sentences: what the feature does, and any problems or limits you see with the idea.
4. **Ask questions.** Use the AskUserQuestion tool, at most 4 questions per round.
   - Every question gets a recommended option, listed first and marked "(Recommended)". Give a one-line reason in its description.
   - Ask only what changes the build. Pick sensible defaults yourself for small details and list them in the spec.
   - Cover, where it matters: how the user uses it (buttons, inspector fields, shortcuts), how it looks on the canvas, how it behaves in each export (PNG, PDF, HTML), how it is saved in the project file (and old files still opening), undo/redo, and what is out of scope.
   - Do more rounds until nothing that changes the build is open.
5. **Write the spec.** Remove the feature from `## Wanted features` and add it to `## Refined features` in this shape:

   ```markdown
   ### <Feature name>

   <One or two sentences: what it is and why.>

   - **How to use:** ...
   - **On the canvas:** ...
   - **Exports:** PNG ..., PDF ..., HTML ...
   - **Saving:** ...
   - **Defaults picked:** ...
   - **Not included:** ...
   - **How to test:** ...
   ```

   Leave out lines that do not apply. Keep plain, simple wording.
6. **Show and save.** Show the user the spec in short form. Then commit `README.md` and push, without asking first.

## Rules

- Do not write or change code in this skill. Building happens later, after the user picks a refined feature.
- Keep the other README sections as they are.
- If the idea is still an open question (like "Claude MCP?"), first talk through what it could mean, give 2–3 options with a recommendation, then refine the chosen one.
