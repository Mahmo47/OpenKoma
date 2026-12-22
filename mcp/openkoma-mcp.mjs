#!/usr/bin/env node
/**
 * OpenKoma MCP server: lets Claude Code read the storyboard that is open in OpenKoma.
 *
 * Claude Code starts this program (see .mcp.json) and talks to it over stdin/stdout.
 * The open OpenKoma tab connects to it over a WebSocket on 127.0.0.1 (this computer only),
 * and answers its requests. Nothing goes online.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebSocketServer } from "ws";
import { z } from "zod";

const PORT = Number(process.env.OPENKOMA_MCP_PORT) || 5199;
const REQUEST_TIMEOUT_MS = 30_000;
/** Exports of many pages, and saving a project with a lot of art, take longer. */
const SLOW_REQUEST_TIMEOUT_MS = 10 * 60_000;
const HELLO_TIMEOUT_MS = 5_000;

const log = (...args) => console.error("[openkoma-mcp]", ...args);

/** Only pages served from this computer may connect (not other websites open in the browser). */
function isLocalOrigin(origin) {
  if (!origin) {
    return false;
  }
  try {
    const { protocol, hostname } = new URL(origin);
    return (protocol === "http:" || protocol === "https:") && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

let wss = null;
let portBusy = false;
/** The OpenKoma tab that said hello last. */
let app = null;
let nextRequestId = 1;
const pending = new Map();

function startListening() {
  if (wss) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const server = new WebSocketServer({
      host: "127.0.0.1",
      port: PORT,
      verifyClient: ({ origin }) => isLocalOrigin(origin)
    });
    server.once("listening", () => {
      wss = server;
      portBusy = false;
      log(`listening on ws://127.0.0.1:${PORT}`);
      resolve();
    });
    server.once("error", (error) => {
      portBusy = error.code === "EADDRINUSE";
      log(portBusy ? `port ${PORT} is in use` : `could not listen: ${error.message}`);
      server.close();
      resolve();
    });
    server.on("connection", onConnection);
  });
}

function onConnection(socket) {
  let greeted = false;
  const helloTimer = setTimeout(() => {
    if (!greeted) {
      socket.close();
    }
  }, HELLO_TIMEOUT_MS);

  socket.on("message", (data) => {
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!greeted) {
      if (message.type === "hello" && message.app === "openkoma") {
        greeted = true;
        clearTimeout(helloTimer);
        if (app && app !== socket) {
          // Tell the older tab, so it waits instead of taking the link straight back.
          app.send(JSON.stringify({ type: "replaced" }));
          app.close();
        }
        app = socket;
        log("OpenKoma connected");
      } else {
        socket.close();
      }
      return;
    }
    const entry = pending.get(message.id);
    if (!entry || entry.socket !== socket) {
      return;
    }
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      entry.reject(new Error(message.error));
    } else {
      entry.resolve(message.result);
    }
  });

  socket.on("close", () => {
    clearTimeout(helloTimer);
    if (app === socket) {
      app = null;
      log("OpenKoma disconnected");
    }
    for (const [id, entry] of pending) {
      if (entry.socket === socket) {
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.reject(new Error("OpenKoma closed the connection (the tab was closed or reloaded)."));
      }
    }
  });
}

/** Sends a request to the open OpenKoma tab and waits for its answer. */
async function askApp(method, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  await startListening();
  if (!wss) {
    throw new Error(
      portBusy
        ? `Port ${PORT} is already used, most likely by another Claude Code session that is linked to OpenKoma. Close that session, then try again.`
        : `The OpenKoma link could not start on port ${PORT}.`
    );
  }
  if (!app || app.readyState !== app.OPEN) {
    throw new Error(
      "OpenKoma is not open. Ask the user to open OpenKoma in Chrome (npm run dev, then http://localhost:5173) and wait until the Claude dot in the toolbar turns green."
    );
  }
  const id = nextRequestId++;
  const socket = app;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("OpenKoma did not answer in time."));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, socket });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

const asText = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });

async function run(fn) {
  try {
    return await fn();
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
  }
}

const pageArg = z
  .string()
  .optional()
  .describe("Page number (1 = first page) or page name. Leave out for the page the user has open.");

const server = new McpServer({ name: "openkoma", version: "0.1.0" });

