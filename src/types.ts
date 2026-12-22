export type CanvasPreset = "A4" | "A3" | "custom";

export type CanvasConfig = {
  width: number;
  height: number;
  preset?: CanvasPreset;
  dpi?: number;
};

export type CropConfig = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
};

export type PanelImage = {
  original: string;
  crop?: CropConfig;
  naturalWidth?: number;
  naturalHeight?: number;
  mimeType?: string;
  preserveTransparency?: boolean;
  /** Set when this is a generated placeholder image: the name shown on it. Replace it with the real file later. */
  placeholder?: string;
};

/**
 * An image on the page or inside a panel.
 * Position and size are in page pixels for page images, and in the panel's own coordinates for panel images.
 * `x`/`y` is the top-left corner before rotation; rotation and flips turn around the center.
 */
export type ImageItem = {
  id: string;
  name: string;
  image: PanelImage;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  opacity: number;
  /** Panel images only: always cover the whole panel, also when the panel is resized. Moving or resizing the image turns it off. */
  fill?: boolean;
  /**
   * A stand-in picture (a rough sketch or reference) that still has to be replaced by the final art.
   * Shows a TEMP badge in the editor, and exports list it under "Temporary images (to replace)".
   */
  temporary?: boolean;
};

/** Older projects only: image layers on top of a panel's base image. Converted to `ImageItem` when loaded. */
export type PanelImageLayer = {
  id: string;
  name: string;
  image: PanelImage;
  x: number;
  y: number;
  scale: number;
  opacity: number;
};

export type PanelShape = {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
};

export type Panel = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  shape: PanelShape;
  borderWidth: number;
  borderColor: string;
  borderRadius: number;
  gap: number;
  /** Images inside the panel, bottom to top. They are clipped to the panel's shape. */
  images: ImageItem[];
  /** Older projects only: the base image. Converted into `images` when loaded. */
  image?: PanelImage;
  /** Older projects only: layers above the base image. Converted into `images` when loaded. */
  imageLayers?: PanelImageLayer[];
  /** Older projects only: a label for an empty panel. Turned into a placeholder image when loaded. */
  placeholder?: string;
  parentId?: string;
};

export type BubbleType = "rect" | "rounded" | "circle";

export type BubbleDirection = "horizontal" | "vertical";

/** Speech bubble tail. The tip is relative to the text box's top-left corner. */
export type BubbleTail = {
  x: number;
  y: number;
  /** Width of the tail where it leaves the bubble. */
  width: number;
};

export type Bubble = {
  id: string;
  type: BubbleType;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  direction: BubbleDirection;
  fontSize: number;
  fontFamily: string;
  textColor: string;
  background: string;
  borderColor: string;
  borderWidth: number;
  tail?: BubbleTail;
};

/**
 * How the panels of a webtoon chapter connect. A panel leads to the next panel below it in its column, unless
 * `next` says otherwise (a split into several paths, a join into another column, or an end).
 */
export type ChapterFlow = {
  /** Panels whose next panels were set by hand: panel id -> the panels it leads to (empty: the path ends here). */
  next: Record<string, string[]>;
  /** The choice text shown at a split for the path that starts with this panel (panel id -> text). */
  choices: Record<string, string>;
};

export type ProjectPage = {
  id: string;
  name: string;
  /** "chapter": a webtoon chapter, one long strip whose height follows its content. Left out for normal pages. */
  kind?: "chapter";
  /**
   * Chapters only: the width of one column of panels. Paths that split run side by side in columns, so the chapter
   * gets wider. Left out until the chapter has had more than one column (then the canvas width is the column width).
   */
  laneWidth?: number;
  /** Chapters only: how the panels connect (splits into paths and joins). Left out while it is one straight strip. */
  flow?: ChapterFlow;
  canvas: CanvasConfig;
  panels: Panel[];
  /** Images placed freely on the page (not inside a panel), bottom to top. Drawn above panels and below text. */
  images: ImageItem[];
  bubbles: Bubble[];
};

type ClaudeSuggestionBase = {
  id: string;
  reason: string;
  /** What the user asked Claude for, for example "Funnier dialogue". Groups suggestions in the list. */
  label?: string;
  status: "pending" | "accepted" | "rejected";
  createdAt: string;
};

/** New text for an existing text box. */
export type TextSuggestion = ClaudeSuggestionBase & {
  kind: "text";
  pageId: string;
  bubbleId: string;
  /** The text box's text when Claude made the suggestion. If the text changed since, the suggestion is outdated. */
  oldText: string;
  /** One to three new texts to choose from. */
  options: string[];
  /** Accepted only: the option that was used. */
  chosen?: number;
};

export type LayoutBox = { x: number; y: number; width: number; height: number };

/** How a panel looks, apart from its place. */
export type PanelStyle = Pick<Panel, "shape" | "borderWidth" | "borderColor" | "borderRadius" | "gap">;

/** How a text box looks, apart from its place and text. `tailTo`: the page point its tail points at (null: no tail). */
export type TextStyle = Pick<
  Bubble,
  "type" | "direction" | "fontSize" | "fontFamily" | "textColor" | "background" | "borderColor" | "borderWidth"
> & { tailTo: BubbleTail | null };

/** How an image looks, apart from its place. `crop`: the part of the picture to show (null: all of it). */
export type ImageStyle = Pick<ImageItem, "name" | "flipX" | "flipY" | "opacity"> & {
  temporary: boolean;
  fill: true;
  crop: CropConfig | null;
};

/**
 * One change of a layout suggestion. Existing items are named by id; `before` keeps how they looked when Claude
 * made the suggestion, to tell when the user changed them since. Images inside a panel use the panel's coordinates.
 */
