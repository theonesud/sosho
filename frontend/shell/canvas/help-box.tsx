import { Button } from "@ui-sdk/react/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import { commandsFor } from "../commands/command";
import { helpFlag, paletteFlag, useFlag } from "../commands/flag";
import { useCommandList } from "../commands/registry";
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

interface HelpBoxProps {
  readonly section: string;
  readonly readOnly?: boolean;
}

export function HelpBox({ section, readOnly = false }: HelpBoxProps) {
  const mac = isMacPlatform();
  const open = useFlag(helpFlag);
  const rows = commandsFor(useCommandList(), section, readOnly).filter(
    (command) => command.keys.length > 0,
  );
  const hint = keyParts("mod+k", mac).join("+");
  return (
    <div className="cv-help" data-no-pan>
      <Popover open={open} onOpenChange={(next) => helpFlag.set(next)}>
        <PopoverTrigger
          render={
            <Button data-variant="ghost" className="cv-help-trigger" aria-label="Shortcuts" />
          }
        >
          ?
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={8} className="cv-help-pop">
          <PopoverTitle>Shortcuts</PopoverTitle>
          <dl className="cv-help-list">
            {rows.map((row) => (
              <div key={row.id} className="cv-help-row">
                <dt>{row.label}</dt>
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
      <Button
        data-variant="ghost"
        className="cv-help-trigger cv-help-commands"
        aria-label="Command box"
        onClick={() => paletteFlag.set(true)}
      >
        Commands <span className="cv-help-hint">{hint}</span>
      </Button>
    </div>
  );
}
