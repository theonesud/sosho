import { Button } from "@ui-sdk/react/button";
import type { ReactNode } from "react";
import type { AtlasPage } from "../model/page-state";
import { useAtlas } from "../tabs/atlas-context";

type StatePage = Exclude<AtlasPage, { readonly kind: "ready" }>;

function Frame({
  title,
  busy,
  children,
}: {
  readonly title: string;
  readonly busy?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="atlas-state" aria-busy={busy ? "true" : undefined}>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function AtlasStatePage({ page }: { readonly page: StatePage }) {
  const { openPicker, retry, scanRepo } = useAtlas();
  switch (page.kind) {
    case "loading":
      return (
        <Frame title="Opening your project" busy>
          <p>Loading the results...</p>
        </Frame>
      );
    case "unavailable":
      return (
        <Frame title="The Atlas service is not running">
          <p>Atlas needs its background service to scan projects. Start it with this command.</p>
          <code className="atlas-cmd">make up</code>
          <Button type="button" onClick={retry}>
            Check again
          </Button>
        </Frame>
      );
    case "empty":
      return (
        <Frame title="No projects yet">
          <p>
            Add a project folder. Atlas scans it and shows how its parts connect and where the risks
            are.
          </p>
          <Button type="button" onClick={openPicker}>
            Add project
          </Button>
        </Frame>
      );
    case "scanning":
      return (
        <Frame title={`Scanning ${page.repo.name}`} busy>
          <p>This can take a few minutes for a large project. You can keep using the app.</p>
          <span className="atlas-pending" aria-hidden="true" />
        </Frame>
      );
    case "failed":
      return (
        <Frame title={`The scan of ${page.repo.name} failed`}>
          <p role="alert" className="atlas-state-error">
            {page.message}
          </p>
          <Button type="button" onClick={() => void scanRepo(page.repo.id)}>
            Try again
          </Button>
        </Frame>
      );
    case "unscanned":
      return (
        <Frame title={`${page.repo.name} is not scanned yet`}>
          <p>Scan the project to see its map and findings.</p>
          <Button type="button" onClick={() => void scanRepo(page.repo.id)}>
            Scan now
          </Button>
        </Frame>
      );
    case "error":
      return (
        <Frame title="The results did not open">
          <p role="alert" className="atlas-state-error">
            {page.message}
          </p>
          <Button type="button" onClick={retry}>
            Try again
          </Button>
        </Frame>
      );
  }
}
