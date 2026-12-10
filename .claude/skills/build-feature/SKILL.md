---
name: build-feature
description: Build the next feature from the README "Refined features" list - plan it with the user, build it, check it in Chrome, add it to "Untested features", then commit and push. Use for /build-feature, "build the next feature", "build <feature name>". One feature per run.
---

# Build a refined feature

OpenKoma is the storyboard tool for a point-and-click adventure game. Storyboards get exported into a separate game repo, so exports matter.

Feature steps in `README.md`: `## Wanted features` -> `## Refined features` -> `## Untested features` -> `### Done` under `## Roadmap` (and described in `## Features`). **This skill moves a feature from "Refined" to "Untested".**

## Steps

1. **Pick the feature.** Read `## Refined features` in `README.md`. Take the one the user named, otherwise the first one. Build one feature per run.
   - If the list is empty, say so and suggest running `/refine-feature` on the first wanted feature.
   - If the spec has **Stages**, build only the next unbuilt stage. Mark it "(built)" in the spec and keep the feature in "Refined features" until its last stage is built. Each built stage gets its own line in "Untested features".
2. **Read the code it touches.** Find the stores, components, inspector, export code, and project file format the spec affects.
3. **Plan with the user. Do not code yet.**
   - Give a short plan: what changes in which files, in plain words.
   - Name problems or limits you found, and anything the spec left open.
   - Ask open questions with the AskUserQuestion tool. Every question gets a recommended option, listed first and marked "(Recommended)", with a one-line reason.
   - Wait for the go-ahead. If the plan changes the spec, update the spec in the README too.
4. **Build it.**
   - Follow the existing code style and patterns. Reuse what exists.
   - Old project files must still open. If the saved format changes, give new fields safe defaults when loading.
   - Changes must work with undo/redo.
5. **Check it.**
   - Run `npm run build`. It must pass with no type errors. Fix them before going on.
   - Start `npm run dev` in the background and try the feature in Chrome at `http://localhost:5173` (load the Chrome tools in one ToolSearch call first). Try the main use, one export, and undo/redo. Stop the dev server when done.
   - If Chrome is not connected, or something cannot be tried (for example folder permission dialogs), note it for the user instead of guessing.
6. **Update the README.**
   - Remove the feature from `## Refined features`.
   - Add a short line to `## Untested features`: what to try by hand, and what you could not test yourself.
7. **Commit and push** to the current branch without asking first. Never push to `main` unless asked.
8. **Report briefly:** changed files with one line each, what was tested, what the user should try.

## When the user says a feature works

Remove it from `## Untested features`, add a short line to `### Done` under `## Roadmap`, and describe it in the right part of `## Features`. Then commit and push.
