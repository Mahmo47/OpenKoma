import { Group, Shape, Text } from "react-konva";
import useImage from "use-image";
import { Panel } from "../types";
import { drawPanelPath } from "../lib/panelRender";
import { isUnresolvedImageRef } from "../lib/store";

const HATCH_SPACING = 28;

type PlaceholderStyle = {
  fill: string;
  hatch: string;
  text: string;
};

const EMPTY_STYLE: PlaceholderStyle = {
  fill: "#e2e8f0",
  hatch: "rgba(71, 85, 105, 0.18)",
  text: "#334155"
};

const MISSING_STYLE: PlaceholderStyle = {
  fill: "#fee2e2",
  hatch: "rgba(185, 28, 28, 0.18)",
  text: "#991b1b"
};

function getFileName(ref: string): string {
  if (ref.startsWith("blob:") || ref.startsWith("data:")) {
    return "";
  }
  const parts = ref.split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}

/**
 * Loads a panel's base image and reports whether its file is missing
 * (a project file that was not found on load, or a URL that failed to load).
 */
export function usePanelBaseImage(panel: Pick<Panel, "image">) {
  const ref = panel.image?.original ?? "";
  const unresolved = isUnresolvedImageRef(ref);
  const [image, status] = useImage(unresolved ? "" : ref, "anonymous");
  const missing = Boolean(panel.image) && (unresolved || status === "failed");
  return {
    image: missing ? undefined : image,
    missing
  };
}

/** Text to show in place of the panel's image, or null when nothing should be drawn. */
export function getPanelPlaceholderText(panel: Pick<Panel, "image" | "placeholder">, missing: boolean): string | null {
  const label = panel.placeholder?.trim() ?? "";
  if (missing) {
    const fileName = getFileName(panel.image?.original ?? "");
    const detail = fileName ? `Image missing: ${fileName}` : "Image missing";
    return label ? `${label}\n(${detail})` : detail;
  }
  if (!panel.image && label) {
    return label;
  }
  return null;
}

/** A hatched box with a visible label, drawn inside the panel shape where the image would go. */
export function PanelPlaceholder({ panel, text, missing }: { panel: Panel; text: string; missing: boolean }) {
  const style = missing ? MISSING_STYLE : EMPTY_STYLE;
  const padding = Math.max(8, Math.min(panel.width, panel.height) * 0.08);
  const fontSize = Math.round(Math.min(120, Math.max(18, Math.min(panel.width, panel.height) * 0.09)));

  return (
    <Group
      clipFunc={(context) => {
        context.beginPath();
        drawPanelPath(context, panel, panel.gap);
        context.closePath();
      }}
      listening={false}
    >
      <Shape
        listening={false}
        sceneFunc={(context) => {
          const extent = panel.width + panel.height;
          context.beginPath();
          context.rect(-extent, -extent, extent * 3, extent * 3);
          context.fillStyle = style.fill;
          context.fill();

          context.beginPath();
          // 45-degree lines; the offsets cover the whole panel plus skewed corners that reach outside it.
          const reach = panel.width + panel.height;
          for (let offset = -reach; offset < reach; offset += HATCH_SPACING) {
            context.moveTo(offset - reach, -reach);
            context.lineTo(offset + reach, reach);
          }
          context.strokeStyle = style.hatch;
          context.lineWidth = 3;
          context.stroke();
        }}
      />
      <Text
        x={padding}
        y={padding}
        width={Math.max(10, panel.width - padding * 2)}
        height={Math.max(10, panel.height - padding * 2)}
        text={text}
        align="center"
        verticalAlign="middle"
        fontSize={fontSize}
        fontStyle="bold"
        fontFamily='"Noto Sans SC", "Segoe UI", sans-serif'
        fill={style.text}
        lineHeight={1.25}
        wrap="word"
        ellipsis
        listening={false}
      />
    </Group>
  );
}
