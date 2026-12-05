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
};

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
  image?: PanelImage;
  imageLayers?: PanelImageLayer[];
  /** Visible label shown in the panel while it has no image, or when its image file is missing. */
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
  bubbles: Bubble[];
};

export type Project = {
  id: string;
  name: string;
  pages: ProjectPage[];
  activePageId: string;
};

export type Selection =
  | {
      kind: "panel";
      id: string;
    }
  | {
      kind: "bubble";
      id: string;
    };
