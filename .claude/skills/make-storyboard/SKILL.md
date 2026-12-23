---
name: make-storyboard
description: Make the storyboard for one week or scene of the game in OpenKoma, by itself - read the script in the game repo, plan the panels, build one webtoon page through the OpenKoma MCP, check the pictures, save, export, and stop for the user's review. Use for /make-storyboard, "make the storyboard for Kapitel 1 Woche 1", "next week", "mach das Storyboard für ...". One page (week or scene) per run.
---

# Make a storyboard

The user makes storyboards for the point-and-click adventure PACA. This skill builds **one page** (one week or scene) in OpenKoma and then stops for the user's review.

`$ARGUMENTS` says which one, for example `Kapitel 1 Woche 1`. "next" or no argument: the first week with story that has no page yet. "low tokens" (or the user says so): use missing assets instead of drawing.

Paths:
- Game repo `GAME` = `../PointAndClickAdventure` (next to this repo). **Only read it.** No edits, commits, pushes, or branches there.
- Story: `GAME/docs/creative/`
- OpenKoma project folder `FOLDER` = `~/Schreibtisch/PACA temp - storyboards` (check that it matches `folder` in `list_pages` and the files in `list_folder_images`; otherwise ask the user where the open folder is).

## 1. Check OpenKoma

Call `list_pages`. If the openkoma tools are missing or not connected, tell the user the step that is missing (start the server, open OpenKoma, restart Claude Code) and stop.

- **Auto must be on**, and a folder open. If not, ask the user to do it, and stop.
- **One project per story chapter**: `PACA - Kapitel 1`, `PACA - Kapitel 2`, ... The Prolog has its own (`PACA - Prolog`). Never put a chapter into another chapter's project. If the wrong project is open, ask the user to open the right one, or to press **+ New** in the Folder tab, and then to turn **Auto** on again (it turns off when another project opens). Only a new, empty project may be renamed (`rename_project`).
- **One webtoon page per week with story**, named `S1 Woche 1`. Skipped weeks get no page; a scene over several weeks shares one (`S4 Woche 2-6`). Kapitel 3 has no weeks: one page per step of its "Ablauf". Keep the pages in story order.
- If the page exists already and has content, ask before changing it.

## 2. Read the script

Read it fresh every time, the story still changes:
- `story/game/kapitel-<n>.md`: the section of this week (also the rescues and the "Offen" part that touch it)
- `story/game/spielablauf.md`: the tasks (`K1-A01` ...) of this week, in order
- `story/game/raetsel/kapitel-<n>*.md`: the puzzles named there
- `meta/kapitel-zitate.md`: the quote, for the first week of a chapter
- `figuren/<figur>/<figur>.md` of everybody who appears: what they know, "Sprechproben", "Darstellung"
- `story/storyboard/*.md`, `figuren/*/dialoge.json` and `GAME/demo/dialogs/*.json`, if this scene has something there. Options in a dialogue become paths.

