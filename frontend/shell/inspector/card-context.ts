import { createContext, useContext } from "react";

export interface CardSlot {
  readonly frame: () => void;
  readonly back: (() => void) | undefined;
}

export const CardSlotContext = createContext<CardSlot | null>(null);

export function useCardSlot(): CardSlot | null {
  return useContext(CardSlotContext);
}
