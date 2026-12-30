import { describe, it, expect } from "vitest";
import {
  deriveFormatFlags,
  deriveLocalRootsHint,
  deriveSyncFlags,
  countBySource,
  filterPending,
  filterWorkflows,
  formatStorageUsage,
  formatStorageUsageDetail,
  isTechnicalName,
  SOURCE_LABELS,
  sourceOf,
  storageUsageByLocation,
  type PendingRow,
  type WorkflowRow,
} from "./workflow-library-config";

/* 覆盖 workflow-library-config.ts 的纯函数导出（原先从
 * WorkflowLibraryHelpers.tsx 抽出；该文件已随列表容器重构一并删除——
 * 其中的 JSX 组件全仓库已无消费方，见该文件尾部的删除说明）。 */

function makeRow(overrides: Partial<WorkflowRow> = {}): WorkflowRow {
  return {
    id: "wf-1",
    name: "demo",
    taskType: "t2i",
    createdAt: new Date("2026-08-01T00:00:00.000Z"),
    ...overrides,
  };
}

describe("deriveLocalRootsHint 空列表原因", () => {
  it("一个根都没解析到 → 提示去配 ComfyUI 路径", () => {
    expect(deriveLocalRootsHint(null)).toContain("没有解析到本地工作流目录");
    expect(deriveLocalRootsHint([])).toContain("没有解析到本地工作流目录");
  });

  it("全部根都不可访问 → 列出路径并提示核对安装路径", () => {
    const hint = deriveLocalRootsHint([
      { absPath: "D:/Comfy/workflows", exists: false, count: 0 },
      {
        absPath: "D:/Comfy/ComfyUI/workflows",
        exists: false,
        count: 0,
        error: "无法访问",
      },
    ]);
    expect(hint).toContain("不可访问");
    expect(hint).toContain("D:/Comfy/workflows");
  });

  it("根在但一个工作流文件都没有 → 指出目录里没有文件", () => {
    expect(
      deriveLocalRootsHint([{ absPath: "D:/Comfy/workflows", exists: true, count: 0 }]),
    ).toContain("没有工作流文件");
  });

  it("根可用且扫到文件 → 不算「因为目录有问题」，返回 null 走默认空态文案", () => {
    expect(
      deriveLocalRootsHint([{ absPath: "D:/Comfy/workflows", exists: true, count: 7 }]),
    ).toBeNull();
    // 多个根里只要有一个可用并扫到文件，也不归因到目录
    expect(
      deriveLocalRootsHint([
        { absPath: "D:/a", exists: false, count: 0 },
        { absPath: "D:/b", exists: true, count: 3 },
      ]),
    ).toBeNull();
  });
});

describe("deriveFormatFlags 格式标志推导", () => {
  it("新字段齐全时透传 hasRaw/usable", () => {
    expect(deriveFormatFlags(makeRow({ hasRaw: true, usable: true }))).toEqual({
      hasRaw: true,
      usable: true,
    });
  });

  it("RAW 原件缺失时不可执行", () => {
    expect(deriveFormatFlags(makeRow({ hasRaw: false, usable: false }))).toEqual({
      hasRaw: false,
      usable: false,
    });
  });

  it("停用行即使服务端给了 usable=true 也不复活（#5676）", () => {
    expect(deriveFormatFlags(makeRow({ enabled: false, hasRaw: true, usable: true }))).toEqual({
      hasRaw: true,
      usable: false,
    });
  });

  it("服务端没给 usable 时按 hasRaw 回填", () => {
    expect(deriveFormatFlags(makeRow({ hasRaw: true }))).toEqual({
      hasRaw: true,
      usable: true,
    });
    expect(deriveFormatFlags(makeRow({ hasRaw: false }))).toEqual({
      hasRaw: false,
      usable: false,
    });
  });

  it("无任何格式信息时视为有 RAW 原件、可执行", () => {
    expect(deriveFormatFlags(makeRow())).toEqual({
      hasRaw: true,
      usable: true,
    });
  });
});

