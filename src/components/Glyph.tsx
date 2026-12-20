type GlyphProps = {
  direction?: "left" | "right";
  className?: string;
};

/** 纯线条图标：图片页里除了照片，不再出现任何文字字形。 */
export function ArrowGlyph({ direction = "left", className }: GlyphProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === "left" ? (
        <>
          <path d="M14.5 5.5 8 12l6.5 6.5" />
          <path d="M8 12h11" />
        </>
      ) : (
        <>
          <path d="M9.5 5.5 16 12l-6.5 6.5" />
          <path d="M5 12h11" />
        </>
      )}
    </svg>
  );
}

export function CloseGlyph() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="m6 6 12 12" />
      <path d="M18 6 6 18" />
    </svg>
  );
}