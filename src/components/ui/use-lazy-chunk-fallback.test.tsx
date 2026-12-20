// @vitest-environment jsdom
/** 分块失败降级的**接线**判据（判定本身在 `~/lib/shell/lazy-chunk-recovery` 的单测里）。只钉两件「静默地错」的事：
 * 分块失败 → 必须出现**真能出去**的动作（「重新加载页面」），而不是「重试」——`reset()` 重渲染同一棵树、
 * 哈希还是旧的，必然再撞同一堵墙；其它异常 → 交回 `ErrorBoundary` 自己的降级 UI，不能被说成「文件没加载上」。 */
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";

import { ErrorBoundary } from "./error-boundary";
import { useLazyChunkFallback } from "./use-lazy-chunk-fallback";
import { captureConsole } from "../../../tests/helpers/quiet-console";

afterEach(cleanup);

function chunkFailure(): Error {
  const err = new Error(
    "Failed to load chunk /_next/static/chunks/src_1w9lw22._.js from module [project]/src/components/workshop/ScriptGenerator.tsx [app-client] (ecmascript, async loader)",
  );
  err.name = "ChunkLoadError";
  return err;
}

/** 一个总是抛错的懒加载替身（`throw` 在渲染期，正是边界接的那一类）。 */
function Boom({ error }: { error: Error }): React.ReactNode {
  throw error;
}

const Panel = ({ error }: { error: Error }) => {
  const fallback = useLazyChunkFallback("剧本工具");
  return (
    <ErrorBoundary fallback={fallback}>
      <Boom error={error} />
    </ErrorBoundary>
  );
};

/** 三条用例都真渲染一棵**在渲染期抛**的子树 ⇒ React 与 `ErrorBoundary.componentDidCatch`
 * 会各打一段 stderr。那是现场、不是缺陷，但它在 CI 日志里和真错误长得一样（ISSUE #6500）：
 * 收起来，只收日志 —— 断言一个不少。 */
async function renderThrowing(error: Error): Promise<void> {
  await captureConsole(() => {
    render(<Panel error={error} />);
  });
}

describe("useLazyChunkFallback — 分块失败的局部出口", () => {
  it("分块失败 → 说明是哪一块没加载上，并给「重新加载页面」", async () => {
    await renderThrowing(chunkFailure());
    expect(screen.getByText("剧本工具")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新加载页面" })).toBeTruthy();
  });

  it("点「重新加载页面」走整页刷新（这才是把新哈希拿回来的动作）", async () => {
    const reload = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, reload },
    });
    await renderThrowing(chunkFailure());
    fireEvent.click(screen.getByRole("button", { name: "重新加载页面" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("业务错误不接管：退回 ErrorBoundary 自己的降级 UI", async () => {
    await renderThrowing(new Error("数据库表不存在"));
    expect(screen.getByText("组件渲染出错")).toBeTruthy();
    expect(screen.queryByText("剧本工具")).toBeNull();
  });
});
