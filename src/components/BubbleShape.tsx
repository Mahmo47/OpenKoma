import Konva from "konva";
import { Shape } from "react-konva";
import { Bubble } from "../types";

type PathContext = Pick<CanvasRenderingContext2D, "moveTo" | "lineTo" | "arcTo" | "ellipse" | "closePath">;

function getCornerRadius(bubble: Bubble) {
  return bubble.type === "rounded" ? 30 : 8;
}

function addBodyPath(context: PathContext, bubble: Bubble) {
  const { width, height } = bubble;
  if (bubble.type === "circle") {
    context.moveTo(width, height / 2);
    context.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    context.closePath();
    return;
  }

  const radius = Math.max(0, Math.min(getCornerRadius(bubble), width / 2, height / 2));
  context.moveTo(radius, 0);
  context.arcTo(width, 0, width, height, radius);
  context.arcTo(width, height, 0, height, radius);
  context.arcTo(0, height, 0, 0, radius);
  context.arcTo(0, 0, width, 0, radius);
  context.closePath();
}

/**
 * The tail is a triangle from the middle of the bubble to the tip.
 * The part inside the bubble is hidden, so it looks like it grows out of the edge, whatever the bubble shape.
 */
function addTailPath(context: PathContext, bubble: Bubble) {
  const tail = bubble.tail;
  if (!tail) {
    return;
  }
  const centerX = bubble.width / 2;
  const centerY = bubble.height / 2;
  const dx = tail.x - centerX;
  const dy = tail.y - centerY;
  const length = Math.hypot(dx, dy);
  if (length < 1) {
    return;
  }
  // Perpendicular to the tail direction, for the two base corners.
  const perpX = (-dy / length) * (tail.width / 2);
  const perpY = (dx / length) * (tail.width / 2);
  context.moveTo(centerX + perpX, centerY + perpY);
  context.lineTo(tail.x, tail.y);
  context.lineTo(centerX - perpX, centerY - perpY);
  context.closePath();
}

function isTransparent(color: string) {
  const normalized = color.replace(/\s+/g, "").toLowerCase();
  return normalized === "transparent" || /^rgba\(.*,0(\.0+)?\)$/.test(normalized);
}

/** Path that covers everything except `addPath`, for clipping strokes to "outside this shape". */
function clipOutside(context: CanvasRenderingContext2D, bubble: Bubble, addPath: (context: PathContext, bubble: Bubble) => void) {
  const far = (bubble.width + bubble.height) * 10 + Math.abs(bubble.tail?.x ?? 0) + Math.abs(bubble.tail?.y ?? 0);
  context.beginPath();
  context.rect(-far, -far, far * 2, far * 2);
  addPath(context, bubble);
  context.clip("evenodd");
}

/** Text box background and border, including the speech bubble tail when there is one. */
export default function BubbleShape({ bubble }: { bubble: Bubble }) {
  return (
    <Shape
      // The size is the bubble body only, so the selection box and resize handles ignore the tail.
      width={bubble.width}
      height={bubble.height}
      sceneFunc={(konvaContext) => {
        const context = (konvaContext as Konva.Context)._context as CanvasRenderingContext2D;
        const hasTail = Boolean(bubble.tail);

        if (!isTransparent(bubble.background)) {
          // Body and tail are filled one after the other: filled as one path, the overlap could cancel out
          // (when the tail's corners run the other way round) and leave a see-through hole.
          context.fillStyle = bubble.background;
          context.beginPath();
          addBodyPath(context, bubble);
          context.fill();
          context.beginPath();
          addTailPath(context, bubble);
          context.fill();
        }

        if (bubble.borderWidth <= 0) {
          return;
        }

        context.lineWidth = bubble.borderWidth;
        context.strokeStyle = bubble.borderColor;
        context.lineJoin = "round";

        // Body border, minus the opening where the tail joins.
        context.save();
        if (hasTail) {
          clipOutside(context, bubble, addTailPath);
        }
        context.beginPath();
        addBodyPath(context, bubble);
        context.stroke();
        context.restore();

        // Tail border, minus the part inside the body.
        if (hasTail) {
          context.save();
          clipOutside(context, bubble, addBodyPath);
          context.beginPath();
          addTailPath(context, bubble);
          context.stroke();
          context.restore();
        }
      }}
      hitFunc={(context, shape) => {
        // Two separate fills, like the drawing above, so the overlap never cancels out.
        context.beginPath();
        addBodyPath(context as unknown as PathContext, bubble);
        context.fillStrokeShape(shape);
        context.beginPath();
        addTailPath(context as unknown as PathContext, bubble);
        context.fillStrokeShape(shape);
      }}
      fill="#000"
    />
  );
}
