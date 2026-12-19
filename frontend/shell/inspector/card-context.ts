import { createContext, useContext } from "react";

export interface CardSlot {
  readonly back: (() => void) | undefined;
}

export const CardSlotContext = createContext<CardSlot | null>(null);

export function useCardSlot(): CardSlot | null {
  return useContext(CardSlotContext);
}
