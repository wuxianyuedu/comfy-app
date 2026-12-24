// 历史记录列表的筛选/排序/分组/分页规则单测（纯函数，无 render、无网络）。

import { describe, expect, it } from "vitest";

import {
  activityAtOf,
  countByStatus,
  dateRangeStart,
  detailErrorText,
  emptyStateText,
  filterTasks,
  groupByDate,
  hasActiveTasks,
  listErrorText,
  modeLabelOf,
  modelLabelOf,
  paginateGroups,
  resolveHistoryGridColumns,
  taskDurationTextOf,
} from "./history-list-derive";
import type { TaskItem } from "./history-types";

function task(id: string, status: string, createdAt: string): TaskItem {
  return {
    id,
    type: "workflow",
    workflowName: "wf",
    status,
    prompt: "",
    createdAt,
    cover: null,
  };
}

/** 相对当前时间构造 ISO 串，保证「今天/昨天」分组稳定。 */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

describe("filterTasks", () => {
  const tasks = [task("a", "SUCCEEDED", daysAgo(0)), task("b", "FAILED", daysAgo(0))];

  it("ALL 不过滤", () => {
    expect(filterTasks(tasks, "ALL")).toHaveLength(2);
  });

  it("按 status 精确过滤", () => {
    const out = filterTasks(tasks, "FAILED");
    expect(out.map((t) => t.id)).toEqual(["b"]);
  });

  it("失败档同时包含显式 TIMEOUT 终态", () => {
    const out = filterTasks([...tasks, task("c", "TIMEOUT", daysAgo(0))], "FAILED");
    expect(out.map((t) => t.id)).toEqual(["b", "c"]);
  });

  it("无命中返回空数组", () => {
    expect(filterTasks(tasks, "CANCELLED")).toEqual([]);
  });
});

describe("dateRangeStart（#5706）", () => {
  /* 用本地时区构造「今天」：预设档的边界是本机零点，不是 UTC 零点
   * （历史卡片的时间分组与用户看钟表的直觉同一口径）。 */
  const now = new Date(2026, 11, 3, 15, 30, 0, 0);

  it("all 不限时间", () => {
    expect(dateRangeStart("all", now)).toBeNull();
  });

  it("today 取本机今天零点", () => {
    expect(dateRangeStart("today", now)).toBe(new Date(2026, 11, 3).toISOString());
  });

  it("7d / 30d 含今天（今天 + 前 6 / 前 29 天）", () => {
    expect(dateRangeStart("7d", now)).toBe(new Date(2026, 10, 27).toISOString());
    expect(dateRangeStart("30d", now)).toBe(new Date(2026, 10, 4).toISOString());
  });

  it("跨月 / 跨年由日期运算处理，不手减毫秒", () => {
    expect(dateRangeStart("7d", new Date(2027, 0, 3, 9, 0))).toBe(
      new Date(2026, 11, 28).toISOString(),
    );
  });
});

