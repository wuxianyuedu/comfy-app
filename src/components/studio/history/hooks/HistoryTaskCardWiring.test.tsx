/**
 * hook → 卡片 的**接线**回归（ISSUE #5699）：服务端 `task.list` 一直在下发
 * `referenceImages` / `sizeText` / `durationText`，卡片也一直在渲染这三列 ——
 * 但中间的搬运层（`useStableHistoryTasks` 的手工字段白名单）漏了它们，于是
 * 真实历史页上三列整列不出现，而「直传 props」的纯组件测试一直是绿的。
 *
 * 这一条专治那类「只测纯组件、测不到接线」的洞：真从 hook 出发，把它的输出
 * 喂给卡片，断言卡片上看得见那三列。
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, renderHook, screen } from "@testing-library/react";

import { HistoryTaskCard } from "../HistoryTaskCard";
import type { TaskItem } from "../history-types";
import { useStableHistoryTasks } from "./use-stable-history-tasks";

afterEach(cleanup);

type Meta = {
  durationText?: string | null;
  referenceImages?: Array<string> | null;
  sizeText?: string | null;
};

/** 一行服务端形状的任务（字段与 `task.list` 的投影同形）。 */
function pageWithMeta(over: Meta = {}) {
  const task: TaskItem & { claimedAt?: string | null; finishedAt?: string | null } = {
    id: "t-1",
    status: "SUCCEEDED",
    createdAt: "2026-01-01T00:00:00Z",
    finishedAt: "2026-01-01T00:01:00Z",
    prompt: "一只猫",
    cover: null,
    workflowName: "t2i",
    type: "image",
    referenceImages: over.referenceImages === undefined ? ["ref-a.png"] : over.referenceImages,
    sizeText: over.sizeText === undefined ? "1:1 · 1MP" : over.sizeText,
    durationText: over.durationText === undefined ? "6s" : over.durationText,
  };
  return { tasks: [task] };
}

/** 真接线：hook 的输出直接喂给卡片（不手工拼 props）。 */
const Harness = ({ pages }: { pages: Array<ReturnType<typeof pageWithMeta>> }) => {
  const tasks = useStableHistoryTasks(pages);
  const task = tasks[0];
  if (task === undefined) {
    return null;
  }
  return (
    <HistoryTaskCard
      busy={false}
      hoverReveal={false}
      onAddToLibrary={() => undefined}
      onCancel={() => undefined}
      onCopyForReprint={() => undefined}
      onOpenDetail={() => undefined}
      onOpenFolder={() => undefined}
      onOpenLog={() => undefined}
      onRemove={() => undefined}
      onRetry={() => undefined}
      onToggleSelected={() => undefined}
      progress={0}
      retrying={false}
      selected={false}
      task={task}
    />
  );
};

describe("历史页：卡片元数据三列真的接上了（#5699）", () => {
  it("hook 输出带着参考图 / 尺寸 / 时长，卡片上看得见", () => {
    const { result } = renderHook(() => useStableHistoryTasks([pageWithMeta()]));
    const task = result.current[0];
    expect(task?.referenceImages).toEqual(["ref-a.png"]);
    expect(task?.sizeText).toBe("1:1 · 1MP");
    expect(task?.durationText).toBe("6s");

    render(<Harness pages={[pageWithMeta()]} />);
    expect(screen.getByText("尺寸 1:1 · 1MP")).toBeTruthy();
    expect(screen.getByText("时长 6s")).toBeTruthy();
    /* 参考图是图片，不是文字：认它那一组的可访问名（容器 aria-label）。 */
    expect(screen.getByLabelText("参考图")).toBeTruthy();
  });

  it("三列从有值变为空值时，卡片上同步消失", () => {
    const view = render(<Harness pages={[pageWithMeta()]} />);
    expect(screen.getByText("尺寸 1:1 · 1MP")).toBeTruthy();

    view.rerender(
      <Harness
        pages={[pageWithMeta({ durationText: null, referenceImages: null, sizeText: null })]}
      />,
    );
    expect(screen.queryByText(/尺寸/)).toBeNull();
    expect(screen.queryByText(/时长/)).toBeNull();
    expect(screen.queryByLabelText("参考图")).toBeNull();
  });

  it("三列内容不变时仍复用旧数组引用（不因这三列把每张卡都打掉）", () => {
    const { result, rerender } = renderHook(({ pages }) => useStableHistoryTasks(pages), {
      initialProps: { pages: [pageWithMeta()] },
    });
    const before = result.current;
    /* 服务端每次反序列化都给新的参考图数组 ⇒ 判等必须按内容，不是按引用。 */
    rerender({ pages: [pageWithMeta()] });
    expect(result.current).toBe(before);
    /* 三列内容真的变了 ⇒ 重建（卡片要跟着变）。 */
    rerender({ pages: [pageWithMeta({ sizeText: "16:9 · 2MP" })] });
    expect(result.current).not.toBe(before);
    expect(result.current[0]?.sizeText).toBe("16:9 · 2MP");
  });
});
