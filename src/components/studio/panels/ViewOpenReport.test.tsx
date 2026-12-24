// @vitest-environment jsdom
// 「界面打开耗时」那条日志的判据：测量点落在**内容挂载**那一刻，耗时 =
// 内容挂载时刻 - 该屏的打开时刻（由 context 提供）。
import { memo, StrictMode, useContext } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ViewOpenReport, ViewOpenedAtContext } from "./ViewOpenReport";

/* 记账日志调用：只换 `postAppRuntimeLog`，其余保留真实实现（挂载链上别处对
   `log-file-client` 的用法不被一起换掉）。 */
const { postAppRuntimeLogMock, runtimeLogCalls } = vi.hoisted(() => {
  const calls: Array<{
    fields?: unknown;
    level: string;
    msg: string;
    ns: string;
  }> = [];
  return {
    postAppRuntimeLogMock: vi.fn((ns: string, level: string, msg: string, fields?: unknown) => {
      calls.push({ ns, level, msg, fields });
      return Promise.resolve();
    }),
    runtimeLogCalls: calls,
  };
});
vi.mock("~/lib/log/log-file-client", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("~/lib/log/log-file-client");
  return { ...actual, postAppRuntimeLog: postAppRuntimeLogMock };
});

/** 渲染一个被包的屏；`openedAt` 即该屏的打开时刻（不是该屏时给 null）。 */
function renderReport(openedAt: number | null, strict = false) {
  const element = (
    <ViewOpenedAtContext.Provider value={openedAt}>
      <ViewOpenReport view="settings">
        <span>内容</span>
      </ViewOpenReport>
    </ViewOpenedAtContext.Provider>
  );
  return render(strict ? <StrictMode>{element}</StrictMode> : element);
}

describe("界面打开耗时写进 app-runtime 日志", () => {
  beforeEach(() => {
    runtimeLogCalls.length = 0;
    vi.spyOn(performance, "now").mockReturnValue(900);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("内容挂载时按「打开时刻」算出耗时，写一条带 durationMs 的日志", () => {
    renderReport(500);
    expect(runtimeLogCalls).toContainEqual({
      ns: "app",
      level: "info",
      msg: "界面打开：设置 耗时 400ms",
      fields: { view: "settings", durationMs: 400 },
    });
  });

  it("不是当前屏（打开时刻为 null）时一条都不记", () => {
    renderReport(null);
    expect(runtimeLogCalls).toHaveLength(0);
  });

  /* 同一个打开时刻只记一次：StrictMode 双挂载（挂载 → 卸载 → 再挂载）也拦得住。 */
  it("StrictMode 双挂载下只记一条", () => {
    renderReport(500, true);
    expect(runtimeLogCalls).toHaveLength(1);
  });
});

describe("界面打开时刻 context 用原始值（ISSUE #5343）", () => {
  /* 根因那条：旧版把 `(view) => at` 查询函数放在全栈唯一 provider 上，每次切
   * 页签都换函数引用，context 变更穿透 `<Activity mode="hidden">` 的 offscreen
   * bailout，所有隐藏页签跟着重渲。修法是把 value 收成 number|null 原始值、
   * provider 逐页签包。本用例用 memo 消费者建模这条判据：稳定的原始 value 下，
   * 父级重渲不会唤醒消费者（React 对 context value 做 Object.is 比较）——若
   * 退回「每次现造的函数 value」，这条会当场红。 */
  it("context value 是不变的原始值时，memo 消费者不随父级重渲", () => {
    let renderCount = 0;
    const Consumer = memo(() => {
      const openedAt = useContext(ViewOpenedAtContext);
      // oxlint-disable-next-line react/globals -- 测试探针：把渲染期拿到的 controller / setter 挂到模块作用域，供用例在 act() 外调动作；这里没有生产渲染（React Compiler 不参与），生产代码同类写法应改用 ref
      renderCount += 1;
      return <span>{String(openedAt)}</span>;
    });
    Consumer.displayName = "Consumer";
    const Harness = ({ tick }: { tick: number }) => {
      return (
        <ViewOpenedAtContext.Provider value={null}>
          <Consumer />
          <span>{tick}</span>
        </ViewOpenedAtContext.Provider>
      );
    };
    const { rerender } = render(<Harness tick={1} />);
    expect(renderCount).toBe(1);

    rerender(<Harness tick={2} />);
    rerender(<Harness tick={3} />);
    /* value 始终是 null（同一原始值），context 不向下传播 ⇒ 消费者保持 1 次。 */
    expect(renderCount).toBe(1);
  });

  it("value 变化时 memo 消费者才被唤醒（正控，钉住上面的绿不是恒绿）", () => {
    let renderCount = 0;
    const Consumer = memo(() => {
      const openedAt = useContext(ViewOpenedAtContext);
      // oxlint-disable-next-line react/globals -- 测试探针：把渲染期拿到的 controller / setter 挂到模块作用域，供用例在 act() 外调动作；这里没有生产渲染（React Compiler 不参与），生产代码同类写法应改用 ref
      renderCount += 1;
      return <span>{String(openedAt)}</span>;
    });
    Consumer.displayName = "Consumer";
    const Harness = ({ openedAt }: { openedAt: number | null }) => {
      return (
        <ViewOpenedAtContext.Provider value={openedAt}>
          <Consumer />
        </ViewOpenedAtContext.Provider>
      );
    };
    const { rerender } = render(<Harness openedAt={null} />);
    expect(renderCount).toBe(1);
    rerender(<Harness openedAt={500} />);
    expect(renderCount).toBe(2);
  });
});
