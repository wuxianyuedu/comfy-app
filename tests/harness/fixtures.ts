/**
 * tests/harness/fixtures.ts — 统一 Vitest `test.extend` fixture 入口。
 *
 * 把常用测试依赖变成用例签名里的显式入参：`fakeClock` / `fakeIds` 两个边界
 * fake、`tempRepo` 临时仓库（用例结束自动销毁）、`renderFeature` 统一渲染器
 * （用例结束自动卸载）。
 */
import type { RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { test as base, expect } from "vitest";

import { createFakeClock, createFakeIds, type FakeClock, type FakeIds } from "./fakes";
import { renderFeature as baseRenderFeature, type RenderFeatureOptions } from "./render";
import { createTempRepo, type TempRepo } from "./temp-repo";

export type HarnessFixtures = {
  fakeClock: FakeClock;
  fakeIds: FakeIds;
  renderFeature: (ui: ReactElement, options?: RenderFeatureOptions) => RenderResult;
  tempRepo: TempRepo;
};

/** 带统一测试依赖 fixture 的 test；可继续 `.extend()`。 */
export const test = base.extend<HarnessFixtures>({
  // oxlint-disable-next-line no-empty-pattern -- vitest fixture 签名要求空模式解构占位
  fakeClock: async ({}, provide) => {
    await provide(createFakeClock());
  },
  // oxlint-disable-next-line no-empty-pattern -- vitest fixture 签名要求空模式解构占位
  fakeIds: async ({}, provide) => {
    await provide(createFakeIds());
  },
  // oxlint-disable-next-line no-empty-pattern -- vitest fixture 签名要求空模式解构占位
  tempRepo: async ({}, provide) => {
    const handle = createTempRepo({ prefix: "harness" });
    try {
      await provide(handle.repo);
    } finally {
      handle.dispose();
    }
  },
  // oxlint-disable-next-line no-empty-pattern -- vitest fixture 签名要求空模式解构占位
  renderFeature: async ({}, provide) => {
    const rendered: Array<RenderResult> = [];
    await provide((ui, options) => {
      const result = baseRenderFeature(ui, options);
      rendered.push(result);
      return result;
    });
    for (const result of rendered) {
      result.unmount();
    }
  },
});

export { expect };
