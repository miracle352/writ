// The WRIT wordmark as SVG, so it always spans exactly the width it's given,
// whatever the screen, zoom or font fallback. The viewBox is cut to the ink:
// x from the W's left edge to the T's right edge, y from the cap line to the
// baseline (Archivo 800 at 125% width: ink is 3.348 times the cap height).

const INK_WIDTH = 1000;
const CAP_HEIGHT = 206.1;
const FONT_SIZE = 298.7;

export function Wordmark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox={`0 ${-CAP_HEIGHT} ${INK_WIDTH} ${CAP_HEIGHT}`}
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      <text x="0" y="0" fontSize={FONT_SIZE} textLength={INK_WIDTH} lengthAdjust="spacingAndGlyphs">
        WRIT
      </text>
    </svg>
  );
}

/** Height of the wordmark as a share of its width. */
export const WORDMARK_RATIO = CAP_HEIGHT / INK_WIDTH;