describe("deriveSyncFlags 手动同步标志聚合", () => {
  it("在线行(无磁盘信息)为干净且不可同步", () => {
    expect(deriveSyncFlags(makeRow())).toEqual({
      dirty: false,
      missing: false,
      canResync: false,
    });
  });

  it("磁盘文件有更新(diskDirty)时 dirty 且可 resync", () => {
    expect(deriveSyncFlags(makeRow({ diskDirty: true }))).toEqual({
      dirty: true,
      missing: false,
      canResync: true,
    });
  });

  it("磁盘文件丢失(diskMissing)时标记 missing 但不可 resync", () => {
    expect(deriveSyncFlags(makeRow({ diskMissing: true }))).toEqual({
      dirty: false,
      missing: true,
      canResync: false,
    });
  });

  it("同时 dirty 与 missing 时 canResync 跟随 dirty", () => {
    expect(deriveSyncFlags(makeRow({ diskDirty: true, diskMissing: true }))).toEqual({
      dirty: true,
      missing: true,
      canResync: true,
    });
  });

  it("diskDirty 为 undefined 等 falsy 值时视为 false", () => {
    const flags = deriveSyncFlags(makeRow({ diskDirty: undefined }));
    expect(flags.dirty).toBe(false);
    expect(flags.canResync).toBe(false);
  });
});

describe("isTechnicalName 技术文件名识别", () => {
  it("空串返回 false", () => {
    expect(isTechnicalName("")).toBe(false);
  });

  it("小写字母/数字/下划线组合返回 true", () => {
    expect(isTechnicalName("my_model_v2")).toBe(true);
    expect(isTechnicalName("123")).toBe(true);
  });

  it("含大写、空格、连字符或点的名称返回 false", () => {
    expect(isTechnicalName("MyModel")).toBe(false);
    expect(isTechnicalName("my model")).toBe(false);
    expect(isTechnicalName("my-model")).toBe(false);
    expect(isTechnicalName("model.json")).toBe(false);
  });

  it("长度 38 以内且全小写视为技术名,超过 38 视为描述性名称", () => {
    expect(isTechnicalName("a".repeat(38))).toBe(true);
    expect(isTechnicalName("a".repeat(39))).toBe(false);
  });
});

describe("filterPending 待载入行筛选（#4465 / #6534 多选）", () => {
  const pending: Array<PendingRow> = [
    { id: "p-1", name: "alpha", sourcePath: "D:/w/alpha.json" },
    { id: "p-2", name: "beta", sourcePath: "D:/w/beta.json" },
  ];
  const base = {
    model: "all",
    search: "",
    sources: ["disk", "official", "cloud"],
    types: ["image", "video", "audio"],
  } as const;

  it("无筛选时全量返回；搜索按名称匹配", () => {
    expect(filterPending(pending, base)).toEqual(pending);
    expect(filterPending(pending, { ...base, search: "alp" })).toEqual([pending[0]!]);
  });

  it("只勾「官方 / 云端」（没勾磁盘）→ 磁盘待载入项整块隐藏（既有口径）", () => {
    expect(filterPending(pending, { ...base, sources: ["official"] })).toEqual([]);
    expect(filterPending(pending, { ...base, sources: ["cloud"] })).toEqual([]);
  });

  it("类型收窄 / 模型筛选激活 → 待载入项隐藏（与计数口径一致：不进具体分类）", () => {
    expect(filterPending(pending, { ...base, types: ["video"] })).toEqual([]);
    expect(filterPending(pending, { ...base, types: ["image"] })).toEqual([]);
    expect(filterPending(pending, { ...base, model: "z-Image" })).toEqual([]);
  });

  it("勾了磁盘（含全勾）→ 待载入项保留（它们本来就来自磁盘）", () => {
    expect(filterPending(pending, { ...base, sources: ["disk"] })).toEqual(pending);
    expect(filterPending(pending, base)).toEqual(pending);
  });
});