server.registerTool(
  "list_pages",
  {
    title: "List storyboard pages",
    description:
      "Lists the pages of the storyboard open in OpenKoma: number, name, size, and how many panels, text boxes, and images each has. Also says which page the user has open, and whether Auto is on (then your changes happen right away).",
    annotations: { readOnlyHint: true }
  },
  () => run(async () => asText(await askApp("list_pages")))
);

server.registerTool(
  "read_page",
  {
    title: "Read a storyboard page",
    description:
      "Reads one page of the open storyboard: its panels (position, size, images inside), text boxes (the dialogue text, which panel they sit in, position), and images on the page. Missing assets are art still to be made; temporary images are stand-ins to be replaced.",
    inputSchema: { page: pageArg },
    annotations: { readOnlyHint: true }
  },
  ({ page }) => run(async () => asText(await askApp("read_page", { page })))
);

server.registerTool(
  "page_picture",
  {
    title: "See a storyboard page",
    description:
      "Returns a picture (PNG) of one page as it looks in OpenKoma, to see the layout and art. For another page than the open one, OpenKoma switches to it for a moment and back. A webtoon chapter (a long strip) comes in page-sized parts: the answer says how many there are, and `part` picks one.",
    inputSchema: {
      page: pageArg,
      max_size: z.number().int().min(200).max(4000).optional().describe("Longest side of the picture in pixels (default 1600)."),
      part: z.number().int().min(1).optional().describe("Webtoon chapters only: which page-sized part to show (default 1).")
    },
    annotations: { readOnlyHint: true }
  },
  ({ page, max_size, part }) =>
    run(async () => {
      const result = await askApp("page_picture", { page, maxSide: max_size ?? 1600, part });
      const match = /^data:(image\/[a-z]+);base64,(.*)$/s.exec(result.dataUrl ?? "");
      if (!match) {
        throw new Error("OpenKoma sent no picture.");
      }
      return {
        content: [
          {
            type: "text",
            text: `Page ${result.page.number}: ${result.page.name}${result.parts > 1 ? ` (part ${result.part} of ${result.parts})` : ""}`
          },
          { type: "image", mimeType: match[1], data: match[2] }
        ]
      };
    })
);

server.registerTool(
  "list_folder_images",
  {
    title: "List images in the project folder",
    description:
      "Lists the image files in the project folder open in OpenKoma (paths relative to the folder, subfolders included). Use the paths with folder_image_picture and with add_image and replace_image in suggest_layout.",
    inputSchema: { search: z.string().optional().describe('Only images whose path contains this text (for example "guard" or "characters/").') },
    annotations: { readOnlyHint: true }
  },
  ({ search }) => run(async () => asText(await askApp("list_folder_images", { search })))
);

server.registerTool(
  "folder_image_picture",
  {
    title: "See an image from the project folder",
    description: "Returns one image from the open project folder, to see what it shows before suggesting it, and its size in pixels.",
    inputSchema: {
      file: z.string().describe("Path of the image, as list_folder_images shows it."),
      max_size: z.number().int().min(100).max(2000).optional().describe("Longest side of the picture in pixels (default 1000).")
    },
    annotations: { readOnlyHint: true }
  },
  ({ file, max_size }) =>
    run(async () => {
      const result = await askApp("folder_image_picture", { file, maxSide: max_size });
      const match = /^data:(image\/[a-z]+);base64,(.*)$/s.exec(result.dataUrl ?? "");
      if (!match) {
        throw new Error("OpenKoma sent no picture.");
      }
      return {
        content: [
          { type: "text", text: `${result.file} (${result.width}x${result.height})` },
          { type: "image", mimeType: match[1], data: match[2] }
        ]
      };
    })
);

server.registerTool(
  "suggest_text",
  {
    title: "Suggest new text",
    description:
      "Suggests new text for existing text boxes in the open storyboard. Nothing changes until the user accepts a suggestion in OpenKoma's Claude list, unless Auto is on: then the first option goes in right away. Refer to text boxes by page and text box number, as read_page shows them. Give 1 to 3 options per text box (the user picks one) and a short reason. A new suggestion for a text box replaces an older pending one for it.",
    inputSchema: {
      label: z.string().optional().describe('What the user asked for, in a few words (for example "Funnier dialogue"). Groups the suggestions in the list.'),
      suggestions: z
        .array(
          z.object({
            page: z.string().describe("Page number (1 = first page) or page name."),
            text_box: z.number().int().min(1).describe("Text box number on that page, as read_page shows it."),
            options: z.array(z.string()).min(1).max(3).describe("1 to 3 new texts to choose from."),
            reason: z.string().describe("Why this is better, in one short sentence.")
          })
        )
        .min(1)
    }
  },
  ({ label, suggestions }) => run(async () => asText(await askApp("suggest_text", { label, suggestions })))
);

