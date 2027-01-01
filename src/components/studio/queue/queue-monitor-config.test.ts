// 队列与运行第①层纯派生单测，锁三条最易改坏的判据：
// 位次方向（task.list 按 createdAt 倒序、执行器先入先出，直接拿下标会把最后提交显示成第 1 位）；
// 算不出就不给数（进度为 0 时任何估算都是编的，必须 null）；桶边界（未知状态不许当成在跑）。
import { describe, expect, it } from "vitest";

import {
  QUEUED_WINDOW,
  RECENT_WINDOW,
  bucketQueueRows,
  estimateRemainingMs,
  offlineBannerText,
  offlineEmptyText,
  offlineRunningCardNote,
  filterRowsByModelSelection,
  queueStats,
  queueStatsFromCounts,
  queueTaskDurationMs,
  queuedWithPosition,
  recentWithin,
  remainingText,
  reprintText,
  runningElapsedText,
  runningHintText,
  type QueueRow,
} from "./queue-monitor-config";

/** 只造这一屏真的会读到的字段，其余按契约填死。 */
function row(over: Partial<QueueRow> & Pick<QueueRow, "status">): QueueRow {
  return {
    id: over.id ?? `t-${over.status}`,
    type: "IMAGE",
    workflowName: over.workflowName ?? "测试工作流",
    modelName: over.modelName ?? null,
    status: over.status,
    prompt: over.prompt ?? "一句提示词",
    createdAt: over.createdAt ?? new Date("2026-01-01T00:00:00Z"),
    claimedAt: over.claimedAt ?? null,
    finishedAt: over.finishedAt ?? null,
    queuePosition: over.queuePosition ?? null,
    cover: null,
    coverHeight: null,
    coverWidth: null,
    outputCount: 1,
    checkpoint: null,
    referenceImages: [],
    sizeText: null,
    durationText: null,
    videoPath: null,
    mediaType: "image",
    projectId: null,
    progress: over.progress ?? 0,
    error: over.error ?? null,
    retriedAt: over.retriedAt ?? null,
    retriedTaskId: over.retriedTaskId ?? null,
  };
}

describe("bucketQueueRows", () => {
  it("四个状态各归各位", () => {
    const buckets = bucketQueueRows([
      row({ status: "RUNNING" }),
      row({ status: "QUEUED" }),
      row({ status: "SUCCEEDED" }),
      row({ status: "FAILED" }),
      row({ status: "CANCELLED" }),
    ]);
    expect(buckets.running).toHaveLength(1);
    expect(buckets.queued).toHaveLength(1);
    expect(buckets.recent).toHaveLength(3);
  });

  it("未知状态不被当成在跑、也不许从屏面上消失 —— 归进等待堆", () => {
    const buckets = bucketQueueRows([row({ status: "PAUSED_BY_HUMAN" })]);
    expect(buckets.running).toHaveLength(0);
    // 落在「排队中」而不是「最近结果」：它没被报成正在跑，就更不该显示成已结束。
    expect(buckets.recent).toHaveLength(0);
    expect(buckets.queued.map((r) => r.status)).toEqual(["PAUSED_BY_HUMAN"]);
  });

  it("单并发是现状但不是判据：多条 RUNNING 都留在跑动中一堆", () => {
    const buckets = bucketQueueRows([
      row({ id: "a", status: "RUNNING" }),
      row({ id: "b", status: "RUNNING" }),
    ]);
    expect(buckets.running).toHaveLength(2);
  });
});

describe("queuedWithPosition", () => {
  it("位次 1 = 提交最早的那条（入参是 createdAt 倒序）", () => {
    const early = row({ id: "early", status: "QUEUED", queuePosition: 1 });
    const late = row({ id: "late", status: "QUEUED", queuePosition: 2 });
    const ordered = queuedWithPosition([late, early]);
    expect(ordered.map((e) => [e.row.id, e.position])).toEqual([
      ["early", 1],
      ["late", 2],
    ]);
  });

  it("位次连续且从 1 起，不留空洞", () => {
    const rows = [
      row({ id: "c", status: "QUEUED", queuePosition: 3 }),
      row({ id: "b", status: "QUEUED", queuePosition: 2 }),
      row({ id: "a", status: "QUEUED", queuePosition: 1 }),
    ];
    expect(queuedWithPosition(rows).map((e) => e.position)).toEqual([1, 2, 3]);
  });

  it("分页只加载到第 61 位时仍显示完整队列位次，不重新从 1 编号", () => {
    const rows = [
      row({ id: "newer", status: "QUEUED", queuePosition: 62 }),
      row({ id: "older", status: "QUEUED", queuePosition: 61 }),
    ];
    expect(queuedWithPosition(rows).map((entry) => entry.position)).toEqual([61, 62]);
  });

  it("队列快照里已没有这一行时给 null，不按子集下标编造位次", () => {
    expect(queuedWithPosition([row({ id: "unknown", status: "QUEUED" })])[0]?.position).toBeNull();
  });

  it("超过窗口上限就截断（列表必须有上限）", () => {
    const many = Array.from({ length: QUEUED_WINDOW + 10 }, (_unused, index) =>
      row({ id: `q-${String(index)}`, status: "QUEUED", queuePosition: index + 1 }),
    );
    expect(queuedWithPosition(many)).toHaveLength(QUEUED_WINDOW);
  });
});

