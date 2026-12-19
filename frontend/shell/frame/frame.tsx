import { type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useMemo } from "react";
import { useEscapeHandler, useEscapeLayer } from "../layers/use-layers";
import type { ShellPackage } from "../package";
import { sectionOfRoute, shortcutRows } from "../sidebar/frame-model";
import { escapes, panelKey } from "../sidebar/panel-state";
import { Rail } from "../sidebar/rail";
import { SidePanel } from "../sidebar/side-panel";
import { usePanel } from "../sidebar/use-panel";
import { ToastHost } from "../ui/toast-host";
import { navigate, useRoute } from "./router";

interface FrameProps {
  readonly packages: readonly ShellPackage[];
  readonly children: ReactNode;
}

const CHROME = "[data-no-pan], .hud-wrap, .panel-slot, [data-slot='toast-region']";

export function Frame({ packages, children }: FrameProps) {
  const panel = usePanel();
  const route = useRoute();
  useEscapeHandler();
  const active = sectionOfRoute(packages, route);
  const activeId = active?.section.id ?? null;
  const settingsPages = useMemo(
    () => packages.flatMap((item) => item.settingsPages ?? []),
    [packages],
  );
  const shortcuts = useMemo(() => shortcutRows(packages), [packages]);

  const openSection = (id: string) => {
    const target = packages.find((item) => item.section.id === id);
    if (!target) return;
    if (panel.clickSection(activeId, id)) navigate(target.routes.home);
  };

  useEscapeLayer("side-panel", escapes(panel.state) ? panel.hide : null);

  useEffect(() => {
    const onKeyDown = (press: KeyboardEvent) => {
      const action = panelKey(press, packages.length);
      if (action === null) return;
      press.preventDefault();
      if (action.kind === "toggle") panel.toggle();
      else {
        const target = packages[action.index];
        if (target) openSection(target.section.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target;
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
    if (target.closest(CHROME) !== null) return;
    panel.hide();
  };

  return (
    <div className="workspace" data-panel={panel.state.open ? "open" : "hidden"}>
      <Rail
        packages={packages}
        activeId={activeId}
        panelOpen={panel.state.open}
        onSection={openSection}
        settingsPages={settingsPages}
        shortcuts={shortcuts}
      />
      <SidePanel
        pkg={active}
        open={panel.state.open}
        pinned={panel.state.pinned}
        onPin={panel.pin}
      />
      <main className="workspace-canvas" onPointerDown={onCanvasPointerDown}>
        {children}
        <ToastHost />
      </main>
    </div>
  );
}
