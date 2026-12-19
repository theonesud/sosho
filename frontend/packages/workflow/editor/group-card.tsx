import { Button } from "@ui-sdk/react/button";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { Icon } from "../../../shell/ui/primitives";
import type { EditApi } from "../parts/editing";

interface Props {
  readonly count: number;
  readonly edit: EditApi;
  readonly onClose: () => void;
}

export function GroupCard({ count, edit, onClose }: Props) {
  return (
    <FloatingPanel
      label="Selected nodes"
      badge={<span className="panel-type-badge">Selection</span>}
      title={<span className="panel-title-text">{count} nodes selected</span>}
      onClose={onClose}
    >
      <div className="group-card-actions">
        <Button data-variant="secondary" onClick={() => edit.duplicate()}>
          <Icon name="duplicate" size={14} />
          Duplicate
        </Button>
        <Button data-variant="secondary" onClick={() => void edit.copy()}>
          <Icon name="copy" size={14} />
          Copy
        </Button>
        <Button data-variant="secondary" disabled={!edit.canTidy} onClick={edit.tidy}>
          Tidy layout
        </Button>
        <Button data-variant="danger" disabled={!edit.canDelete} onClick={edit.deleteSelected}>
          <Icon name="trash" size={14} />
          Delete
        </Button>
      </div>
    </FloatingPanel>
  );
}