describe("来源三分（#5394）：磁盘 / 官方 / 云端", () => {
  const disk = makeRow({ id: "d", name: "disk-wf", source: "disk", sourcePath: "D:/w/d.json" });
  const official = makeRow({
    id: "o",
    name: "official-wf",
    source: "official",
    origin: "official",
  });
  const cloud = makeRow({ id: "c", name: "cloud-wf", source: "cloud", origin: "cloud" });

  it("sourceOf 按服务端 source 三分；缺省时按 sourcePath + origin 兜底", () => {
    expect(sourceOf(disk)).toBe("disk");
    expect(sourceOf(official)).toBe("official");
    expect(sourceOf(cloud)).toBe("cloud");
    expect(sourceOf(makeRow({ sourcePath: "D:/w/x.json" }))).toBe("disk");
    expect(sourceOf(makeRow({ origin: "official" }))).toBe("official");
    expect(sourceOf(makeRow())).toBe("cloud");
    expect(sourceOf(makeRow({ source: "local-pending" }))).toBe("disk");
  });

  it("统一命名：磁盘 / 官方 / 云端（树、徽标、页签共用）", () => {
    expect(SOURCE_LABELS).toEqual({ disk: "磁盘", official: "官方", cloud: "云端" });
  });

  it("countBySource 三分计数，待载入项只计入 disk", () => {
    const pending: Array<PendingRow> = [{ id: "p", name: "p", sourcePath: "D:/w/p.json" }];
    expect(countBySource([disk, official, cloud], pending)).toEqual({
      all: 4,
      disk: 2,
      official: 1,
      cloud: 1,
    });
  });

  it("filterWorkflows 按来源多选筛选", () => {
    const base = { model: "all", search: "", types: ["image", "video", "audio"] } as const;
    expect(filterWorkflows([disk, official, cloud], { ...base, sources: ["disk"] })).toEqual([
      disk,
    ]);
    expect(filterWorkflows([disk, official, cloud], { ...base, sources: ["official"] })).toEqual([
      official,
    ]);
    expect(filterWorkflows([disk, official, cloud], { ...base, sources: ["cloud"] })).toEqual([
      cloud,
    ]);
    /* 多选并集：勾磁盘 + 云端 → 两条都在（顺序按排序，这里只断言集合）。 */
    expect(
      filterWorkflows([disk, official, cloud], { ...base, sources: ["disk", "cloud"] })
        .map((row) => row.id)
        .sort(),
    ).toEqual(["c", "d"]);
    /* 全勾 = 不筛该维（等价旧「全部」）。 */
    expect(
      filterWorkflows([disk, official, cloud], { ...base, sources: ["disk", "official", "cloud"] }),
    ).toHaveLength(3);
  });
});

