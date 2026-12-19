import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { useCardSlot } from "../../../shell/inspector/card-context";

export const CARD_CAP = 3;

interface Detail {
  readonly open: boolean;
  readonly large: boolean;
  readonly expand: () => void;
  readonly collapse: () => void;
}

const DetailContext = createContext<Detail>({
  open: true,
  large: true,
  expand: () => undefined,
  collapse: () => undefined,
});

export function useCardDetail(): Detail {
  return useContext(DetailContext);
}

export function CardDetail({ children }: { readonly children: ReactNode }) {
  const large = useCardSlot()?.large === true;
  const [open, setOpen] = useState(false);
  const value = useMemo(
    () => ({
      open: open || large,
      large,
      expand: () => setOpen(true),
      collapse: () => setOpen(false),
    }),
    [open, large],
  );
  return <DetailContext.Provider value={value}>{children}</DetailContext.Provider>;
}

export function ShowAll({ total, shown }: { readonly total: number; readonly shown: number }) {
  const detail = useCardDetail();
  if (total <= shown && !detail.open) return null;
  if (detail.large) return null;
  return (
    <div className="atlas-insp-more">
      <button
        type="button"
        className="atlas-clear-btn"
        onClick={detail.open ? detail.collapse : detail.expand}
      >
        {detail.open ? "Show less" : `Show all ${total}`}
      </button>
    </div>
  );
}
