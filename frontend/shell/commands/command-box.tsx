import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@ui-sdk/react/command";
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog";
import { Fragment } from "react";
import { isMacPlatform, keyParts } from "../lib/keys";
import { type CommandView, groupItems, paletteCommands } from "./command";
import { helpFlag, paletteFlag, useFlag } from "./flag";
import { registry, useCommandList, usePaletteItems } from "./registry";
import "../styles/command-box.css";

function Keys({ spec }: { readonly spec: string }) {
  const mac = isMacPlatform();
  return (
    <span className="cmd-keys">
      {keyParts(spec, mac).map((part) => (
        <kbd key={part}>{part}</kbd>
      ))}
    </span>
  );
}

export function CommandBox({ section }: { readonly section: string | null }) {
  const open = useFlag(paletteFlag);
  const all = useCommandList();
  const items = usePaletteItems();
  const commands = paletteCommands(all, section);
  const groups = groupItems(items);
  const close = () => paletteFlag.set(false);
  const act = (value: string) => {
    const [kind, ...rest] = value.split(":");
    const id = rest.join(":");
    close();
    if (kind === "cmd") {
      if (id === "help.open") helpFlag.set(true);
      else registry.run(id);
      return;
    }
    items.find((item) => item.id === id)?.run();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => paletteFlag.set(next)}>
      <DialogBackdrop />
      <DialogContent
        className="cmd-dialog"
        onKeyDownCapture={(event) => {
          if (event["key"] !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        <DialogTitle>Command box</DialogTitle>
        <Command onAction={act}>
          <CommandInput
            aria-label="Search commands, workflows, runs and repositories"
            placeholder="Search commands, workflows, runs, repositories"
          />
          <CommandEmpty>Nothing found.</CommandEmpty>
          <CommandList>
            <CommandGroup>
              <CommandGroupLabel>Commands</CommandGroupLabel>
              {commands.map((command: CommandView) => (
                <CommandItem key={command.id} value={`cmd:${command.id}`}>
                  <span className="cmd-label">{command.label}</span>
                  {command.keys[0] ? <Keys spec={command.keys[0]} /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
            {groups.map(({ group, items: list }) => (
              <Fragment key={group}>
                <CommandSeparator />
                <CommandGroup>
                  <CommandGroupLabel>{group}</CommandGroupLabel>
                  {list.map((item) => (
                    <CommandItem key={item.id} value={`item:${item.id}`}>
                      <span className="cmd-label">{item.label}</span>
                      {item.hint ? <span className="cmd-hint">{item.hint}</span> : null}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </Fragment>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
