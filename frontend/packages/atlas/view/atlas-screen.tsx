import type { RouteBase } from "../../../shell/package";
import { isAtlasRoute } from "../model/route";
import { useAtlas } from "../tabs/atlas-context";

export function AtlasScreen({ route }: { readonly route: RouteBase }) {
  const { state } = useAtlas();
  if (!isAtlasRoute(route)) return null;
  return (
    <div className="atlas-empty">
      <p>
        Atlas ({route.view}): {state.kind}
      </p>
    </div>
  );
}
