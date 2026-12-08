import type { ValueSource } from "../model/schema/workflow";

export interface InputStateFacts {
  readonly source: ValueSource | undefined;
  readonly wired: boolean;
  readonly typed: boolean;
}

export function inputState({ source, wired, typed }: InputStateFacts): ValueSource | undefined {
  if (source !== undefined) return source;
  if (wired) return "wired";
  if (typed) return "typed";
  return undefined;
}
