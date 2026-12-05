import { LINE_HEIGHT, PREVIEW_PAD, previewShape } from "../parts/values";

interface Props {
  readonly text: string;
  readonly expanded: boolean;
  readonly tone?: "danger";
  readonly label: string;
  readonly onToggle: () => void;
}

export function ValueBlock({ text, expanded, tone, label, onToggle }: Props) {
  const shape = previewShape(text, expanded);
  return (
    <div
      className="preview"
      data-expanded={expanded ? "" : undefined}
      data-tone={tone}
      style={{ height: shape.height }}
      data-no-pan=""
    >
      <div
        className="preview-text"
        data-label={label}
        style={{ height: shape.lines * LINE_HEIGHT + PREVIEW_PAD / 2 }}
      >
        {text}
      </div>
      {shape.overflow ? (
        <button
          type="button"
          className="show-all"
          aria-expanded={expanded}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onToggle();
          }}
        >
          {expanded ? "show less" : "show all"}
        </button>
      ) : null}
    </div>
  );
}
