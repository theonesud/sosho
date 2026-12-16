import { useEffect, useMemo, useState } from "react";
import { navigate, useRoute } from "../../../shell/frame/router";
import { BUSINESS_GROUPS } from "../model/business-copy";
import { isAtlasRoute } from "../model/route";
import { countTourStopsByCategory, formatTourPromptForAgent } from "../model/tour";
import { useAtlas } from "./atlas-context";

export function AtlasPane({ active }: { readonly active: boolean }) {
  const route = useRoute();
  const atlasRoute = isAtlasRoute(route) ? route : null;
  const { state, activeCategory, selectCategory } = useAtlas();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (active && !atlasRoute) {
      navigate({ kind: "atlas", node: null });
    }
  }, [active, atlasRoute]);

  const snapshot = state.kind === "ready" ? state.snapshot : null;
  const counts = useMemo(() => (snapshot ? countTourStopsByCategory(snapshot) : null), [snapshot]);
  const promptText = useMemo(
    () => (snapshot ? formatTourPromptForAgent(snapshot, activeCategory) : ""),
    [snapshot, activeCategory],
  );

  if (!active) return null;

  const handleCopy = () => {
    if (!promptText) return;
    void navigator.clipboard?.writeText(promptText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="atlas-pane">
      {counts ? (
        <>
          <div className="atlas-view-list">
            {BUSINESS_GROUPS.map((group) => {
              const count = counts[group.key];
              const isActive = activeCategory === group.key;
              return (
                <button
                  key={group.key}
                  type="button"
                  className="atlas-nav-row"
                  aria-pressed={isActive}
                  data-active={isActive ? "" : undefined}
                  onClick={() => selectCategory(group.key)}
                >
                  <span className="atlas-unit-name">{group.title}</span>
                  <span
                    className="atlas-badge-count"
                    data-tone={count > 0 ? group.tone : undefined}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="atlas-sidebar-copy"
            data-copied={copied ? "" : undefined}
            onClick={handleCopy}
          >
            {copied ? "Copied prompt" : "Copy prompt"}
          </button>
        </>
      ) : null}
    </div>
  );
}
