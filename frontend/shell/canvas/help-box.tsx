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
  readonly group: string;
  readonly action: string;
  readonly keys: readonly string[];
}

export function groupRows(
  rows: readonly HelpRow[],
): readonly (readonly [string, readonly HelpRow[]])[] {
  const groups = new Map<string, HelpRow[]>();
  for (const row of rows) groups.set(row.group, [...(groups.get(row.group) ?? []), row]);
  return [...groups];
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
          {groupRows(rows).map(([group, items]) => (
            <section key={group} className="cv-help-group" aria-label={group}>
              <h3 className="cv-help-heading">{group}</h3>
              <dl className="cv-help-list">
                {items.map((row) => (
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
            </section>
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
