import { Button } from "@ui-sdk/react/button";
import { type PointerEvent as ReactPointerEvent, type RefObject, useMemo } from "react";
import { Hint, IconTip } from "../ui/primitives";
import type { Camera } from "./camera";
import {
  clampPoint,
  minimapRects,
  padRect,
  rectsPath,
  unionRect,
  viewportRect,
} from "./minimap-geometry";
import { useMinimap } from "./minimap-pref";
import type { Scene } from "./scene";

interface CameraControlsProps {
  readonly camera: Camera;
  readonly scene: Scene;
  readonly frame: RefObject<HTMLElement | null>;
}

const MINIMAP_PAD = 0.08;

function Minimap({ camera, scene, frame }: CameraControlsProps) {
  const size = {
    width: frame.current?.clientWidth ?? 0,
    height: frame.current?.clientHeight ?? 0,
  };
  const viewport = viewportRect(camera.view, size);
  const box = padRect(unionRect(scene.bounds, viewport), MINIMAP_PAD);
  const nodes = useMemo(
    () =>
      rectsPath(
        minimapRects(
          [...scene.nodes.values()].map((node) => node.rect),
          scene.bounds,
        ),
      ),
    [scene.nodes, scene.bounds],
  );
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    const svg = event.currentTarget;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    camera.panTo(clampPoint({ x: at.x, y: at.y }, box));
  };
  return (
    <svg
      className="cv-minimap float"
      data-no-pan=""
      role="img"
      aria-label="Minimap"
      viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
      }}
    >
      <path className="cv-minimap-nodes" d={nodes} />
      <rect
        className="cv-minimap-view"
        x={viewport.x}
        y={viewport.y}
        width={viewport.width}
        height={viewport.height}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function CameraControls(props: CameraControlsProps) {
  const { camera } = props;
  const [minimap, setMinimap] = useMinimap();
  const percent = Math.round(camera.view.k * 100);
  return (
    <div className="cv-camera" data-no-pan="">
      {minimap ? <Minimap {...props} /> : null}
      <div className="cv-zoom" role="toolbar" aria-label="Camera">
        <IconTip icon="minus" label="Zoom out" side="top" onClick={camera.zoomOut} />
        <Hint
          label="Reset to 100%"
          side="top"
          render={
            <Button
              data-variant="ghost"
              className="cv-zoom-level"
              aria-label={`Zoom ${percent}%, reset to 100%`}
              onClick={camera.resetZoom}
            />
          }
        >
          {percent}%
        </Hint>
        <IconTip icon="plus" label="Zoom in" side="top" onClick={camera.zoomIn} />
        <IconTip icon="fit" label="Fit graph" side="top" onClick={camera.fit} />
        <IconTip
          icon="map"
          label={minimap ? "Hide minimap" : "Show minimap"}
          side="top"
          pressed={minimap}
          onClick={() => setMinimap(!minimap)}
        />
      </div>
    </div>
  );
}
