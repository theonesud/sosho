import { useCallback, useEffect, useState } from "react";

const NOTE_MS = 4000;

export type NoteTone = "info" | "danger";

export type Notify = (text: string, tone?: NoteTone) => void;

interface NoteState {
  readonly text: string;
  readonly tone: NoteTone;
  readonly at: number;
}

export function makeNote(text: string, tone: NoteTone = "info", at = Date.now()): NoteState {
  return { text, tone, at };
}

export function useNote() {
  const [note, setNote] = useState<NoteState | null>(null);
  const notify = useCallback<Notify>((text, tone) => setNote(makeNote(text, tone)), []);
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => setNote(null), NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  return { note: note?.text ?? null, tone: note?.tone ?? "info", notify };
}
