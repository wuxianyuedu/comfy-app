import { describe, expect, it } from "vitest";

import { DEFAULT_SEED_MODE, isSeedMode, SEED_MODE_VALUES, toComfySeedMode } from "./seed-mode";

describe("seed 四态词表（唯一出处）", () => {
  it("四态齐全且 isSeedMode 只认这四个", () => {
    expect([...SEED_MODE_VALUES].sort()).toEqual(
      ["decrement", "fixed", "increment", "random"].sort(),
    );
    for (const mode of SEED_MODE_VALUES) {
      expect(isSeedMode(mode)).toBe(true);
    }
    expect(isSeedMode("randomize")).toBe(false);
    expect(isSeedMode("")).toBe(false);
    expect(isSeedMode(undefined)).toBe(false);
    expect(isSeedMode(3)).toBe(false);
  });

  it("random → randomize，其余逐字一致（对齐 ComfyUI control_after_generate）", () => {
    expect(toComfySeedMode("random")).toBe("randomize");
    expect(toComfySeedMode("fixed")).toBe("fixed");
    expect(toComfySeedMode("increment")).toBe("increment");
    expect(toComfySeedMode("decrement")).toBe("decrement");
  });

  it("默认是 random（= ComfyUI randomize），与生成类对 seed 的通行预期一致", () => {
    expect(DEFAULT_SEED_MODE).toBe("random");
    expect(toComfySeedMode(DEFAULT_SEED_MODE)).toBe("randomize");
  });
});