Rules for the content:
- Everything in German, in the voice of the "Sprechproben".
- Show what the script says, nothing new. Where it has no words for a dialogue, write short lines and remember them: they are **invented** and go on the list for the user.
- Never give away what the player must not know yet (Homunkulus, who is saved, Gutta's plans, that somebody is "leer"). `spielablauf.md` > "Regeln" and "Was Vita weiß" say what is allowed.
- "Vorschlag (KI)" and "offen" in the docs are not decided. Use them only if the scene needs them, and list them too.

## 3. Plan the panels

Write a short list for yourself: panel, place, who (front, seite, rück), what happens, text. About **8 to 16 panels** for a week; a time jump or a new place gets its own opening panel with a caption. A choice of the player that changes something (with or without splitter, who holds it) becomes a split with choice texts, and the paths join again when the story does.

Do not ask the user to approve the plan. They review the finished page.

## 4. Get the art

In this order:
1. **What is already in the project folder** (`list_folder_images`): backgrounds, Vita, Gutta, Yara, Grombart, props.
2. **Art from the game repo**, copied into `FOLDER/assets/temp/Chapter <n>/<Seite>/`. Use the `*_scherenschnitt.svg` versions, they fit the backgrounds. They have a **brown box behind the figure** that must go. Copy each one like this (it never replaces a file):
   ```bash
   [ -e "$TO" ] || perl -0pe 's/<rect[^>]*fill="#a8604e"[^>]*\/>//' "$FROM" > "$TO"
   ```
   - Vita and Gutta: use the ones in `FOLDER/assets/Prolog/`. The repo's Vita has a background too, and is not a drop-in copy.
   - Others: `figuren/npc-pool/svg/`; `npc-pool.md` says who can play whom. Used so far: Yara = Zimmerpartnerin, Grombart = Hausmeister. Keep one drawing per character in all pages; look at the older pages before choosing a new one.
   - More characters without a role: `figuren/{lehrling,meister,erzalchemist,schmied}/svg/`
   - Backgrounds and props: `story/storyboard/* - Assets/`
3. **Draw a new SVG only when nothing fits**: `add_temp_drawing` with folder `assets/temp/Chapter <n>/<Seite>`. It must look like the others: read `guides/artstyle.md` and open the closest existing SVG file first, then build on its gradients and shapes. Paper-cut look: warm light from behind (`#ffd9a0`, `#e8a16a`, `#9a4e44`, `#42243a`), flat dark shapes in front (`#140e10`, `#2e2024`), no outlines, glow colors only on things that matter for the game. **Never plain boxes as stand-ins.** Backgrounds: `viewBox="0 0 1560 1104"`, floor line at about 85 % of the height. Figures and props: transparent background, cropped tight.
   - Look at each new drawing with `folder_image_picture` and fix it before you place it.
   - **Low tokens:** `add_placeholder` with a clear German name instead of drawing.

**Every image a page uses goes into `FOLDER/assets/temp/Chapter <n>/<Seite>/`** (page name as in OpenKoma, for example `assets/temp/Chapter 1/S1 Woche 4/`), also copies of images from other folders. Copy, never move, and place the images from there.

Set `temporary: true` only for images that still need final art: drawings you made, changed versions of a figure (other clothes, shadow, gold), and stand-ins. **Do not go by "Temp - " in the file name.** Final art, never temporary: figures from `figuren/` and `guides/artstyle/`, and the Prolog drawings of Vita, Gutta, Zimmerpartnerin Yara, and Hausmeister Grombart (their files are called "Temp - ...", but it is the art from the game repo).

## 5. Build the page

`edit_pages` adds the page (`chapter: true`), then `suggest_layout` fills it, in one to three requests with clear labels ("S1 Woche 1: Vorlesung"). In a new project, rename its empty first page instead and remove its panel. Give new panels a `ref`.

Same look as the user's Prolog (page width 800):
- **Panels:** x 10, width 780, height 552 (close-ups and titles 300 to 420), 10 px apart, first one at y 10. border_width 1.3, border_color #111827, gap 0.
- **Background:** first image in the panel, x 0, y 0, width 780, height 552 (or no box, then it covers the panel).
- **Figures:** width 185, height 370 for Vita; adults 400 to 425 tall, students about 360. Feet at about y 545 in the panel. In conversations they face each other: the side drawings look to the right, so turn the figure on the right with `update_image` and `flip_x` (in the next request; count the images in the panel, the background is image 1). Never cover a face with another figure or a text. Figures are nearly black: **stand them in front of something light** (window, wall, sky), never in front of dark shelves, pillars, or furniture.
- **Text is on the page**, not in the panel: its x and y are page positions (panel y + position in the panel).
- **Captions** (narrator, place, time): shape rect, font serif, font_size 18, text_color #ffe9c9, background #140e10, border_width 1.5; one line 51 px tall, two lines 73 px, about 45 letters per line at 500 px width. In the upper part of the panel.
- **Speech:** shape circle, font "Noto Sans SC", font_size 18, text_color #0f172a, background #ffffff, border_width 1, tail_to the mouth of the speaker with width 24. Size: up to 35 letters 307x103, up to 60 letters 354x137, up to 85 letters 389x171. Longer lines: two bubbles. Bubbles go over the heads, first speaker higher and further left.
- **Choices, the short way:** when the page is new, add all panels with `add_panel` and a `ref` (second path in column 2), then `set_next` with several targets and `set_choice`, all in the same request. For a page that exists already: send `split_path` as its own request, then `read_page` for the new panel numbers (the new panels can only be changed in the next request). `split_path` goes after the panel with the question, `set_choice` for each path, `set_next` to join again. Columns are 880 px apart, so x is 10 + 880 per column there. `split_path` makes panels with a default size and look: set x, y, width, height, border, and gap with `update_panel` like the others.

## 6. Look at it

`page_picture`, **every part**, and check:
- faces and important things are not covered, nothing is cut off by accident
- every tail points at the one who speaks, texts fit into their bubbles, reading order is clear
- figures stand on the floor and have believable sizes
- the story is understandable without the script
- paths: each choice leads somewhere, nothing hangs in the air

Fix problems and look again. After three rounds, stop and tell the user what is left.

## 7. Save and stop

1. `save_project`, then `export_project` with `html` and `pdf`.
2. Tell the user, short and plain:
   - which page is ready, how many panels, where the export is
   - **invented lines** and open points of the script you had to decide (a short list)
   - which images are temporary or missing
3. **Stop.** Do not start the next week before the user says so ("next"). When they want changes, change only that, look, save, and export again.

If Auto is turned off in between, stop and say so. If something goes wrong with a request, `undo_redo` takes back only your own steps ("Claude: ...").