const panelRef = z
  .union([z.number().int().min(1), z.string()])
  .describe('Panel number on the page (as read_page shows it), or the "ref" of a panel added earlier in this suggestion.');

server.registerTool(
  "suggest_layout",
  {
    title: "Suggest a layout change",
    description: [
      "Suggests layout changes for one page of the open storyboard, or a new page. The user previews them (Before/After) and accepts or rejects them all together, so keep each suggestion to one idea.",
      "When the user has turned on Auto (list_pages tells), the changes happen right away as one undo step instead, and you may also remove or replace the user's final art; label names the undo step.",
      "Read the page first (read_page, page_picture). Positions are page pixels from the top-left corner; images inside a panel use the panel's own coordinates. Panels, text boxes, and images are numbered as read_page shows them.",
      "Ops: add_panel (x, y, width, height, optional rotation and ref), update_panel (panel + any of x, y, width, height, rotation; panel \"all\" restyles every panel), remove_panel (panel; when it holds the user's art only with Auto), split_panel (panel, rows, cols; replaces it with a grid of empty panels, a ref \"a\" names them a1, a2, ... row by row; art as in remove_panel), duplicate_panel (panel with its images, optional x, y, ref),",
      "add_panel and update_panel also take skew (each corner's x as a part of the panel's width; a plain panel is top_left 0, top_right 1, bottom_right 1, bottom_left 0), border_width, border_color, corner_radius, and gap,",
      "add_text (text, x, y, width, height, optional font_size (default 28), shape rect|rounded|circle, and tail_to {x, y} = the page point the speech tail points at), update_text (text_box + any of x, y, width, height, text, font_size, shape, tail_to; tail_to null removes the tail), remove_text (text_box); both add_text and update_text also take font, direction, text_color, background (a color or \"transparent\"), border_color, and border_width,",
      "add_placeholder (name of the missing art, x, y, width, height, optional panel), update_image (image, optional panel, + any of x, y, width, height, rotation, flip_x, flip_y, opacity 0-1, name, temporary, fill: true = cover the panel, crop {x, y, width, height} in pixels of the picture or null for all of it; a crop is stretched into the image's box, so give a width and height with the same proportions, or fill),",
      "remove_image (image, optional panel; final art only with Auto), remove_placeholder (the same, only for missing assets), duplicate_image (image, optional panel, x, y), order_image (image, optional panel, order front|back|forward|backward),",
      "move_image (image, optional panel it is in now, to_panel = a panel or \"page\"; it stays where it is on the page unless you give x, y, width, height in its new place, or fill: true),",
      "add_image (file = a path from list_folder_images; with panel and no box it covers the panel, otherwise give x, y, width, height and it fits inside that box without stretching), replace_image (image, optional panel, file; missing assets and temporary images, final art only with Auto; place and size stay).",
      "Set temporary: true on add_image or replace_image only when the picture is a stand-in, such as a rough sketch, that still has to be replaced by final art.",
      "Webtoon chapters: set_chapter (chapter true|false) turns the page into an 800 px wide chapter or back into an A4 page (paths are lost then). It must be the first change; everything on the page is scaled by new width / old width, and all other positions in the suggestion count on the switched page. For a new page, use new_page.chapter instead.",
      "Paths, only in chapters: a panel leads to the next one below it in its column by itself. Column 1 is x 0-800, and each further column starts 880 px to the right; panels usually sit 40 px in from the column's sides, 40 px apart.",
      "split_path (panel, optional ref) adds one more path after a panel, starting with a new 720x540 panel in a free column beside it (its first path is the panel that follows, or a new one below); the answer says where the panel with the ref is.",
      "set_next (panel, to = list of panels) sets where a panel leads: several = the reader chooses, one = it joins there, empty = the path ends. It may lead back to an earlier panel. reset_next (panel) lets it run on by itself again. set_choice (panel, text) sets the choice text of the path that starts with that panel (at a split).",
      "If any change is invalid, nothing is suggested and the answer lists the problems."
    ].join(" "),
    inputSchema: {
      label: z.string().optional().describe('What the user asked for, in a few words. Groups suggestions in the list.'),
      reason: z.string().describe("Why this layout is better, in one or two short sentences."),
      page: z.string().optional().describe("Page number or name to change. Leave out for the open page. Not used with new_page."),
      new_page: z
        .object({
          after_page: z.string().optional().describe("Page number or name the new page goes after (default: the open page)."),
          name: z.string().optional(),
          chapter: z.boolean().optional().describe("true: the new page is a webtoon chapter (800 px wide).")
        })
        .optional()
        .describe("Set to suggest a new, empty page instead; the changes then add its panels, text, and placeholders."),
      changes: z
        .array(
          z.object({
            op: z.enum([
              "add_panel",
              "update_panel",
              "remove_panel",
              "split_panel",
              "duplicate_panel",
              "add_text",
              "update_text",
              "remove_text",
              "add_placeholder",
              "update_image",
              "remove_placeholder",
              "remove_image",
              "duplicate_image",
              "order_image",
              "move_image",
              "add_image",
              "replace_image",
              "set_chapter",
              "split_path",
              "set_next",
              "reset_next",
              "set_choice"
            ]),
            ref: z.string().optional().describe("add_panel and split_path: a name for the new panel, so later changes can put images in it or connect it."),
            panel: panelRef.optional(),
            text_box: z.number().int().min(1).optional(),
            image: z.number().int().min(1).optional(),
            x: z.number().optional(),
            y: z.number().optional(),
            width: z.number().optional(),
            height: z.number().optional(),
            rotation: z.number().optional(),
            text: z.string().optional(),
            shape: z.enum(["rect", "rounded", "circle"]).optional(),
            tail_to: z.object({ x: z.number(), y: z.number(), width: z.number().optional().describe("How wide the tail is at the bubble (default 60).") }).nullable().optional(),
            font: z.string().optional().describe("Texts: font name."),
            direction: z.enum(["horizontal", "vertical"]).optional().describe("Texts: writing direction."),
            text_color: z.string().optional().describe('Texts: a color like "#1a2b3c".'),
            background: z.string().optional().describe('Texts: a color like "#1a2b3c", or "transparent".'),
            border_width: z.number().min(0).optional().describe("Panels and texts."),
            border_color: z.string().optional().describe('Panels and texts: a color like "#1a2b3c".'),
            corner_radius: z.number().min(0).optional().describe("Panels."),
            gap: z.number().min(0).optional().describe("Panels: space between the border and the images."),
            skew: z
              .object({
                top_left: z.number().optional(),
                top_right: z.number().optional(),
                bottom_right: z.number().optional(),
                bottom_left: z.number().optional()
              })
              .optional()
              .describe("Panels: x of each corner, as a part of the width."),
            rows: z.number().int().min(1).optional().describe("split_panel."),
            cols: z.number().int().min(1).optional().describe("split_panel."),
            to_panel: panelRef.optional().describe('move_image: the panel it goes into, or "page".'),
            order: z.enum(["front", "back", "forward", "backward"]).optional().describe("order_image."),
            flip_x: z.boolean().optional().describe("update_image: mirrored left to right."),
            flip_y: z.boolean().optional().describe("update_image: upside down."),
            opacity: z.number().min(0).max(1).optional().describe("update_image."),
            crop: z
              .object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
              .nullable()
              .optional()
              .describe("update_image: the part of the picture to show."),
            fill: z.literal(true).optional().describe("update_image and move_image: cover the panel."),
            name: z.string().optional(),
            file: z.string().optional().describe("add_image and replace_image: path of an image in the project folder."),
            font_size: z.number().min(8).optional().describe("add_text and update_text."),
            chapter: z.boolean().optional().describe("set_chapter: true for a webtoon chapter, false for a normal page."),
            to: z.array(panelRef).optional().describe("set_next: the panels it leads to, in order."),
            temporary: z.boolean().optional().describe("add_image, replace_image, update_image: marked as a stand-in to be replaced later.")
          })
        )
        .min(1)
    }
  },
  (args) => run(async () => asText(await askApp("suggest_layout", args)))
);

