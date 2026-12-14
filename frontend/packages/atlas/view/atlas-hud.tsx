import { Button } from "@ui-sdk/react/button";
import { Hud } from "../../../shell/hud/hud";

interface AtlasHudProps {
  readonly showAllProblemLinks: boolean;
  readonly onShowAllProblemLinksChange: (value: boolean) => void;
  readonly hideTests: boolean;
  readonly onHideTestsChange: (value: boolean) => void;
  readonly onRefresh: () => void;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly highlightedCount: number | null;
}

const NOOP_RENAME = async () => null;

export function AtlasHud(props: AtlasHudProps) {
  const {
    showAllProblemLinks,
    onShowAllProblemLinksChange,
    hideTests,
    onHideTestsChange,
    onRefresh,
    errorCount,
    warningCount,
    highlightedCount,
  } = props;

  return (
    <Hud
      label="Atlas"
      name="Atlas"
      version={null}
      dirty={false}
      readOnlyName
      onRename={NOOP_RENAME}
      lead={null}
      tools={
        <div className="atlas-hud-group">
          <Button
            type="button"
            className="atlas-hud-btn"
            aria-pressed={showAllProblemLinks}
            data-active={showAllProblemLinks ? "" : undefined}
            onClick={() => onShowAllProblemLinksChange(!showAllProblemLinks)}
          >
            Show all problem links
          </Button>
          <Button
            type="button"
            className="atlas-hud-btn"
            aria-pressed={hideTests}
            data-active={hideTests ? "" : undefined}
            onClick={() => onHideTestsChange(!hideTests)}
          >
            Hide tests
          </Button>
          <Button type="button" className="atlas-hud-btn" onClick={onRefresh}>
            Refresh
          </Button>
        </div>
      }
      actions={
        highlightedCount !== null ? (
          <span className="atlas-hud-stats">
            {highlightedCount} {highlightedCount === 1 ? "match" : "matches"}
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
        )
      }
    />
  );
}