export type LayoutChange =
  | ({ op: "add_panel"; panelId: string; rotation?: number; style?: Partial<PanelStyle> } & LayoutBox)
  | { op: "update_panel"; panelId: string; patch: Partial<LayoutBox & { rotation: number } & PanelStyle>; before: LayoutBox & { rotation: number } }
  | { op: "remove_panel"; panelId: string; before: LayoutBox & { rotation: number }; force?: boolean }
  | ({ op: "add_text"; bubbleId: string; text: string; shape: BubbleType; fontSize?: number; tail?: { x: number; y: number }; style?: Partial<TextStyle> } & LayoutBox)
  | {
      op: "update_text";
      bubbleId: string;
      patch: Partial<LayoutBox & { text: string } & TextStyle>;
      before: LayoutBox & { text: string; fontSize?: number };
    }
  | { op: "remove_text"; bubbleId: string; before: LayoutBox & { text: string } }
  | ({ op: "add_placeholder"; imageId: string; name: string; panelId?: string } & LayoutBox)
  | {
      op: "update_image";
      imageId: string;
      panelId?: string;
      patch: Partial<LayoutBox & { rotation: number } & ImageStyle>;
      before: LayoutBox & { rotation: number };
    }
  | { op: "remove_placeholder"; imageId: string; panelId?: string; before: LayoutBox }
  /**
   * A picture from the project folder. `fill`: it covers its panel, and the box is not used.
   * `image` is dropped once the suggestion is accepted or rejected.
   */
  | ({ op: "add_image"; imageId: string; name: string; panelId?: string; image?: PanelImage; fill?: boolean; temporary?: boolean } & LayoutBox)
  /** Swaps a missing asset or a temporary image for a picture from the project folder; place and size stay. */
  | {
      op: "replace_image";
      imageId: string;
      panelId?: string;
      name: string;
      oldName: string;
      image?: PanelImage;
      temporary?: boolean;
      before: LayoutBox;
      force?: boolean;
    }
  /** Splits a panel into a grid. The old panel and the images in it go away. */
  | {
      op: "split_panel";
      panelId: string;
      rows: number;
      cols: number;
      newPanelIds: string[];
      before: LayoutBox & { rotation: number };
      force?: boolean;
    }
  /** Copies a panel with its images. Without a place, the copy lands a little offset. */
  | { op: "duplicate_panel"; panelId: string; newPanelId: string; x?: number; y?: number }
  /** Copies an image into the same list (its panel, or the page). */
  | { op: "duplicate_image"; imageId: string; panelId?: string; newImageId: string; x?: number; y?: number }
  | { op: "order_image"; imageId: string; panelId?: string; to: "front" | "back" | "forward" | "backward" }
  /** Moves an image into a panel, or out onto the page (no `toPanelId`). It keeps its spot unless `box` moves it. */
  | { op: "move_image"; imageId: string; panelId?: string; toPanelId?: string; box?: Partial<LayoutBox>; fill?: boolean }
  /**
   * Removes an image. `force` (here and above): also the user's final art. Only set in Auto mode, where changes are
   * applied right away and never kept as a suggestion.
   */
  | { op: "remove_image"; imageId: string; panelId?: string; name: string; before: LayoutBox; force?: boolean }
  /** Turns the page into a webtoon chapter or back. Always the first change; the others count on the switched page. */
  | { op: "set_chapter"; chapter: boolean }
  /**
   * Chapters: one more path after a panel, starting with the new panel in a free column. When no panel follows yet,
   * `firstPanelId` is the new panel below it, for the first path. `before` (here and below): the panels it led to when
   * set by hand, null when it ran on by itself; left out for panels that come with the suggestion.
   */
  | { op: "split_path"; panelId: string; newPanelId: string; firstPanelId: string; before?: string[] | null }
  /** Chapters: sets which panels a panel leads to (empty: the path ends there). */
  | { op: "set_next"; panelId: string; next: string[]; before?: string[] | null }
  /** Chapters: the panel leads to the one below it again, by itself. */
  | { op: "reset_next"; panelId: string; before?: string[] | null }
  /** Chapters: the choice text for the path that starts with a panel. */
  | { op: "set_choice"; panelId: string; text: string; before?: string };

/** Changes to one page's layout (or a new page), accepted or rejected as a whole. */
export type LayoutSuggestion = ClaudeSuggestionBase & {
  kind: "layout";
  /** The page to change. Left out when the suggestion adds a new page. */
  pageId?: string;
  /** Set when the suggestion adds a page: it goes after `afterPageId` (or at the end when that page is gone). */
  newPage?: { pageId: string; name: string; afterPageId: string; /** The new page is a webtoon chapter. */ chapter?: boolean };
  changes: LayoutChange[];
};

/**
 * A change Claude suggested through the Claude MCP link. Nothing changes until the user accepts it.
 * Decided suggestions stay in the list (until cleared) so Claude can see what the user liked.
 */
export type ClaudeSuggestion = TextSuggestion | LayoutSuggestion;

export type Project = {
  id: string;
  name: string;
  pages: ProjectPage[];
  activePageId: string;
  /** Claude's suggestions, pending and decided. Missing in older projects. */
  suggestions?: ClaudeSuggestion[];
};

export type Selection =
  | {
      kind: "panel";
      id: string;
    }
  | {
      kind: "bubble";
      id: string;
    }
  | {
      /** An image; `panelId` is set when the image is inside a panel, and left out for images on the page. */
      kind: "image";
      id: string;
      panelId?: string;
    };
