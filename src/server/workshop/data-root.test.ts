/**
 * 工坊数据根契约：COMFY_APP_DATA_DIR 优先，否则 <应用根>/data。
 * 两份检出各自传入自己的根 → 数据目录互不重叠（多检出并行）。
 */
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { workshopDataPath, workshopDataRoot } from "./data-root";

const saved = process.env["COMFY_APP_DATA_DIR"];
afterEach(() => {
  if (saved === undefined) {
    delete process.env["COMFY_APP_DATA_DIR"];
  } else {
    process.env["COMFY_APP_DATA_DIR"] = saved;
  }
});

describe("workshopDataRoot / workshopDataPath", () => {
  it("缺省落到应用根下的 data，两份检出各归各的", () => {
    delete process.env["COMFY_APP_DATA_DIR"];
    expect(workshopDataRoot("F:/checkout-a")).toBe(path.join("F:/checkout-a", "data"));
    expect(workshopDataRoot("F:/checkout-b")).toBe(path.join("F:/checkout-b", "data"));
    expect(workshopDataPath("workshop-outputs")).toBe(
      path.join(process.cwd(), "data", "workshop-outputs"),
    );
  });

  it("COMFY_APP_DATA_DIR 覆盖优先（与启动器 / 日志根同一口径）", () => {
    process.env["COMFY_APP_DATA_DIR"] = "D:/app-data/comfy-app-t3";
    expect(workshopDataRoot("F:/checkout-a")).toBe(path.resolve("D:/app-data/comfy-app-t3"));
    expect(workshopDataPath("workshop-compositions")).toBe(
      path.join(path.resolve("D:/app-data/comfy-app-t3"), "workshop-compositions"),
    );
  });
});
