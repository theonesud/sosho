import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { isMacPlatform, keyParts } from "../lib/keys";

function Keys({ keys, mac }: { readonly keys: string; readonly mac: boolean }) {
  return (
    <span className="cv-help-keys">
      {keyParts(keys, mac).map((part, index) => (
        <span key={part} className="cv-help-part">
          {index > 0 ? <span aria-hidden="true">+</span> : null}
          <kbd>{part}</kbd>
        </span>
      ))}
    </span>
  );
}

export interface HelpRow {
  readonly action: string;
  readonly keys: readonly string[];
}

export function HelpBox({ rows }: { readonly rows: readonly HelpRow[] }) {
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
            {rows.map((row) => (
              <div key={row.action} className="cv-help-row">
                <dt>{row.action}</dt>
                <dd>
                  {row.keys.map((keys, index) => (
                    <span key={keys} className="cv-help-alt">
                      <Keys keys={keys} mac={mac} />
                      {index < row.keys.length - 1 ? <span aria-hidden="true">,</span> : null}
                    </span>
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