describe("estimateRemainingMs", () => {
  it("进度为 0 时不给数 —— 没有比例的估算都是编的", () => {
    expect(estimateRemainingMs(30_000, 0)).toBeNull();
  });

  it("进度已 100 时也不给数（它在收尾，报剩余只会跳）", () => {
    expect(estimateRemainingMs(60_000, 100)).toBeNull();
  });

  it("跑了 30 秒、完成 25% ⇒ 剩余约 90 秒", () => {
    expect(estimateRemainingMs(30_000, 25)).toBe(90_000);
  });

  it("读侧拿到 null 必须写「估算中」，不留空也不给假数", () => {
    expect(remainingText(null)).toBe("估算中");
    expect(remainingText(90_000)).toBe("约 01:30");
  });

  it("elapsedMs 为 null 的含义是没在跑，不是 0 秒", () => {
    expect(runningElapsedText(null)).toBe("尚未开跑");
    expect(runningElapsedText(65_000)).toBe("01:05");
  });
});

describe("离线文案三件套", () => {
  it("整页空态（离线且一条任务都没有）：只说没连上，不报排队数", () => {
    const state = offlineEmptyText();
    expect(state.title).toContain("未运行");
    expect(state.description).toContain("自动接上");
  });

  it("离线横幅（列表还在时）：说「不会开始」与自动接上，不整页替换", () => {
    const banner = offlineBannerText();
    expect(banner.title).toContain("未连接");
    expect(banner.description).toContain("暂时不会开始");
  });

  it("跑动中空位（在线有排队）：说清「还有几个」", () => {
    const hint = runningHintText(true, 3);
    expect(hint.title).toContain("刚跑完");
    expect(hint.description).toContain("3");
  });

  it("跑动中空位（在线全空）：给出「提交后会发生什么」", () => {
    expect(runningHintText(true, 0).description).toContain("出现在这里");
  });

  it("跑动中空位（离线）：不说「上一条刚跑完」（离线没跑完任何东西），不重复「未连接」", () => {
    const hint = runningHintText(false, 7);
    expect(hint.title).toBe("没有在跑的任务");
    expect(hint.title).not.toContain("刚跑完");
    expect(hint.description).not.toContain("未连接");
  });

  it("离线兜底跑动卡如实说明缺哪些明细，不留空格", () => {
    expect(offlineRunningCardNote()).toContain("未连接");
    expect(offlineRunningCardNote()).toContain("耗时与节点");
  });
});

describe("recentWithin", () => {
  it("最近结果按窗口截断", () => {
    const many = Array.from({ length: RECENT_WINDOW + 5 }, (_unused, index) =>
      row({ id: `r-${String(index)}`, status: "SUCCEEDED" }),
    );
    expect(recentWithin(many)).toHaveLength(RECENT_WINDOW);
  });
});

describe("reprintText", () => {
  it("带上重投要用的三项内容", () => {
    const text = reprintText(
      row({ status: "FAILED", prompt: "海岸黎明", workflowName: "SDXL 风光" }),
    );
    expect(text).toContain("海岸黎明");
    expect(text).toContain("SDXL 风光");
    expect(text).toContain("IMAGE");
  });

  it("不声称复制了参数 —— task.list 里没有参数表", () => {
    expect(reprintText(row({ status: "FAILED" }))).not.toContain("参数");
  });
});

describe("queueStats", () => {
  const now = new Date("2026-01-05T15:00:00Z");

  it("四格各数各的：跑动/排队按桶，完成/失败只数今天结束的终态行（取消不算）", () => {
    const buckets = bucketQueueRows([
      row({ id: "run", status: "RUNNING" }),
      row({ id: "q1", status: "QUEUED" }),
      row({ id: "q2", status: "QUEUED" }),
      row({ id: "ok-today", status: "SUCCEEDED", createdAt: new Date("2026-01-05T12:00:00Z") }),
      row({ id: "bad-today", status: "FAILED", createdAt: new Date("2026-01-05T13:00:00Z") }),
      row({ id: "ok-old", status: "SUCCEEDED", createdAt: new Date("2026-01-01T12:00:00Z") }),
      row({ id: "dead", status: "CANCELLED", createdAt: new Date("2026-01-05T14:00:00Z") }),
    ]);
    expect(queueStats(buckets, now)).toEqual({
      failedToday: 1,
      queued: 2,
      running: 1,
      succeededToday: 1,
    });
  });

  it("跨午夜任务按完成时间计入当天，不按创建时间误分", () => {
    const buckets = bucketQueueRows([
      row({
        id: "finished-today",
        status: "SUCCEEDED",
        createdAt: new Date(2026, 0, 4, 23, 59),
        finishedAt: new Date(2026, 0, 5, 0, 1),
      }),
      row({
        id: "finished-yesterday",
        status: "SUCCEEDED",
        createdAt: new Date(2026, 0, 5, 0, 1),
        finishedAt: new Date(2026, 0, 4, 23, 59),
      }),
    ]);
    expect(queueStats(buckets, now).succeededToday).toBe(1);
  });

  it("空列表四格全 0（不编数）", () => {
    expect(queueStats(bucketQueueRows([]), now)).toEqual({
      failedToday: 0,
      queued: 0,
      running: 0,
      succeededToday: 0,
    });
  });
});

