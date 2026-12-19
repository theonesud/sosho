import type { ReactNode } from "react";
import { useEscapeLayer } from "../layers/use-layers";
import { IconTip } from "../ui/primitives";
import { stepCount } from "./tour-model";

interface Props {
  readonly index: number;
  readonly total: number;
  readonly label?: ReactNode;
  readonly onStep: (delta: 1 | -1) => void;
  readonly onClose: () => void;
}

export function TourPlayer({ index, total, label, onStep, onClose }: Props) {
  useEscapeLayer("tour", onClose);
  const empty = total <= 0;
  return (
    <>
      <IconTip icon="chevronLeft" label="Previous" disabled={empty} onClick={() => onStep(-1)} />
      <span className="tour-count" role="status" aria-label="Tour step">
        {stepCount(index, total)}
        {label ? <span className="tour-label"> · {label}</span> : null}
      </span>
      <IconTip icon="chevronRight" label="Next" disabled={empty} onClick={() => onStep(1)} />
      <IconTip icon="x" label="Close tour" onClick={onClose} />
    </>
  );
}
