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
  readonly draft: Draft | null;
  readonly onSelectEdge: (id: string) => void;
}

export function EdgeLayer({
  scene,
  selectedEdge,
  markedEdges,
  draft,
  onSelectEdge,
}: EdgeLayerProps) {
  return (
    <svg className="wires" width={scene.size.width} height={scene.size.height} aria-label="Wires">
      <title>Wires</title>
      {scene.edges.map((edge) => {
        const path = wirePath(edge.from, edge.to);
        const broken = !edge.inner && (markedEdges.has(edge.id) || edge.dangling);
        return (
          <g key={edge.id} data-wire={edge.id}>
            {edge.selectable ? (
              <EdgeHit path={path} onSelect={() => onSelectEdge(edge.id)} />
            ) : null}
            <path
              className="wire"
              d={path}
              data-broken={broken ? "" : undefined}
              data-selected={selectedEdge === edge.id ? "" : undefined}
              data-dangling={edge.dangling ? "" : undefined}
              data-inner={edge.inner ? "" : undefined}
            />
          </g>
        );
      })}
      {draft ? <path className="wire wire-draft" d={wirePath(draft.from, draft.at)} /> : null}
    </svg>
  );
}