const pageRef = z.union([z.number().int().min(1), z.string()]);

server.registerTool(
  "edit_pages",
  {
    title: "Change the pages",
    description: [
      "Adds, copies, deletes, moves, renames, resizes, or opens pages of the open project, or renames the project. Only works while the user has Auto on; it happens right away, as one undo step.",
      "Pages are named as list_pages shows them before this call (number or name), or by the ref of a page added earlier in the same call.",
      "Ops: add_page (name; chapter: true for a webtoon chapter, optional width; or preset A4|A3, or width and height; optional after, ref; it starts empty), duplicate_page (page, optional name, after, ref), delete_page (page), move_page (page, after), rename_page (page, name), resize_page (page, width and height or preset; a chapter takes only the width of one column), open_page (page), rename_project (name; exports are named after it).",
      "Fill new pages with suggest_layout. If any change is invalid, nothing changes."
    ].join(" "),
    inputSchema: {
      label: z.string().describe('What this does, in a few words. Names the undo step.'),
      changes: z
        .array(
          z.object({
            op: z.enum(["add_page", "duplicate_page", "delete_page", "move_page", "rename_page", "resize_page", "open_page", "rename_project"]),
            page: pageRef.optional(),
            after: pageRef.optional().describe('The page it goes behind, or "start". Left out: at the end (a copy: behind its original).'),
            name: z.string().optional(),
            chapter: z.boolean().optional(),
            width: z.number().min(240).optional(),
            height: z.number().min(240).optional(),
            preset: z.enum(["A4", "A3"]).optional(),
            ref: z.string().optional().describe("A name for the new page, for later changes in this call.")
          })
        )
        .min(1)
    }
  },
  (args) => run(async () => asText(await askApp("edit_pages", args)))
);

