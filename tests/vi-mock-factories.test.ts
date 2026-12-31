import { describe, expect, it } from "vitest";

import {
  mockFactory01,
  mockFactory08,
  mockFactory53,
  mockFactory76,
} from "./helpers/vi-mock-factories";

describe("共享 vi.mock 工厂体（单号 7125）", () => {
  it("auth / useToast / useExternalAction 的共享工厂保持原行为", () => {
    expect(mockFactory01().auth.api.getSession()).toBeNull();
    const toast = { title: "ok" };
    expect(mockFactory08(() => toast).useToast()).toBe(toast);
    expect(mockFactory53().useExternalAction().busy).toBe(false);
  });

  it("server-only 工厂在测试里保持抛错", () => {
    expect(() => mockFactory76()).toThrow("server-only in tests");
  });
});
