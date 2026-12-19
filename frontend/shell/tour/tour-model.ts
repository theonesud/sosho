export function stepIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return 0;
  return (((current + delta) % total) + total) % total;
}

export function stepCount(current: number, total: number): string {
  if (total <= 0) return "0 / 0";
  return `${(((current % total) + total) % total) + 1} / ${total}`;
}
