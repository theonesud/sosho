import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { navigate } from "../../../shell/frame/router";
import { formatTimestamp } from "../../../shell/lib/format-time";
import { useFetch } from "../../../shell/lib/use-fetch";
import { api } from "../api/client";
import { sortVersions } from "../tabs/run-list";

interface Props {
  readonly workflowId: string;
  readonly version: number;
}

export function VersionMenu({ workflowId, version }: Props) {
  const versions = useFetch(() => api.versions(workflowId), `versions:${workflowId}:${version}`);
  const rows = versions.data === null ? [] : sortVersions(versions.data);
  return (
    <Menu
      onAction={(value) =>
        navigate({
          kind: "workflow",
          id: workflowId,
          version: Number(value),
          runId: null,
          node: null,
        })
      }
    >
      <MenuTrigger
        data-slot="button"
        data-variant="ghost"
        className="hud-version-menu"
        aria-label={`Opened version ${version}. Open the version menu`}
      >
        v{version}
      </MenuTrigger>
      <MenuContent>
        {versions.error !== null && rows.length === 0 ? (
          <MenuItem value="" disabled>
            Could not load versions
          </MenuItem>
        ) : null}
        {rows.map((entry) => (
          <MenuItem
            key={entry.version}
            value={String(entry.version)}
            aria-current={entry.version === version ? "true" : undefined}
          >
            {entry.version === version ? "✓ " : ""}v{entry.version}
            {"  "}
            {formatTimestamp(entry.created_at)}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
