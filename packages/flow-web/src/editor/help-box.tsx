import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { isMacPlatform, keyParts } from "./shortcuts";

function Keys({ keys, mac }: { readonly keys: string; readonly mac: boolean }) {
  return (
    <span className="cv-help-keys">
      {keyParts(keys, mac).map((part) => (
        <kbd key={part}>{part}</kbd>
      ))}
    </span>
  );
}

export function HelpBox({ runMode }: { readonly runMode: boolean }) {
  const mac = isMacPlatform();
  return (
    <div className="cv-help" data-no-pan>
      <Popover>
        <PopoverTrigger
          render={
            <Button data-variant="ghost" className="cv-help-trigger" aria-label="Shortcuts" />
          }
        >
          Shortcuts
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={8} className="cv-help-pop">
          <PopoverTitle>Shortcuts</PopoverTitle>
          <dl className="cv-help-list">
            {helpRows(runMode).map((row) => (
              <div key={row.action} className="cv-help-row">
                <dt>{row.action}</dt>
                <dd>
                  {row.keys.map((keys) => (
                    <Keys key={keys} keys={keys} mac={mac} />
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </PopoverContent>
      </Popover>
    </div>
  );
}

interface HelpRow {
  readonly action: string;
  readonly keys: readonly string[];
  readonly run: boolean;
}

const HELP_ROWS: readonly HelpRow[] = [
  { action: "Pan", keys: ["Drag"], run: true },
  { action: "Select or expand a node", keys: ["Click"], run: true },
  { action: "Add to selection", keys: ["shift+Click"], run: false },
  { action: "Box select", keys: ["shift+Drag"], run: false },
  { action: "Select all", keys: ["mod+a"], run: false },
  { action: "Copy", keys: ["mod+c"], run: false },
  { action: "Paste", keys: ["mod+v"], run: false },
  { action: "Duplicate", keys: ["mod+d"], run: false },
  { action: "Delete", keys: ["delete"], run: false },
  { action: "Undo, redo", keys: ["mod+z", "mod+shift+z"], run: false },
  { action: "Collapse or clear", keys: ["escape"], run: true },
  { action: "Connect two dots", keys: ["Drag"], run: false },
  { action: "Add a node from the bar", keys: ["Click"], run: false },
];

export function helpRows(runMode: boolean): readonly HelpRow[] {
  return runMode ? HELP_ROWS.filter((row) => row.run) : HELP_ROWS;
}
