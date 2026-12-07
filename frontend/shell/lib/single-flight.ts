export function singleFlight<A extends readonly unknown[]>(
  run: (...args: A) => Promise<void>,
  onBusy: (busy: boolean) => void,
): (...args: A) => Promise<void> {
  let running = false;
  return async (...args) => {
    if (running) return;
    running = true;
    onBusy(true);
    try {
      await run(...args);
    } finally {
      running = false;
      onBusy(false);
    }
  };
}
