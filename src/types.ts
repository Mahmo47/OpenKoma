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

export type ProjectPage = {
  id: string;
  name: string;
  canvas: CanvasConfig;
  panels: Panel[];
  /** Images placed freely on the page (not inside a panel), bottom to top. Drawn above panels and below text. */
  images: ImageItem[];
  bubbles: Bubble[];
};

/**
 * A change Claude suggested through the Claude MCP link. Nothing changes until the user accepts it.
 * Decided suggestions stay in the list (until cleared) so Claude can see what the user liked.
 */
export type ClaudeSuggestion = {
  id: string;
  kind: "text";
  pageId: string;
  bubbleId: string;
  /** The text box's text when Claude made the suggestion. If the text changed since, the suggestion is outdated. */
  oldText: string;
  /** One to three new texts to choose from. */
  options: string[];
  reason: string;
  /** What the user asked Claude for, for example "Funnier dialogue". Groups suggestions in the list. */
  label?: string;
  status: "pending" | "accepted" | "rejected";
  /** Accepted only: the option that was used. */
  chosen?: number;
  createdAt: string;
};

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
