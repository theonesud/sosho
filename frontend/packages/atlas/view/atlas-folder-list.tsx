import { useRef, useState } from "react";
import { isPickerKey, moveFocus } from "../model/folder-picker";
import type { AtlasBrowse } from "../model/schema";

interface Props {
  readonly entries: AtlasBrowse["entries"];
  readonly onOpen: (path: string) => void;
  readonly onUp: () => void;
}

export function AtlasFolderList({ entries, onOpen, onUp }: Props) {
  const [focus, setFocus] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const moveTo = (index: number) => {
    setFocus(index);
    listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[index]?.focus();
  };

  const onKeyDown = (press: React.KeyboardEvent) => {
    const { key } = press;
    if (isPickerKey(key)) {
      press.preventDefault();
      moveTo(moveFocus(key, focus, entries.length));
    } else if (key === "Enter") {
      const entry = entries[focus];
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
          tabIndex={index === focus ? 0 : -1}
          className="atlas-folder-row"
          onClick={() => moveTo(index)}
          onKeyDown={onKeyDown}
          onFocus={() => setFocus(index)}
          onDoubleClick={() => onOpen(entry.path)}
        >
          <span className="atlas-folder-name">{entry.name}</span>
          {entry.is_repo ? <span className="atlas-folder-tag">Git project</span> : null}
        </div>
      ))}
    </div>
  );
}
