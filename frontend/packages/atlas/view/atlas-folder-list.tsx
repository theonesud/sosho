import { useRef, useState } from "react";
import { isPickerKey, moveFocus } from "../model/folder-picker";
import type { AtlasBrowse } from "../model/schema";

interface Props {
  readonly entries: AtlasBrowse["entries"];
  readonly onOpen: (path: string) => void;
  readonly onUp: () => void;
  readonly onSelect: (path: string) => void;
}

export function AtlasFolderList({ entries, onOpen, onUp, onSelect }: Props) {
  const [focus, setFocus] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const select = (index: number) => {
    setFocus(index);
    const entry = entries[index];
    if (entry) onSelect(entry.path);
  };

  const moveTo = (index: number) => {
    select(index);
    listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[index]?.focus();
  };

  const onKeyDown = (press: React.KeyboardEvent) => {
    const { key } = press;
    if (isPickerKey(key)) {
      press.preventDefault();
      moveTo(moveFocus(key, focus ?? 0, entries.length));
    } else if (key === "Enter") {
      const entry = entries[focus ?? 0];
      if (entry) {
        press.preventDefault();
        onOpen(entry.path);
      }
    } else if (key === "ArrowLeft" || key === "Backspace") {
      press.preventDefault();
      onUp();
    }
  };

  return (
    <div ref={listRef} className="atlas-folder-list" role="listbox" aria-label="Folders">
      {entries.map((entry, index) => (
        <div
          key={entry.path}
          role="option"
          aria-selected={index === focus}
          tabIndex={index === (focus ?? 0) ? 0 : -1}
          className="atlas-folder-row"
          onClick={() => moveTo(index)}
          onKeyDown={onKeyDown}
          onFocus={() => select(index)}
          onDoubleClick={() => onOpen(entry.path)}
        >
          <span className="atlas-folder-name">{entry.name}</span>
          {entry.is_repo ? <span className="atlas-folder-tag">Git project</span> : null}
        </div>
      ))}
    </div>
  );
}
