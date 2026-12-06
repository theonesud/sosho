import { type Point, type Scene, wirePath } from "./scene";

function EdgeHit({ path, onSelect }: { readonly path: string; readonly onSelect: () => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG path cannot be a button element
    <path
      className="wire-hit"
      d={path}
      role="button"
      tabIndex={0}
      aria-label="Select wire"
      onKeyDown={(event) => {
        if (event.key === "Enter") onSelect();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    />
  );
}

export interface Draft {
  readonly from: Point;
  readonly at: Point;
}

interface EdgeLayerProps {
  readonly scene: Scene;
  readonly selectedEdge: string | null;
  readonly markedEdges: ReadonlySet<string>;
  readonly hiddenEdge: string | null;
  readonly replacedEdge: string | null;
  readonly onSelectEdge: (id: string) => void;
}

export function EdgeLayer({
  scene,
  selectedEdge,
  markedEdges,
  hiddenEdge,
  replacedEdge,
  onSelectEdge,
}: EdgeLayerProps) {
  return (
    <svg
      className="wires"
      width={scene.bounds.width}
      height={scene.bounds.height}
      aria-label="Wires"
    >
      <title>Wires</title>
      <defs>
        <marker
          id="wire-arrow"
          viewBox="0 0 14 8"
          refX="12.5"
          refY="4"
          markerWidth="11"
          markerHeight="6"
          orient="auto"
        >
          <path
            d="M1.5 1.5L6.5 4L1.5 6.5"
            fill="none"
            stroke="context-stroke"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
      {scene.edges.map((edge) => {
        if (edge.id === hiddenEdge) return null;
        const path = wirePath(edge.from, edge.to, edge);
        const broken = !edge.inner && (markedEdges.has(edge.id) || edge.dangling);
        return (
          <g key={edge.id} className="wire-group" data-wire={edge.id}>
            {edge.selectable ? (
              <EdgeHit path={path} onSelect={() => onSelectEdge(edge.id)} />
            ) : null}
            <path
              className="wire"
              d={path}
              markerEnd="url(#wire-arrow)"
              data-broken={broken ? "" : undefined}
              data-selected={selectedEdge === edge.id ? "" : undefined}
              data-dangling={edge.dangling ? "" : undefined}
              data-inner={edge.inner ? "" : undefined}
              data-replaced={replacedEdge === edge.id ? "" : undefined}
            />
          </g>
        );
      })}
    </svg>
  );
}

export function DraftLayer({
  scene,
  draft,
}: {
  readonly scene: Scene;
  readonly draft: Draft | null;
}) {
  return (
    <svg
      className="wires"
      width={scene.bounds.width}
      height={scene.bounds.height}
      aria-hidden="true"
    >
      {draft ? <path className="wire wire-draft" d={wirePath(draft.from, draft.at)} /> : null}
    </svg>
  );
}
