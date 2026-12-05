import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { type NoteTone, type Notify, useNote } from "../lib/note";

interface ShellState {
  readonly note: string | null;
  readonly tone: NoteTone;
  readonly error: string | null;
  readonly notify: Notify;
  readonly setError: (message: string | null) => void;
}

const ShellContext = createContext<ShellState | null>(null);

export function ShellProvider({ children }: { readonly children: ReactNode }) {
  const { note, tone, notify } = useNote();
  const [error, setError] = useState<string | null>(null);
  const value = useMemo(
    () => ({ note, tone, error, notify, setError }),
    [note, tone, error, notify],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellState {
  const value = useContext(ShellContext);
  if (value === null) throw new Error("useShell needs a ShellProvider");
  return value;
}
