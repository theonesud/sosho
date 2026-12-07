import { describe, expect, it } from "vitest";
import { singleFlight } from "./single-flight";

describe("singleFlight", () => {
  it("blocks a second call until the first ends, then resets, also after a failure", async () => {
    const busy: boolean[] = [];
    let saves = 0;
    let release = () => {};
    let fail = false;
    const guarded = singleFlight(
      async () => {
        saves += 1;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        if (fail) throw new Error("save failed");
      },
      (value) => busy.push(value),
    );
    const first = guarded();
    await guarded();
    expect(saves).toBe(1);
    release();
    await first;
    expect(busy).toEqual([true, false]);

    fail = true;
    const second = guarded();
    release();
    await expect(second).rejects.toThrow("save failed");
    expect(busy).toEqual([true, false, true, false]);

    fail = false;
    const third = guarded();
    release();
    await third;
    expect(saves).toBe(3);
  });
});
