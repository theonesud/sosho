export const MIN_PILL_FLOOR = 16;

export function fitWidths(
  natural: readonly number[],
  available: number,
  gap: number,
): readonly number[] {
  const count = natural.length;
  if (count === 0) return [];
  const room = available - gap * (count - 1);
  const widths = natural.map(() => -1);
  let left = room;
  let open = count;
  let changed = true;
  while (changed && open > 0) {
    changed = false;
    const share = left / open;
    natural.forEach((want, at) => {
      if (widths[at] === -1 && want <= share) {
        widths[at] = want;
        left -= want;
        open -= 1;
        changed = true;
      }
    });
  }
  const share = Math.max(MIN_PILL_FLOOR, Math.floor(open > 0 ? left / open : 0));
  return widths.map((width) => (width === -1 ? share : width));
}