server.registerTool(
  "undo_redo",
  {
    title: "Undo or redo",
    description:
      "Takes back the last changes in the open project, or brings them back. Only works while the user has Auto on. The steps can also be the user's own work: the answer names each one and what would come next, so check it, and undo only your own steps (\"Claude: ...\") unless the user asked for more.",
    inputSchema: {
      action: z.enum(["undo", "redo"]),
      steps: z.number().int().min(1).max(50).optional().describe("How many steps (default 1).")
    }
  },
  (args) => run(async () => asText(await askApp("undo_redo", args)))
);

server.registerTool(
  "save_project",
  {
    title: "Save the project",
    description:
      "Saves the open project like the Save Project button: into its file, or as a new file in the open project folder. Only works while the user has Auto on and a project folder is open.",
    inputSchema: {}
  },
  () => run(async () => asText(await askApp("save_project", {}, SLOW_REQUEST_TIMEOUT_MS)))
);

server.registerTool(
  "export_project",
  {
    title: "Export the storyboard",
    description:
      "Exports like the Export menu, into the project folder's Export subfolder. Files from an earlier export with the same name are replaced. Only works while the user has Auto on and a project folder is open.",
    inputSchema: {
      formats: z.array(z.enum(["png", "pdf", "html", "json"])).min(1).describe("html: with clickable choices and image names. json: the project file, always the whole project."),
      page: z.string().optional().describe("Page number or name to export only that page. Leave out for all pages.")
    }
  },
  (args) => run(async () => asText(await askApp("export_project", args, SLOW_REQUEST_TIMEOUT_MS)))
);

server.registerTool(
  "add_temp_drawing",
  {
    title: "Add a temporary drawing",
    description:
      'Saves an SVG drawing by you into the project folder as "Temp - <name>.svg", as a stand-in for art that is still missing. Only works while the user has Auto on and a project folder is open. It never replaces a file (a second one with the same name gets a number). Draw it in the style of the project\'s final art, with a viewBox, a transparent background for characters and props, and no scripts or links to other files. Then place it with suggest_layout (add_image or replace_image, temporary: true).',
    inputSchema: {
      name: z.string().describe('What it shows, in the language of the project (for example "Bauer kniend betend").'),
      svg: z.string().describe("The complete SVG code."),
      folder: z.string().optional().describe('Subfolder of the project folder, as in the paths of list_folder_images (default "assets").')
    }
  },
  (args) => run(async () => asText(await askApp("add_temp_drawing", args)))
);

server.registerTool(
  "list_suggestions",
  {
    title: "List suggestions",
    description:
      "Lists Claude's suggestions (text and layout) in the open storyboard and what the user did with them: pending, accepted (and which option), or rejected. Use it to learn what the user likes before suggesting more. A pending suggestion can be 'outdated' (the user changed the text since) or 'gone' (the text box was deleted).",
    annotations: { readOnlyHint: true }
  },
  () => run(async () => asText(await askApp("list_suggestions")))
);

await startListening();
await server.connect(new StdioServerTransport());
log("ready");
