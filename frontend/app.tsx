import { type ReactNode, useEffect, useMemo } from "react";
import { packages } from "./packages";
import { Frame } from "./shell/frame/frame";
import { GuardContext, LeaveDialog } from "./shell/frame/leave-dialog";
import { createGuard, unloadBlocked } from "./shell/frame/nav-guard";
import { NotFound } from "./shell/frame/not-found";
import { installGuard, setRouteCodecs, useRoute } from "./shell/frame/router";
import { ShellProvider } from "./shell/frame/shell-context";
import type { RouteBase } from "./shell/package";

const codecs = packages.map((item) => item.routes);
setRouteCodecs(codecs);
const tabs = packages.flatMap((item) => item.tabs);
const screens = packages.flatMap((item) => item.screens);
const providers = packages.flatMap((item) =>
  item.Provider ? [{ id: item.id, Provider: item.Provider }] : [],
);
const Footer = packages.find((item) => item.Footer)?.Footer ?? null;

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
    <ShellProvider>
      <Providers>
        <Frame tabs={tabs} Footer={Footer}>
          <screen.Screen route={route} />
        </Frame>
      </Providers>
    </ShellProvider>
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