describe("两个落点各自装了什么工作流（#5686）", () => {
  const disk = (id: string, taskType: string) =>
    makeRow({ id, name: id, taskType, source: "disk", sourcePath: `D:/w/${id}.json` });
  const cloud = (id: string, taskType: string) =>
    makeRow({ id, name: id, taskType, source: "cloud", origin: "cloud" });
  const official = (id: string, taskType: string) =>
    makeRow({ id, name: id, taskType, source: "official", origin: "official" });

  /* 条数相同的用途之间按**当前区域设置**的字典序排（`compareText`）—— 那条顺序
   * 随运行环境的 ICU 而变（本机中文拼音序 ≠ CI 机码位序），所以这里只断言「条数
   * 降序 + 同条数那几堆是谁」，不断言同条数之间的先后。 */
  const labelsOf = (kinds: Array<{ count: number; label: string }>) =>
    kinds.map((kind) => kind.label).sort();

  it("数据库那栏数库里全部（磁盘导入 + 云端 + 官方），磁盘那栏数目录里的文件（磁盘来源 + 未导入）", () => {
    const usage = storageUsageByLocation(
      [disk("d1", "T2I"), cloud("c1", "T2I"), official("o1", "T2V")],
      2,
    );
    expect(usage.database.total).toBe(3);
    /* 磁盘 = 1 个已导入的磁盘来源行 + 2 个未导入 pending = 目录里共 3 个文件。 */
    expect(usage.disk.total).toBe(3);
    expect(labelsOf(usage.database.kinds)).toEqual(["文生图", "文生视频"]);
    expect(usage.disk.kinds).toEqual([]);
  });

  it("用途按条数降序；条数相同的那几堆各算一堆", () => {
    const usage = storageUsageByLocation([
      cloud("a", "T2I"),
      cloud("b", "T2I"),
      cloud("c", "I2I"),
      cloud("d", "T2V"),
    ]);
    /* 条数多的那堆排在前面 —— 这一条与区域设置无关。 */
    expect(usage.database.kinds[0]).toEqual({ count: 2, label: "文生图" });
    expect(usage.database.kinds.slice(1)).toEqual(
      expect.arrayContaining([
        { count: 1, label: "图像编辑" },
        { count: 1, label: "文生视频" },
      ]),
    );
    expect(usage.database.kinds).toHaveLength(3);
  });

  it("码先归一：大小写不同的同一个码算同一类（t2i 与 T2I）", () => {
    const usage = storageUsageByLocation([cloud("a", "t2i"), cloud("b", "T2I")]);
    expect(usage.database.kinds).toEqual([{ count: 2, label: "文生图" }]);
  });

  it("没有 taskType 的行算「未配置模式」；认不出的自定义码原样显示", () => {
    const usage = storageUsageByLocation([
      makeRow({ id: "x", name: "x", taskType: "", source: "cloud", origin: "cloud" }),
      makeRow({ id: "y", name: "y", taskType: "MY-CUSTOM", source: "cloud", origin: "cloud" }),
    ]);
    expect(labelsOf(usage.database.kinds)).toEqual(["MY-CUSTOM", "未配置模式"]);
    expect(usage.database.kinds.every((kind) => kind.count === 1)).toBe(true);
  });

  it("一行简述：总数 + 前三类用途，其余折成「另 N 类」", () => {
    /* 各堆条数各不相同 ⇒ 顺序与区域设置无关，逐字可断言。 */
    const usage = storageUsageByLocation([
      cloud("a", "T2I"),
      cloud("b", "T2I"),
      cloud("c", "T2I"),
      cloud("d", "T2I"),
      cloud("e", "I2I"),
      cloud("f", "I2I"),
      cloud("g", "I2I"),
      cloud("h", "T2V"),
      cloud("i", "T2V"),
      cloud("j", "Upscale"),
    ]);
    expect(formatStorageUsage(usage.database)).toBe(
      "共 10 个 · 文生图 4 · 图像编辑 3 · 文生视频 2 · 另 1 类",
    );
  });

  it("空落点说「暂无工作流」；明细那份不折「另 N 类」", () => {
    const empty = storageUsageByLocation([]);
    expect(formatStorageUsage(empty.disk)).toBe("暂无工作流");
    const usage = storageUsageByLocation([
      cloud("a", "T2I"),
      cloud("b", "T2I"),
      cloud("c", "T2I"),
      cloud("d", "T2I"),
      cloud("e", "I2I"),
      cloud("f", "I2I"),
      cloud("g", "I2I"),
      cloud("h", "T2V"),
      cloud("i", "T2V"),
      cloud("j", "Upscale"),
    ]);
    expect(formatStorageUsageDetail(usage.database)).toBe(
      "共 10 个 · 文生图 4 · 图像编辑 3 · 文生视频 2 · 超分放大 1",
    );
  });
});