describe("queueTaskDurationMs", () => {
  it("已结束任务从认领时刻算到完成时刻；未认领时从创建时刻算", () => {
    const task = row({
      status: "SUCCEEDED",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      claimedAt: new Date("2026-01-01T00:00:10Z"),
      finishedAt: new Date("2026-01-01T00:01:20Z"),
    });
    expect(queueTaskDurationMs(task)).toBe(70_000);
    expect(queueTaskDurationMs({ ...task, claimedAt: null })).toBe(80_000);
  });

  it("没有完成时刻就不编耗时", () => {
    expect(queueTaskDurationMs(row({ status: "RUNNING" }))).toBeNull();
  });
});

describe("queueStatsFromCounts（#5073 全量口径，不受 take=200 截断）", () => {
  it("服务端计数存在时四格直接取全量，窗口版只作兜底", () => {
    const fallback = { failedToday: 0, queued: 200, running: 0, succeededToday: 0 };
    expect(
      queueStatsFromCounts(
        { QUEUED: 737, RUNNING: 1, SUCCEEDED: 12, FAILED: 3 },
        { SUCCEEDED: 4, FAILED: 2 },
        fallback,
      ),
    ).toEqual({ failedToday: 2, queued: 737, running: 1, succeededToday: 4 });
  });

  it("今日失败计数把显式 TIMEOUT 并入失败档", () => {
    const fallback = { failedToday: 0, queued: 0, running: 0, succeededToday: 0 };
    expect(
      queueStatsFromCounts(
        { FAILED: 2, QUEUED: 1, TIMEOUT: 3 },
        { FAILED: 2, SUCCEEDED: 1, TIMEOUT: 3 },
        fallback,
      ),
    ).toEqual({ failedToday: 5, queued: 1, running: 0, succeededToday: 1 });
  });

  it("计数缺席（首帧）退回窗口版，不编数", () => {
    const fallback = { failedToday: 1, queued: 20, running: 2, succeededToday: 3 };
    expect(queueStatsFromCounts(undefined, undefined, fallback)).toEqual(fallback);
  });
});

describe("filterRowsByModelSelection（#5019 左树按模型过滤）", () => {
  const entries = [
    {
      kind: "image",
      label: "wan2.2",
      mode: "T2I",
      modelName: "wan2.2",
      value: "wf::tpl-1",
    },
    {
      kind: "image",
      label: "z-Image",
      mode: "T2I",
      modelName: "",
      value: "wf::tpl-2",
    },
  ];

  it("未选中（null）原样返回全部行", () => {
    const rows = [row({ id: "a", status: "QUEUED" }), row({ id: "b", status: "RUNNING" })];
    expect(filterRowsByModelSelection(rows, null, entries)).toHaveLength(2);
  });

  it("按叶子的模型标签过滤：modelName 对上叶子才留下", () => {
    const rows = [
      row({ id: "mine", modelName: "wan2.2", status: "QUEUED" }),
      row({ id: "other", modelName: "别的模型", status: "QUEUED" }),
    ];
    const kept = filterRowsByModelSelection(
      rows,
      { kind: "image", mode: "T2I", value: "wf::tpl-1" },
      entries,
    );
    expect(kept.map((r) => r.id)).toEqual(["mine"]);
  });

  it("无模型标签的本地工作流候选按工作流名匹配", () => {
    const rows = [
      row({ id: "z1", workflowName: "z-Image", status: "RUNNING" }),
      row({ id: "z2", workflowName: "别的", status: "RUNNING" }),
    ];
    const kept = filterRowsByModelSelection(
      rows,
      { kind: "image", mode: "T2I", value: "wf::tpl-2" },
      entries,
    );
    expect(kept.map((r) => r.id)).toEqual(["z1"]);
  });

  it("选中的叶子在树里找不到时不筛选（宁可多显示也不静默吞行）", () => {
    const rows = [row({ id: "a", status: "QUEUED" })];
    expect(
      filterRowsByModelSelection(rows, { kind: "image", mode: "T2I", value: "wf::gone" }, entries),
    ).toHaveLength(1);
  });
});
