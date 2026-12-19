import { useEffect, useState } from "react";
import { browseAtlasFolders } from "../api/client";
import type { AtlasBrowse } from "../model/schema";

export type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly data: AtlasBrowse };

export function useFolderListing(target: string): Listing {
  const [listing, setListing] = useState<Listing>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    setListing({ kind: "loading" });
    browseAtlasFolders(target)
      .then((data) => {
        if (live) setListing({ kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (!live) return;
        const message = error instanceof Error ? error.message : "This folder did not open.";
        setListing({ kind: "error", message });
      });
    return () => {
      live = false;
    };
  }, [target]);
  return listing;
}
