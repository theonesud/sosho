import { type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useMemo } from "react";
import { isTextTarget } from "../canvas/camera-input";
import { commandKeyMatch } from "../commands/command";
import { CommandBox } from "../commands/command-box";
import { helpFlag, paletteFlag } from "../commands/flag";
import { registry, useCommandList, useRunners } from "../commands/registry";
import { useEscapeHandler, useEscapeLayer } from "../layers/use-layers";
import type { ShellPackage } from "../package";
import { sectionOfRoute, settingRows } from "../sidebar/frame-model";
import { escapes } from "../sidebar/panel-state";
import { Rail } from "../sidebar/rail";
import { SidePanel } from "../sidebar/side-panel";
import { usePanel } from "../sidebar/use-panel";
import { ToastHost } from "../ui/toast-host";
import { ClickGlow } from "./click-glow";
import { routeMemory } from "./last-route";
import { navigate, useRoute } from "./router";

interface FrameProps {
  readonly packages: readonly ShellPackage[];
  readonly children: ReactNode;
}

const CHROME = "[data-no-pan], .hud-wrap, [data-slot='toast-region']";

export function Frame({ packages, children }: FrameProps) {
  const panel = usePanel();
  const route = useRoute();
  useEscapeHandler();
  const active = sectionOfRoute(packages, route);
  const activeId = active?.section.id ?? null;
  const commands = useCommandList();
  const settingsPages = useMemo(
    () => packages.flatMap((item) => item.settingsPages ?? []),
    [packages],
  );
  const shortcuts = useMemo(() => settingRows(commands), [commands]);

  useEffect(() => {
    if (active) routeMemory.remember(active.section.id, route, active.routes.home);
  }, [active, route]);

  const openSection = (id: string) => {
    const target = packages.find((item) => item.section.id === id);
    if (!target) return;
    if (panel.clickSection(activeId, id)) {
      navigate(routeMemory.recall(id) ?? target.routes.home);
    }
  };

  useRunners({
    "palette.open": { run: () => paletteFlag.toggle() },
    "help.open": { run: () => helpFlag.set(true) },
    "panel.toggle": { run: panel.toggle },
    ...Object.fromEntries(
      packages.map((item) => [
        `section.open.${item.section.id}`,
        { run: () => openSection(item.section.id) },
      ]),
    ),
  });

  useEscapeLayer("side-panel", escapes(panel.state) ? panel.hide : null);

  useEffect(() => {
    const onKeyDown = (press: KeyboardEvent) => {
      const plain = !(press.ctrlKey || press.metaKey || press.altKey);
      if (plain && isTextTarget(press.target)) return;
      const hit = registry
        .list()
        .find(
          (command) =>
            command.owner === "shell" && command.runner !== null && commandKeyMatch(command, press),
        );
      if (!hit) return;
      press.preventDefault();
      registry.run(hit.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (target.closest(CHROME) !== null) return;
    panel.hide();
  };

  return (
    <div className="workspace" data-panel={panel.state.open ? "open" : "hidden"}>
      <div className="workspace-stage" aria-hidden="true" />
      <Rail
        packages={packages}
        activeId={activeId}
        panelOpen={panel.state.open}
        onSection={openSection}
        onShow={panel.show}
        onLeave={panel.leave}
        settingsPages={settingsPages}
        shortcuts={shortcuts}
      />
      <SidePanel
        pkg={active}
        open={panel.state.open}
        pinned={panel.state.pinned}
        onPin={panel.pin}
        onEnter={panel.keep}
        onLeave={panel.leave}
      />
      <main className="workspace-canvas" onPointerDown={onCanvasPointerDown}>
        <ClickGlow />
        {children}
        <ToastHost />
      </main>
      {packages.map((item) => (item.PaletteSource ? <item.PaletteSource key={item.id} /> : null))}
      <CommandBox section={activeId} />
    </div>
  );
}
