import { type ReactNode, useEffect, useMemo } from "react";
import { packages } from "./packages";
import { registry } from "./shell/commands/registry";
import { allCommands } from "./shell/commands/shell-commands";
import { Frame } from "./shell/frame/frame";
import { GuardContext, LeaveDialog } from "./shell/frame/leave-dialog";
import { createGuard, unloadBlocked } from "./shell/frame/nav-guard";
import { NotFound } from "./shell/frame/not-found";
import { installGuard, setRouteCodecs, useRoute } from "./shell/frame/router";
import { ToastProvider } from "./shell/lib/toast";
import type { RouteBase } from "./shell/package";

const codecs = packages.map((item) => item.routes);
setRouteCodecs(codecs);
registry.setCommands(allCommands(packages));
const screens = packages.flatMap((item) => item.screens);
const providers = packages.flatMap((item) =>
  item.Provider ? [{ id: item.id, Provider: item.Provider }] : [],
);

function Providers({ children }: { readonly children: ReactNode }) {
  return providers.reduceRight(
    (inner, { id, Provider }) => <Provider key={id}>{inner}</Provider>,
    children,
  );
}

function useUnloadGuard() {
  const guard = useMemo(createGuard, []);
  useEffect(() => {
    const release = installGuard(guard);
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!unloadBlocked(guard)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      release();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [guard]);
  return guard;
}

function Body({ route }: { readonly route: RouteBase }) {
  const screen = screens.find((item) => item.matches(route));
  const home = codecs[0];
  if (home === undefined) return null;
  if (screen === undefined) return <NotFound routes={home} />;
  return (
    <ToastProvider>
      <Providers>
        <Frame packages={packages}>
          <screen.Screen route={route} />
        </Frame>
      </Providers>
    </ToastProvider>
  );
}

export function App() {
  const route = useRoute();
  const guard = useUnloadGuard();
  return (
    <GuardContext.Provider value={guard}>
      <Body route={route} />
      <LeaveDialog guard={guard} />
    </GuardContext.Provider>
  );
}
