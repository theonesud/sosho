import { useEffect, useState } from "react";
import { api } from "../api/client";

let loaded: Promise<ReadonlyMap<string, string>> | null = null;

function roleLabels(): Promise<ReadonlyMap<string, string>> {
  loaded ??= api
    .roles()
    .then((roles) => new Map(roles.map((role) => [role.name, role.label])))
    .catch(() => {
      loaded = null;
      return new Map<string, string>();
    });
  return loaded;
}

export function useRoleLabel(role: string): string {
  const [labels, setLabels] = useState<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    let live = true;
    void roleLabels().then((found) => live && setLabels(found));
    return () => {
      live = false;
    };
  }, []);
  return labels?.get(role) ?? role;
}