describe("activityAtOf（#5076 最近活动时刻）", () => {
  it("三档回落：finishedAt → claimedAt → createdAt", () => {
    const base = task("t", "SUCCEEDED", "2026-01-01T00:00:00.000Z");
    expect(activityAtOf({ ...base, finishedAt: "2026-01-03T00:00:00.000Z" })).toBe(
      "2026-01-03T00:00:00.000Z",
    );
    expect(activityAtOf({ ...base, claimedAt: "2026-01-02T00:00:00.000Z" })).toBe(
      "2026-01-02T00:00:00.000Z",
    );
    expect(activityAtOf(base)).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("countByStatus", () => {
  it("ALL 为总数，其余按 status 累加", () => {
    const counts = countByStatus([
      task("a", "SUCCEEDED", daysAgo(0)),
      task("b", "SUCCEEDED", daysAgo(0)),
      task("c", "RUNNING", daysAgo(0)),
    ]);
    expect(counts).toEqual({ ALL: 3, SUCCEEDED: 2, RUNNING: 1 });
  });

  it("空列表时 ALL 为 0", () => {
    expect(countByStatus([])).toEqual({ ALL: 0 });
  });
});

describe("groupByDate", () => {
  it("同日任务归到同一桶，桶内保持输入顺序", () => {
    const groups = groupByDate([
      task("a", "SUCCEEDED", daysAgo(0)),
      task("b", "SUCCEEDED", daysAgo(0)),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items.map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("跨天任务分成多个桶，且「今天」在最前（输入已排序）", () => {
    const groups = groupByDate([
      task("today", "SUCCEEDED", daysAgo(0)),
      task("old", "SUCCEEDED", daysAgo(5)),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.key).toBe("今天");
    expect(groups[1]?.items.map((t) => t.id)).toEqual(["old"]);
  });

  it("按完成时刻分组而非提交时刻（#5076）", () => {
    const groups = groupByDate([
      { ...task("submitted-old", "SUCCEEDED", daysAgo(5)) },
      { ...task("finished-today", "SUCCEEDED", daysAgo(5)), finishedAt: daysAgo(0) },
    ]);
    const today = groups.find((group) => group.key === "今天");
    expect(today?.items.map((t) => t.id)).toEqual(["finished-today"]);
  });
});

describe("paginateGroups", () => {
  const groups = [
    {
      key: "今天",
      items: [task("a", "SUCCEEDED", daysAgo(0)), task("b", "SUCCEEDED", daysAgo(0))],
    },
    { key: "昨天", items: [task("c", "SUCCEEDED", daysAgo(1))] },
  ];

  it("displayCount 覆盖全部时一次性展示", () => {
    const out = paginateGroups(groups, 10);
    expect(out.visibleTotal).toBe(3);
    expect(out.canLoadMore).toBe(false);
  });

  it("displayCount 不足时截断后续分组", () => {
    const out = paginateGroups(groups, 2);
    expect(out.visibleGroups).toHaveLength(1);
    expect(out.visibleTotal).toBe(2);
    expect(out.canLoadMore).toBe(true);
  });

  it("分组内按剩余额度切片，不越过分组边界", () => {
    const out = paginateGroups(groups, 1);
    expect(out.visibleGroups[0]?.items.map((t) => t.id)).toEqual(["a"]);
    expect(out.canLoadMore).toBe(true);
  });

  it("displayCount 为 0 时不展示任何分组", () => {
    const out = paginateGroups(groups, 0);
    expect(out.visibleGroups).toEqual([]);
    expect(out.visibleTotal).toBe(0);
    expect(out.canLoadMore).toBe(true);
  });
});

describe("emptyStateText", () => {
  it("ALL 用「一条都没有」文案", () => {
    expect(emptyStateText("ALL", "").title).toBe("暂无任务记录");
  });

  it("具体筛选带上状态名，并提示切回全部", () => {
    const out = emptyStateText("FAILED", "失败");
    expect(out.title).toBe("暂无失败任务");
    expect(out.hint).toContain("全部");
  });
});

describe("modeLabelOf / modelLabelOf（ISSUE #4619：按测试模型的封装形式认任务）", () => {
  it("模式名称：任务类型码走工作流类型表的中文标签", () => {
    expect(modeLabelOf("T2I")).toBe("文生图");
    expect(modeLabelOf("I2V")).toBe("单图生视频");
  });

  it("类型表没有的码如实回落原码，不编名字", () => {
    expect(modeLabelOf("txt2img")).toBe("txt2img");
  });

  it("模型名称：优先工作流上挂的模型标签", () => {
    expect(modelLabelOf({ modelName: "minimax_h3", workflowName: "image_minimax" })).toBe(
      "minimax_h3",
    );
  });

  it("模型名称：没挂标签（null / 空串 / 纯空白）回落工作流名", () => {
    expect(modelLabelOf({ modelName: null, workflowName: "image_z" })).toBe("image_z");
    expect(modelLabelOf({ modelName: "  ", workflowName: "image_z" })).toBe("image_z");
    expect(modelLabelOf({ workflowName: "image_z" })).toBe("image_z");
  });
});

describe("hasActiveTasks（ISSUE #4619：有进行中任务才轮询）", () => {
  it("QUEUED / RUNNING 算进行中，终态不算", () => {
    expect(hasActiveTasks([task("a", "RUNNING", daysAgo(0))])).toBe(true);
    expect(hasActiveTasks([task("a", "QUEUED", daysAgo(0))])).toBe(true);
    expect(hasActiveTasks([task("a", "SUCCEEDED", daysAgo(0))])).toBe(false);
    expect(hasActiveTasks([task("a", "FAILED", daysAgo(0))])).toBe(false);
    expect(hasActiveTasks([])).toBe(false);
  });

  it("混排时只要有一条进行中就是 true", () => {
    expect(
      hasActiveTasks([task("a", "SUCCEEDED", daysAgo(0)), task("b", "RUNNING", daysAgo(0))]),
    ).toBe(true);
  });
});

describe("taskDurationTextOf（ISSUE #5115：历史耗时读数）", () => {
  const created = "2026-11-26T10:00:00.000Z";

  it("领取 → 终态，秒级 / 分级都走统一格式", () => {
    expect(
      taskDurationTextOf({
        claimedAt: "2026-11-26T10:00:10.000Z",
        createdAt: created,
        finishedAt: "2026-11-26T10:00:52.000Z",
      }),
    ).toBe("42s");
    expect(
      taskDurationTextOf({
        claimedAt: "2026-11-26T10:00:00.000Z",
        createdAt: created,
        finishedAt: "2026-11-26T10:02:17.000Z",
      }),
    ).toBe("2m17s");
  });

  it("旧任务没有 claimedAt 时退回 createdAt（读数含排队，卡片标题如实说明）", () => {
    expect(taskDurationTextOf({ createdAt: created, finishedAt: "2026-11-26T10:01:20.000Z" })).toBe(
      "1m20s",
    );
  });

  it("没有终态时刻不编耗时（未完 / 中断）", () => {
    expect(taskDurationTextOf({ createdAt: created, finishedAt: null })).toBeNull();
    expect(taskDurationTextOf({ createdAt: created })).toBeNull();
  });

  it("Date 与 ISO 串两种形态都认（task.list 串 / task.detail 经 superjson 还原的 Date）", () => {
    expect(
      taskDurationTextOf({
        claimedAt: new Date("2026-11-26T10:00:00.000Z"),
        createdAt: new Date(created),
        finishedAt: new Date("2026-11-26T10:00:33.000Z"),
      }),
    ).toBe("33s");
  });
});

describe("每行列数（#5415）", () => {
  it("自动档保持旧口径：≥1024 两列，否则一列", () => {
    expect(resolveHistoryGridColumns("auto", 0)).toBe(1);
    expect(resolveHistoryGridColumns("auto", 800)).toBe(1);
    expect(resolveHistoryGridColumns("auto", 1023)).toBe(1);
    expect(resolveHistoryGridColumns("auto", 1024)).toBe(2);
    expect(resolveHistoryGridColumns("auto", 1600)).toBe(2);
  });

  it("固定档按「能放下几张最小卡」收敛，窄屏不硬挤", () => {
    /* 卡最小 250px、间距 12：4 列需 ≥ 4*250+3*12 = 1036px。
     * 历史页 wide 容器内宽约 1136 ⇒ 4 列放得下（旧断点 1280 永远达不到）。 */
    expect(resolveHistoryGridColumns(4, 1600)).toBe(4);
    expect(resolveHistoryGridColumns(4, 1136)).toBe(4); // wide 容器内宽
    expect(resolveHistoryGridColumns(4, 1036)).toBe(4); // 恰好 4 列的临界
    expect(resolveHistoryGridColumns(4, 1035)).toBe(3); // 差 1px 收敛到 3
    expect(resolveHistoryGridColumns(4, 1024)).toBe(3);
    expect(resolveHistoryGridColumns(4, 900)).toBe(3);
    expect(resolveHistoryGridColumns(4, 700)).toBe(2);
    expect(resolveHistoryGridColumns(4, 560)).toBe(2);
    expect(resolveHistoryGridColumns(4, 500)).toBe(1);
    expect(resolveHistoryGridColumns(3, 900)).toBe(3);
    expect(resolveHistoryGridColumns(2, 400)).toBe(1);
  });

  it("未量测（宽度为 0）时按一列占位，等 ResizeObserver 再重排", () => {
    expect(resolveHistoryGridColumns(4, 0)).toBe(1);
    expect(resolveHistoryGridColumns(1, 0)).toBe(1);
  });
});

describe("失败档文案（#5697）：失败 ≠ 没有记录 / ≠ 不存在", () => {
  it("列表读取失败：给重试出口，不说「暂无任务记录」", () => {
    const text = listErrorText(false);
    expect(text.title).not.toContain("暂无");
    expect(text.title).toContain("失败");
    expect(text.hint).toContain("重试");
  });

  it("服务不可达：文案点名本地服务，并把出口指向 ComfyUI 页", () => {
    const text = listErrorText(true);
    expect(text.title).toContain("本地服务");
    expect(text.hint).toContain("ComfyUI");
  });

  it("详情失败与确实不存在分开", () => {
    expect(detailErrorText(false).title).toContain("失败");
    expect(detailErrorText(false).hint).toContain("重试");
    expect(detailErrorText(true).title).toContain("不存在");
    expect(detailErrorText(true).hint).not.toContain("重试");
  });
});
