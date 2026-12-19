import { Zones } from "../../../shell/hud/zones";
import { TourPlayer } from "../../../shell/tour/tour-player";

interface AtlasHudProps {
  readonly activeCategoryLabel: string | null;
  readonly tourIndex: number;
  readonly tourTotal: number;
  readonly onStepTour: (delta: 1 | -1) => void;
  readonly onCloseTour: () => void;
}

export function AtlasHud(props: AtlasHudProps) {
  const { activeCategoryLabel, tourIndex, tourTotal, onStepTour, onCloseTour } = props;
  return (
    <Zones
      center={null}
      right={null}
      bottom={
        activeCategoryLabel !== null ? (
          <div className="hud" role="toolbar" aria-label="Tour">
            <TourPlayer
              index={tourIndex}
              total={tourTotal}
              label={activeCategoryLabel}
              onStep={onStepTour}
              onClose={onCloseTour}
            />
          </div>
        ) : null
      }
    />
  );
}
