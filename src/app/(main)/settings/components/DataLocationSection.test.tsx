/**
 * `DataLocationSection` 的那一格：**运行形态由这一层取、往下传**（ISSUE #5472 / 规范 17 §17.3.1）。
 *
 * 这条性质在搬动之后最容易静默失效：形态一旦没人取，分发形态下「项目代码库」那一类
 * 会重新挂回总表（#5450 截图 2 圈出来的那句话），而**组件照样渲染、断言照样过**——
 * 只有真的把形态传下去，那一类才会消失。所以这里判的是「传到没传到」，不是样式。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DATA_LOCATION_CATEGORIES,
  DATA_LOCATIONS,
  isDataLocationId,
  type DataLocationRunFormat,
} from "~/lib/data-location/data-locations";

import { TooltipProvider } from "~/components/ui/tooltip";

import { DataLocationSection } from "./DataLocationSection";

/* 形态来自服务端（`setting.runtimeFormat`），这里换成可注入的桩 —— 本文件判的是
 * 「容器取了形态之后有没有传下去」，不该为这一格去起一个 tRPC 客户端。 */
const runtimeFormat = vi.hoisted(() => ({ value: undefined as DataLocationRunFormat | undefined }));

vi.mock("~/lib/data-location/use-runtime-format", () => ({
  useRuntimeFormat: () => runtimeFormat.value,
}));

afterEach(() => {
  cleanup();
  runtimeFormat.value = undefined;
});

/** `Hint` 的浮层要 `TooltipProvider`（应用里挂在根布局 `app/layout` 上）。 */
const renderSection = () =>
  render(
    <TooltipProvider delay={0}>
      <DataLocationSection />
    </TooltipProvider>,
  );

describe("DataLocationSection", () => {
  it("检出形态下项目代码库那一类照常出现", () => {
    runtimeFormat.value = "dev-checkout";
    const { container } = renderSection();
    expect(container.textContent).toContain(DATA_LOCATION_CATEGORIES["repo-file"].label);
  });

  it("分发形态（standalone）下那一类整类不出现 —— 容器真的把形态传下去了", () => {
    runtimeFormat.value = "standalone";
    const { container } = renderSection();
    expect(container.textContent).not.toContain(DATA_LOCATION_CATEGORIES["repo-file"].label);
    for (const id of Object.keys(DATA_LOCATIONS).filter(isDataLocationId)) {
      if (DATA_LOCATIONS[id].category !== "repo-file") {
        continue;
      }
      expect(screen.queryByText(DATA_LOCATIONS[id].target), `${id} 落进了总表`).toBeNull();
    }
  });

  it("形态还没问到答案时，所有落点都画（宁可多挂一枚，不藏用户该看的）", () => {
    runtimeFormat.value = undefined;
    const { container } = renderSection();
    expect(container.textContent).toContain(DATA_LOCATION_CATEGORIES["repo-file"].label);
  });
});
