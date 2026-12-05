// @vitest-environment happy-dom
// 资产库批量条（#5811）：按钮与计数；#6068 追加「其中 M 份不在当前列表」披露行。
import { afterEach, describe, expect, it } from "vitest";

/** 用例环境档禁空函数体（Unexpected empty function）：批量条的动作都是注入位，noop 即可。 */
const noop = (): void => undefined;
import { cleanup, render, screen } from "@testing-library/react";

import { AssetBatchBar } from "./AssetBatchBar";

afterEach(() => {
  cleanup();
});

describe("AssetBatchBar（#6068 披露行）", () => {
  it("总数照旧；选中项全部在当前列表时不渲染披露行", () => {
    render(
      <AssetBatchBar count={3} onClear={noop} onDelete={noop} onDownload={noop} onMove={noop} />,
    );
    expect(screen.getByText("已选 3 份资产")).toBeTruthy();
    expect(screen.queryByText(/不在当前列表/)).toBeNull();
  });

  it("有 M 份快照行被搜索过滤掉仍算已选 ⇒ 批量条明说「其中 M 份不在当前列表」", () => {
    /* #6068 的核心诉求：跨搜索累加是刻意设计，但「累加」这件事此前没有任何界面
       提示 —— 批量条只报总数，用户会把 N 误读成「当前筛选的结果数」。 */
    render(
      <AssetBatchBar
        count={3}
        onClear={noop}
        onDelete={noop}
        onDownload={noop}
        onMove={noop}
        outsideCount={2}
      />,
    );
    expect(screen.getByText("已选 3 份资产")).toBeTruthy();
    expect(screen.getByText("其中 2 份不在当前列表")).toBeTruthy();
  });
});
