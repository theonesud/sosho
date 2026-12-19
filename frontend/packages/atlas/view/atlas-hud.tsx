import { Button } from "@ui-sdk/react/button";
import { TopBar, Zones } from "../../../shell/hud/zones";
import { TourPlayer } from "../../../shell/tour/tour-player";

interface AtlasHudProps {
  readonly repoName: string;
  readonly activeCategoryLabel: string | null;
  readonly activeOverviewLabel?: string | null | undefined;
  readonly activeOverviewCount?: number | null | undefined;
  readonly tourIndex: number;
  readonly tourTotal: number;
  readonly onStepTour: (delta: 1 | -1) => void;
  readonly onCloseTour: () => void;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly highlightedCount: number | null;
  readonly switchingCommit: boolean;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly activeCommitLabel: string | null;
  readonly onSelectLatest: () => void;
}

export function AtlasHud(props: AtlasHudProps) {
  const {
    repoName,
    activeCategoryLabel,
    activeOverviewLabel,
    activeOverviewCount,
    tourIndex,
    tourTotal,
    onStepTour,
    onCloseTour,
    errorCount,
    warningCount,
    highlightedCount,
    switchingCommit,
    refreshing,
    onRefresh,
    activeCommitLabel,
    onSelectLatest,
  } = props;

  return (
    <Zones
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
      center={
        <TopBar label="Atlas">
          <span className="atlas-hud-repo">{repoName}</span>
          <span className="hud-sep" aria-hidden="true" />
          {activeOverviewLabel ? (
            <span className="atlas-hud-stats">
              {activeOverviewCount ?? highlightedCount ?? 0}{" "}
              {(activeOverviewCount ?? highlightedCount ?? 0) === 1 ? "issue" : "issues"} ·{" "}
              {activeOverviewLabel}
            </span>
          ) : highlightedCount !== null ? (
            <span className="atlas-hud-stats">
              {highlightedCount} {highlightedCount === 1 ? "match" : "matches"}
            </span>
          ) : errorCount === 0 && warningCount === 0 ? (
            <span className="atlas-pill" data-tone="ok">
              Healthy
            </span>
          ) : (
            <div className="atlas-hud-counts">
              <span className="atlas-badge-count" data-tone="danger">
                {errorCount} {errorCount === 1 ? "error" : "errors"}
              </span>
              <span className="atlas-badge-count" data-tone="warning">
                {warningCount} {warningCount === 1 ? "warning" : "warnings"}
              </span>
            </div>
          )}
          {switchingCommit ? (
            <span className="atlas-pill" data-tone="info">
              Loading...
            </span>
          ) : null}
          {activeCommitLabel !== null ? (
            <div className="atlas-hud-group">
              <span className="atlas-pill" data-tone="info">
                {activeCommitLabel}
              </span>
              <Button
                type="button"
                data-variant="ghost"
                className="atlas-hud-btn"
                onClick={onSelectLatest}
              >
                Latest
              </Button>
            </div>
          ) : null}
        </TopBar>
      }
      right={
        <div className="hud" role="toolbar" aria-label="Atlas actions">
          <Button
            type="button"
            data-variant="ghost"
            className="atlas-hud-btn"
            disabled={refreshing}
            onClick={onRefresh}
          >
            {refreshing ? "Scanning..." : "Refresh"}
          </Button>
        </div>
      }
    />
  );
}
