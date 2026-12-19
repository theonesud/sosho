import { createContext, useContext } from "react";

export interface CardSlot {
  readonly large: boolean;
  readonly toggle: () => void;
}

export const CardSlotContext = createContext<CardSlot | null>(null);

export function useCardSlot(): CardSlot | null {
  return useContext(CardSlotContext);
}
