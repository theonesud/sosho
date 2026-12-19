import type { ReactNode } from "react";

interface BarProps {
  readonly label: string;
  readonly children: ReactNode;
}

export function TopBar({ label, children }: BarProps) {
  return (
    <div className="hud" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

interface ZonesProps {
  readonly center: ReactNode;
  readonly right: ReactNode;
  readonly problems?: ReactNode;
  readonly bottom?: ReactNode;
}

export function Zones({ center, right, problems, bottom }: ZonesProps) {
  return (
    <>
      <div className="zone-top">
        <div className="hud-wrap">{center}</div>
        <div className="zone-right" data-no-pan="">
          {right}
        </div>
      </div>
      <div className="zone-problems" data-no-pan="">
        {problems}
      </div>
      {bottom ? (
        <div className="zone-bottom" data-no-pan="">
          {bottom}
        </div>
      ) : null}
    </>
  );
}
