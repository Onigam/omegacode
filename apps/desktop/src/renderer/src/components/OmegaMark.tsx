import markUrl from "@/assets/omega-mark.svg";

/**
 * The app mark. Drawn as a mask over the current text colour, so the one bundled SVG follows
 * the theme without being inlined a second time.
 */
export function OmegaMark({ size = 24 }: { size?: number }) {
  const mask = `url("${markUrl}") center / contain no-repeat`;
  return (
    <span
      role="img"
      aria-label="Omega Code"
      className="inline-block shrink-0 bg-current"
      style={{ width: size, height: size, mask, WebkitMask: mask }}
    />
  );
}
