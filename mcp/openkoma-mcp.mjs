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
async function askApp(method, params = {}) {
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
    }, REQUEST_TIMEOUT_MS);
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
      "Lists the pages of the storyboard open in OpenKoma: number, name, size, and how many panels, text boxes, and images each has. Also says which page the user has open.",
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
      "Returns a picture (PNG) of one page as it looks in OpenKoma, to see the layout and art. For another page than the open one, OpenKoma switches to it for a moment and back.",
    inputSchema: {
      page: pageArg,
      max_size: z.number().int().min(200).max(4000).optional().describe("Longest side of the picture in pixels (default 1600).")
    },
    annotations: { readOnlyHint: true }
  },
  ({ page, max_size }) =>
    run(async () => {
      const result = await askApp("page_picture", { page, maxSide: max_size ?? 1600 });
      const match = /^data:(image\/[a-z]+);base64,(.*)$/s.exec(result.dataUrl ?? "");
      if (!match) {
        throw new Error("OpenKoma sent no picture.");
      }
      return {
        content: [
          { type: "text", text: `Page ${result.page.number}: ${result.page.name}` },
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
      "Suggests new text for existing text boxes in the open storyboard. Nothing changes until the user accepts a suggestion in OpenKoma's Claude list. Refer to text boxes by page and text box number, as read_page shows them. Give 1 to 3 options per text box (the user picks one) and a short reason. A new suggestion for a text box replaces an older pending one for it.",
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

server.registerTool(
  "list_suggestions",
  {
    title: "List suggestions",
    description:
      "Lists Claude's suggestions in the open storyboard and what the user did with them: pending, accepted (and which option), or rejected. Use it to learn what the user likes before suggesting more. A pending suggestion can be 'outdated' (the user changed the text since) or 'gone' (the text box was deleted).",
    annotations: { readOnlyHint: true }
  },
  () => run(async () => asText(await askApp("list_suggestions")))
);

await startListening();
await server.connect(new StdioServerTransport());
log("ready");
