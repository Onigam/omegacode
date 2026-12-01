import { type PointerEvent, useRef } from "react";

interface ResizeHandleProps {
  label: string;
  /** Which side of the handle the resized panel is on. */
  panel: "left" | "right";
  width: number;
  min: number;
  max: number;
  onResize: (width: number) => void;
}

const KEY_STEP = 16;

/** A 6px hit area over a panel's 1px edge. Drag it, or focus it and use the arrow keys. */
export function ResizeHandle({ label, panel, width, min, max, onResize }: ResizeHandleProps) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  const direction = panel === "left" ? 1 : -1;

  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    onResize(clamp(drag.current.startWidth + direction * (event.clientX - drag.current.startX)));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a draggable splitter; <hr> cannot take focus or pointer capture.
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(event) => {
        drag.current = { startX: event.clientX, startWidth: width };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        drag.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        onResize(clamp(width + direction * (event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP)));
      }}
      className="no-drag relative z-(--z-panel) -mx-[3px] w-[6px] shrink-0 cursor-col-resize focus-visible:outline-offset-0"
    />
  );
}
