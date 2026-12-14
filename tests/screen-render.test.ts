/**
 * 逐界面设计审计 · 渲染态层的自测（ISSUE #6134，规范 03 §3.16.4）。
 *
 * 测四样东西，四样的失败形态各不相同：
 *
 * ① **导航计划**（读真仓库的界面清单）—— 清单里每一屏都要有且只有一种到达方式。
 *    失效形态是「新增一屏而这里没跟上 ⇒ 那一屏要么静默跳过、要么每轮都导航失败」。
 * ② **派生函数**（纯函数）—— 该报的报、不该报的不报；失效形态是误报。
 * ③ **页内探针的自包含** —— 它们被序列化进浏览器执行，引用模块作用域就会在页面里抛
 *    `ReferenceError`，而 Node 侧一点事没有。失效形态是「用例全绿、真跑才炸」。
 * ④ **口径**（报告与 CLI）—— 没探到的屏必须被念出来，候选必须被标成候选。
 *
 * 页内探针在 DOM 里怎么读，另见 `tests/screen-render-page.test.ts`（happy-dom 档）。
 */
import { describe, expect, it } from "vitest";

import { createRequire } from "node:module";

import { countBy, renderReport } from "../scripts/devtools/screen-render-report.mjs";
import { navNamePattern } from "../scripts/devtools/screen-render-nav.mjs";
import * as derive from "../scripts/devtools/screen-render-derive.mjs";
import {
  DEFAULT_MAX_TABS,
  buildStates,
  main,
  parseArgs,
  planFor,
  reportFileName,
  selectScreens,
  slugFor,
  usage,
} from "../scripts/devtools/screen-render.mjs";
import * as probes from "../scripts/devtools/screen-render-probes.mjs";
import * as mediaProbes from "../scripts/devtools/screen-render-media-probes.mjs";
import {
  MATRIX_SIZES,
  matrixSizesLabel,
  summarizeMatrix,
} from "../scripts/devtools/screen-render-matrix.mjs";
import type { Candidate } from "../scripts/devtools/screen-render-derive.mjs";
import type { BoxReading } from "../scripts/devtools/screen-render-probes.mjs";
import type { Reading } from "../scripts/devtools/screen-render.mjs";

const requireCjs = createRequire(import.meta.url);

function makeReading(overrides: Partial<Reading> = {}): Reading {
  return {
    id: "home",
    kind: "view",
    label: "首页",
    forcedColors: null,
    matrix: null,
    own: [],
    page: null,
    partial: null,
    reason: null,
    reducedMotion: null,
    scrollers: [],
    shots: {},
    shell: [],
    smallTargets: [],
    states: ["dark"],
    status: "probed",
    style: null,
    tabs: null,
    themes: ["dark"],
    ...overrides,
  };
}

/** 清单派生件（`screen-inventory.cjs`，与静态层同一份）。 */
type InventoryModule = {
  buildInventory: () => {
    drift: Array<string>;
    missing: Array<string>;
    screens: Array<{
      entry: string | null;
      files: Array<string>;
      id: string;
      kind: string;
      label: string;
    }>;
  };
};

function isInventoryModule(value: unknown): value is InventoryModule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return "buildInventory" in value && typeof value.buildInventory === "function";
}

const loadedInventory: unknown = requireCjs("../scripts/gates/screen-inventory.cjs");
if (!isInventoryModule(loadedInventory)) {
  throw new Error("界面清单派生件的出口形状不对（缺 buildInventory）");
}
const inventoryModule = loadedInventory;

describe("参数解析", () => {
  it("缺省：两态、1440×900、截图、自己起应用、最多 400 次 Tab", () => {
    const args = parseArgs([]);
    expect(args.theme).toBe("both");
    expect(args.width).toBe(1440);
    expect(args.height).toBe(900);
    expect(args.shots).toBe(true);
    expect(args.startServer).toBe(true);
    expect(args.maxTabs).toBe(DEFAULT_MAX_TABS);
    expect(args.screen).toBeNull();
    expect(args.json).toBe(false);
    expect(args.help).toBe(false);
    expect(args.forcedColors).toBe(false);
    expect(args.reducedMotion).toBe(false);
    expect(args.matrix).toBe(false);
  });

  it("两个媒体档默认关、点名才开（不改变缺省的那两态）", () => {
    expect(parseArgs(["--forced-colors"]).forcedColors).toBe(true);
    expect(parseArgs(["--reduced-motion"]).reducedMotion).toBe(true);
    expect(parseArgs(["--forced-colors", "--reduced-motion"])).toMatchObject({
      forcedColors: true,
      reducedMotion: true,
      theme: "both",
    });
    expect(usage()).toContain("--forced-colors");
    expect(usage()).toContain("--reduced-motion");
    expect(usage()).toContain("--matrix");
    expect(usage()).toContain(matrixSizesLabel());
  });

  it("状态表：缺省两态；点名媒体档后追加，第一态仍是全套", () => {
    expect(buildStates({ forcedColors: false, reducedMotion: false, theme: "both" })).toEqual([
      { forcedColors: false, full: true, label: "dark", reducedMotion: false, theme: "dark" },
      { forcedColors: false, full: false, label: "light", reducedMotion: false, theme: "light" },
    ]);
    const withMedia = buildStates({ forcedColors: true, reducedMotion: true, theme: "dark" });
    expect(withMedia.map((state) => state.label)).toEqual([
      "dark",
      "forced-colors",
      "reduced-motion",
    ]);
    expect(withMedia[1]).toMatchObject({ forcedColors: true, full: false, theme: "dark" });
    expect(withMedia[2]).toMatchObject({ reducedMotion: true, full: false, theme: "dark" });
    // 媒体档不做全套读数（几何 / 焦点只在第一态读一遍）。
    expect(withMedia.slice(1).every((state) => state.full === false)).toBe(true);
  });

  it("主题只认 light / dark / both，其余回落 both", () => {
    expect(parseArgs(["--theme", "light"]).theme).toBe("light");
    expect(parseArgs(["--theme", "dark"]).theme).toBe("dark");
    expect(parseArgs(["--theme", "both"]).theme).toBe("both");
    expect(parseArgs(["--theme", "neon"]).theme).toBe("both");
  });

  it("--no-shots / --no-server / --json / --screen 各管一格", () => {
    expect(parseArgs(["--no-shots"]).shots).toBe(false);
    expect(parseArgs(["--no-server"]).startServer).toBe(false);
    expect(parseArgs(["--json"]).json).toBe(true);
    expect(parseArgs(["--screen", "assets"]).screen).toBe("assets");
    // 建空项目会写库：缺省关，点名才开；帮助文本要把这件事念出来。
    expect(parseArgs([]).seedEmptyProject).toBe(false);
    expect(parseArgs(["--seed-empty-project"]).seedEmptyProject).toBe(true);
    expect(usage()).toContain("会写库");
  });
});

describe("导航计划：清单里每一屏都有且只有一种到达方式", () => {
  it("真仓库的界面清单（读 screen-inventory.cjs）", () => {
    const inventory = inventoryModule.buildInventory();
    expect(inventory.missing).toEqual([]);
    expect(inventory.drift).toEqual([]);
    expect(inventory.screens.length).toBeGreaterThanOrEqual(47);
    for (const screen of inventory.screens) {
      const plan = planFor(screen);
      const ways = [
        plan.route,
        plan.navLabel,
        plan.railLabel,
        plan.open,
        plan.unreachable,
        // 外壳不用点任何东西：站上工作区即可读到。
        plan.own === "shell" ? "shell" : null,
      ].filter((way) => way !== null);
      expect(ways, `${screen.id} 的到达方式`).toHaveLength(1);
      expect(plan.id).toBe(screen.id);
    }
  });

  it("走路由的屏：首页 / 设置 / 控件总览 / 工坊", () => {
    const home = planFor({ id: "home", kind: "view", label: "首页" });
    expect(home.route).toBe("/");
    expect(home.own).toBe("view");
    const settings = planFor({ id: "settings", kind: "view", label: "设置" });
    expect(settings.route).toBe("/settings");
    expect(settings.hash).toBeNull();
    expect(planFor({ id: "uiKit", kind: "view", label: "UI 控件总览" }).route).toBe("/ui-kit");
    expect(planFor({ id: "workshop", kind: "view", label: "工坊" }).route).toBe("/workshop");
  });

  it("设置分区：同一条路由 + 分区锚点", () => {
    const plan = planFor({ id: "settings:comfyui", kind: "section", label: "设置·创作后端" });
    expect(plan.route).toBe("/settings");
    expect(plan.hash).toBe("settings-comfyui");
    expect(plan.own).toBe("view");
  });

  it("工作区视图：站在 /workspace 上点侧栏那一项", () => {
    const plan = planFor({ id: "models", kind: "view", label: "模型" });
    expect(plan.route).toBeNull();
    expect(plan.workspace).toBe(true);
    expect(plan.navLabel).toBe("模型");
    expect(plan.railLabel).toBeNull();
    expect(plan.open).toBeNull();
    // 侧栏「项目」分组头行兼作「所有项目」视图的入口（ISSUE #6232）。
    expect(planFor({ id: "works", kind: "view", label: "项目" }).navLabel).toBe("项目");
  });

  it("项目级视图：先进项目，再点左侧列表里的那一项", () => {
    const plan = planFor({ id: "canvas", kind: "view", label: "画布" });
    expect(plan.navLabel).toBeNull();
    expect(plan.railLabel).toBe("画布");
    // 「主页」在项目页左侧列表里叫「概览」—— 名字取自那里，不取自导航注册表。
    expect(planFor({ id: "project", kind: "view", label: "主页" }).railLabel).toBe("概览");
  });

  it("附属界面：声明打开动作，读的是浮层里的", () => {
    const palette = planFor({ id: "surface:command-palette", kind: "surface", label: "命令面板" });
    expect(palette.open).toBe("palette");
    expect(palette.own).toBe("overlay");
    expect(palette.navLabel).toBeNull();
    /* 视频队列弹窗从队列屏顶栏打开（ISSUE #6165）：不再是「运行期到不了」。 */
    const videoQueue = planFor({
      id: "surface:video-queue",
      kind: "surface",
      label: "视频队列弹窗",
    });
    expect(videoQueue.open).toBe("video-queue");
    expect(videoQueue.own).toBe("overlay");
    expect(videoQueue.navLabel).toBeNull();
    expect(videoQueue.unreachable).toBeNull();
    // 应用外壳没有「打开」这个动作：它读的是外壳自己那一摊。
    const shell = planFor({ id: "surface:shell", kind: "surface", label: "应用外壳" });
    expect(shell.own).toBe("shell");
    expect(shell.navLabel).toBeNull();
    expect(shell.open).toBeNull();
  });

  it("运行期到不了的屏写明原因，而不是静默少一屏", () => {
    const plan = planFor({ id: "surface:agent-review", kind: "surface", label: "镜头评审弹窗" });
    expect(plan.unreachable).toContain("Agent 运行数据");
    expect(plan.route).toBeNull();
    expect(plan.open).toBeNull();
  });
});

describe("挑屏与文件名", () => {
  const screens = [
    { id: "models", kind: "view", label: "模型" },
    { id: "settings:logs", kind: "section", label: "设置·日志" },
    { id: "surface:logs", kind: "surface", label: "日志面板" },
  ];

  it("不给名字 = 全部；id 精确；中文名包含", () => {
    expect(selectScreens(screens, null)).toHaveLength(3);
    expect(selectScreens(screens, "models").map((s) => s.id)).toEqual(["models"]);
    expect(selectScreens(screens, "日志").map((s) => s.id)).toEqual([
      "settings:logs",
      "surface:logs",
    ]);
    expect(selectScreens(screens, "surface").map((s) => s.id)).toEqual(["surface:logs"]);
    expect(selectScreens(screens, "不存在的屏")).toEqual([]);
  });

  it("界面 id 转文件名片段", () => {
    expect(slugFor("settings:appearance")).toBe("settings-appearance");
    expect(slugFor("surface:shell")).toBe("surface-shell");
    expect(slugFor("uiKit")).toBe("uiKit");
  });

  it("读数落盘在 log/design-audit/ 下，按时间戳命名", () => {
    const file = reportFileName(new Date("2026-01-02T03:04:05.678Z"));
    expect(file.replaceAll("\\", "/")).toBe(
      "log/design-audit/render-2026-01-02T03-04-05-678Z.json",
    );
  });
});

describe("页内探针必须自包含（序列化进浏览器后模块作用域不存在）", () => {
  const inPage = [
    probes.installDomRuntime,
    probes.censusDom,
    probes.listFocusables,
    probes.readActive,
    probes.focusFirst,
    probes.focusAfterFrames,
    probes.blurCompare,
    probes.describeTargets,
    probes.releaseFocus,
    probes.freezeTransitions,
    mediaProbes.probeForcedColors,
    mediaProbes.probeReducedMotion,
  ];

  it.for(inPage)("%s 不引用模块作用域里的名字", (fn) => {
    const source = String(fn);
    expect(source).not.toMatch(/\bINTERACTIVE_SELECTOR_SOURCE\b/u);
    expect(source).not.toMatch(/\bpageApi\b/u);
    expect(source).not.toMatch(/\bMIN_TARGET_PX\b/u);
    expect(source).not.toMatch(/\bprobes\./u);
  });

  it("运行时的全局名字在导出常量与安装器里是同一个字面量", () => {
    expect(probes.PAGE_RUNTIME_KEY).toBe("__designAudit");
    expect(String(probes.installDomRuntime)).toContain("__designAudit");
    expect(String(probes.censusDom)).toContain("__designAudit");
  });
});

describe("派生：实测命中区（读数，不是判据）", () => {
  const census = {
    interactive: [
      { h: 32, name: "主按钮", path: "button", region: "view", w: 96 },
      { h: 18, name: "日志面板", path: "button:nth(2)", region: "shell", w: 22 },
      { h: 24, name: "刚好", path: "button:nth(3)", region: "view", w: 24 },
      { h: 28, name: "窄", path: "button:nth(4)", region: "view", w: 12 },
    ],
  };

  it("宽或高任一低于 24px 的才算；刚好 24 不算", () => {
    const found = derive.deriveSmallTargets(census);
    expect(found.map((item) => item.name)).toEqual(["日志面板", "窄"]);
  });

  it("底线可传参；没有普查结果就没有读数", () => {
    expect(derive.deriveSmallTargets(census, 32).map((item) => item.name)).toEqual([
      "日志面板",
      "刚好",
      "窄",
    ]);
    expect(derive.deriveSmallTargets(null)).toEqual([]);
  });
});

describe("派生：真截断 —— 裁了而且真放不下的才算", () => {
  const text = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    ch: 16,
    color: "",
    cw: 120,
    ellipsis: true,
    fontFamily: "",
    fontSize: "12px",
    fontWeight: "400",
    h: 16,
    lineClamp: "",
    overflowX: "hidden",
    path: "span",
    region: "view",
    sh: 16,
    sw: 120,
    tag: "span",
    text: "很长的模型名称",
    w: 120,
    way: false,
    ...overrides,
  });

  it("带省略号且确实放不下 ⇒ P2 候选，证据里有可见宽 / 需要宽", () => {
    const found = derive.deriveTruncated({ text: [text({ sw: 260 })] });
    expect(found).toHaveLength(1);
    expect(found[0]?.rule).toBe("truncated-text");
    expect(found[0]?.level).toBe("P2");
    expect(found[0]?.reason).toContain("可见 120px，需要 260px");
    expect(found[0]?.reason).toContain("没有看全入口");
  });

  it("没有省略号、被直接切掉 ⇒ P1（字被吃了一半而没有任何提示）", () => {
    const found = derive.deriveTruncated({
      text: [text({ ellipsis: false, sw: 260 })],
    });
    expect(found[0]?.level).toBe("P1");
    expect(found[0]?.reason).toContain("无省略号直接切掉");
  });

  it("放得下、或者元素自己不裁 ⇒ 不报", () => {
    expect(derive.deriveTruncated({ text: [text({ sw: 120 })] })).toEqual([]);
    expect(
      derive.deriveTruncated({
        text: [text({ ellipsis: false, overflowX: "visible", sw: 260 })],
      }),
    ).toEqual([]);
  });

  it("多行截断按高度判；有看全入口的在证据里写明", () => {
    const found = derive.deriveTruncated({
      text: [text({ ch: 32, lineClamp: "2", sh: 80, way: true })],
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.reason).toContain("高 32px，需要 80px");
    expect(found[0]?.reason).toContain("有看全入口");
    // 候选带上原文：报告里要能一眼看出截的是哪段字。
    expect(found[0]?.name).toBe("「很长的模型名称」");
  });

  it("可见面不足 8px 的是「被收起来」（折叠侧栏的标签），不算截断", () => {
    expect(derive.deriveTruncated({ text: [text({ cw: 1, sw: 98 })] })).toEqual([]);
    expect(derive.deriveTruncated({ text: [text({ ch: 1, sw: 98 })] })).toEqual([]);
  });
});

describe("派生：样式统计（真实渲染出的那几种）", () => {
  const census = {
    text: [
      { color: "#111", fontFamily: "Inter", fontSize: "14px", fontWeight: "400" },
      { color: "#111", fontFamily: "Inter", fontSize: "14px", fontWeight: "400" },
      { color: "#111", fontFamily: "Inter", fontSize: "14px", fontWeight: "600" },
      { color: "#666", fontFamily: "Inter", fontSize: "12px", fontWeight: "400" },
    ],
  };

  it("按字号 / 字重 / 文字色计数，最大那一对占比可读", () => {
    const style = derive.deriveStyleStats(census);
    expect(style.fontSizes).toEqual([
      ["14px", 3],
      ["12px", 1],
    ]);
    expect(style.weights).toBe(2);
    expect(style.colors).toBe(2);
    expect(style.topPairShare).toBe(0.5);
    expect(style.textElements).toBe(4);
  });

  it("没有文字的一屏不除零", () => {
    expect(derive.deriveStyleStats({ text: [] }).topPairShare).toBe(0);
    expect(derive.deriveStyleStats(null).fontSizes).toEqual([]);
  });
});

describe("派生：同容器间距聚类（§3.14.2 的输入）", () => {
  const box = (overrides: Partial<BoxReading> = {}) => ({
    h: 20,
    parent: "row",
    path: "row > div",
    region: "view",
    sibling: 0,
    tag: "div",
    text: false,
    w: 10,
    x: 0,
    y: 0,
    ...overrides,
  });

  it("同一容器出现第 3 种间距 ⇒ 一条候选；两种不报", () => {
    const three = derive.deriveSiblingSpacing({
      boxes: [
        box({ path: "a", sibling: 0, x: 0 }),
        box({ path: "b", sibling: 1, x: 18 }),
        box({ path: "c", sibling: 2, x: 40 }),
        box({ path: "d", sibling: 3, x: 66 }),
      ],
    });
    expect(three.candidates).toHaveLength(1);
    expect(three.candidates[0]?.rule).toBe("sibling-spacing");
    expect(three.candidates[0]?.level).toBe("P2");
    expect(three.candidates[0]?.reason).toContain("3 种间距：8px×1 · 12px×1 · 16px×1");
    const two = derive.deriveSiblingSpacing({
      boxes: [
        box({ path: "a", sibling: 0, x: 0 }),
        box({ path: "b", sibling: 1, x: 18 }),
        box({ path: "c", sibling: 2, x: 40 }),
      ],
    });
    expect(two.candidates).toEqual([]);
  });

  it("亚像素抖动不算第 3 种间距（31 / 32 / 33 → 同一个 32px）", () => {
    const found = derive.deriveSiblingSpacing({
      boxes: [
        box({ path: "a", sibling: 0, x: 0 }),
        box({ path: "b", sibling: 1, x: 41 }),
        box({ path: "c", sibling: 2, x: 83 }),
        box({ path: "d", sibling: 3, x: 126 }),
      ],
    });
    expect(found.candidates).toEqual([]);
  });

  it("竖排取上下间距；不同父元素不混在一组", () => {
    const found = derive.deriveSiblingSpacing({
      boxes: [
        box({ h: 20, path: "a", sibling: 0, w: 100, x: 0, y: 0 }),
        box({ h: 20, path: "b", sibling: 1, w: 100, x: 0, y: 28 }),
        box({ h: 20, path: "c", sibling: 2, w: 100, x: 0, y: 60 }),
        box({ h: 20, path: "d", sibling: 3, w: 100, x: 0, y: 96 }),
        box({ h: 20, parent: "other", path: "e", sibling: 0, x: 0 }),
        box({ h: 20, parent: "other", path: "f", sibling: 1, x: 300 }),
      ],
    });
    expect(found.candidates[0]?.reason).toContain("3 种间距：8px×1 · 12px×1 · 16px×1");
    expect(found.stats.containers).toBe(2);
  });
});

describe("派生：同排近似对齐（§3.14.3 的输入）", () => {
  const box = (overrides: Partial<BoxReading> = {}) => ({
    h: 20,
    parent: "row",
    path: "row > div",
    region: "view",
    sibling: 0,
    tag: "div",
    text: false,
    w: 10,
    x: 0,
    y: 0,
    ...overrides,
  });

  it("左缘差 2px ⇒ 一条「差一点对齐」；差 6px 不按近似报", () => {
    const near = derive.deriveNearAlignment({
      boxes: [
        box({ path: "a", sibling: 0, x: 100 }),
        box({ path: "b", sibling: 1, x: 102 }),
        box({ path: "c", sibling: 2, x: 103 }),
      ],
    });
    expect(near.candidates).toHaveLength(1);
    expect(near.candidates[0]?.rule).toBe("near-alignment");
    expect(near.candidates[0]?.path).toBe("a");
    expect(near.candidates[0]?.reason).toContain("左缘与同排中位线差 2px");
    const far = derive.deriveNearAlignment({
      boxes: [box({ path: "a", sibling: 0, x: 100 }), box({ path: "b", sibling: 1, x: 106 })],
    });
    expect(far.candidates).toEqual([]);
  });

  it("基线（底缘近似）只对直接承载文字的元素读", () => {
    const found = derive.deriveNearAlignment({
      boxes: [
        box({ path: "a", sibling: 0, text: true, x: 0, y: 10 }),
        box({ path: "b", sibling: 1, text: true, x: 0, y: 12 }),
        box({ path: "c", sibling: 2, text: false, x: 0, y: 30 }),
      ],
    });
    expect(found.candidates).toHaveLength(1);
    expect(found.candidates[0]?.reason).toContain("基线（底缘近似）");
  });
});

describe("焦点判读", () => {
  it("控件与带 tabindex 的容器分开", () => {
    expect(derive.focusKindOf("button", "")).toBe("control");
    expect(derive.focusKindOf("div", "tab")).toBe("control");
    expect(derive.focusKindOf("div", "")).toBe("container");
  });

  it("聚焦前后签名相同 ⇒ 看不见环；不同 ⇒ 看得见", () => {
    expect(derive.judgeFocus({ focusVisible: true, sig: "a" }, "a").visible).toBe(false);
    expect(derive.judgeFocus({ focusVisible: true, sig: "a" }, "b").visible).toBe(true);
  });

  it("判不了的两档各自说出来：:focus-visible 不命中（不计）/ 没有底片（待补）", () => {
    const notMatching = derive.judgeFocus({ focusVisible: false, sig: "a" }, "a");
    expect(notMatching.visible).toBe(true);
    expect(notMatching.reason).toContain("不计");
    const noBase = derive.judgeFocus({ focusVisible: true, sig: "a" }, undefined);
    expect(noBase.visible).toBeNull();
  });

  it("三连拍：聚焦态或再聚焦态任一不同于 blur 态 ⇒ 有变化", () => {
    expect(derive.judgeBlurCompare({ again: "x", blurred: "x", focused: "x" })).toBe(false);
    expect(derive.judgeBlurCompare({ again: "y", blurred: "x", focused: "x" })).toBe(true);
    expect(derive.judgeBlurCompare(null)).toBeNull();
  });
});

describe("归属拆分与外壳归并", () => {
  it("一屏的候选按 view / shell / 其它拆开", () => {
    const findings: Array<Candidate> = [
      { key: "a", level: "P0", path: "a", reason: "", region: "view", rule: "focus-ring" },
      { key: "b", level: "P1", path: "b", reason: "", region: "shell", rule: "axe:color-contrast" },
      { key: "c", level: "P2", path: "c", reason: "", region: "overlay", rule: "truncated-text" },
    ];
    const parts = derive.splitByRegion(findings, "view");
    expect(parts.own.map((item) => item.path)).toEqual(["a"]);
    expect(parts.shell.map((item) => item.path)).toEqual(["b"]);
    expect(parts.other.map((item) => item.path)).toEqual(["c"]);
  });

  it("同一个外壳控件在多屏出现 ⇒ 归成一条 + 那串屏名", () => {
    const shellFinding: Candidate = {
      key: "button|||日志面板",
      level: "P0",
      path: "main > button",
      reason: "r",
      region: "shell",
      rule: "focus-ring",
    };
    const merged = derive.mergeShell([
      { id: "home", shell: [shellFinding] },
      { id: "models", shell: [shellFinding, { ...shellFinding, key: "另一处" }] },
      { id: "home", shell: [shellFinding] },
    ]);
    // 排序是代码点序（与 locale 无关）：'b' < '另'，所以按钮键在前。
    expect(merged.map((item) => item.key)).toEqual(["button|||日志面板", "另一处"]);
    expect(merged.find((item) => item.key === "button|||日志面板")?.screens).toEqual([
      "home",
      "models",
    ]);
  });
});

describe("axe 原文的读法", () => {
  /* 夹具是 axe 4.14 在真页面上实采的原文（去掉标签之后），逐字抄自一次全量读数 ——
     凭记忆写的那一版一条都解析不出来，而照同一份记忆写的用例是绿的（真跑才暴露）。 */
  const faint =
    "Element has insufficient color contrast of 4.19 (foreground color: #767680, background color: #f6f7f9, font size: 9.0pt (12px), font weight: normal). Expected contrast ratio of 4.5:1";
  const infoTag =
    "Element has insufficient color contrast of 2.82 (foreground color: #00a63e, background color: #eef0f4, font size: 8.3pt (11px), font weight: normal). Expected contrast ratio of 4.5:1";

  it("从 color-contrast 的原文里取出比值、应达比值、前景 / 背景色与字号字重", () => {
    expect(derive.parseContrast(faint)).toEqual({
      background: "#f6f7f9",
      expected: "4.5:1",
      foreground: "#767680",
      ratio: "4.19:1",
      size: "9.0pt (12px)",
      weight: "normal",
    });
    expect(derive.parseContrast(infoTag)?.ratio).toBe("2.82:1");
    expect(derive.parseContrast(" unrelated ")).toBeNull();
  });

  it("建议级别：小字不足 3:1 是 P0；没有可访问名是 P0；命中区是 P1", () => {
    // 裸调色板绿 [INFO] 标签 2.82:1（11px）—— 实采里唯一一条 < 3:1 的。
    expect(derive.axeLevelOf("color-contrast", infoTag)).toBe("P0");
    expect(derive.axeLevelOf("color-contrast", faint)).toBe("P1");
    // 大字（应达 3:1）不足 3:1 不按 P0：本仓 P0 的口径是「关键文字 < 3:1」，小字那一档。
    expect(
      derive.axeLevelOf(
        "color-contrast",
        "Element has insufficient color contrast of 2.4 (foreground color: #999999, background color: #ffffff, font size: 18pt (24px), font weight: bold). Expected contrast ratio of 3:1",
      ),
    ).toBe("P1");
    expect(derive.axeLevelOf("button-name", "")).toBe("P0");
    expect(derive.axeLevelOf("target-size", "")).toBe("P1");
  });
});

describe("派生：高对比度档（forced-colors）", () => {
  it("图标 / 文字与有效底色同色 ⇒ P0 候选；纯色块只计读数", () => {
    const forced = derive.deriveForcedColors({
      colorOnlyBlocks: [
        { background: "rgb(1,2,3)", name: "色块", path: "div.swatch", region: "view" },
      ],
      icons: 5,
      indistinguishable: [
        {
          background: "rgb(0,0,0)",
          foreground: "rgb(0,0,0)",
          name: "保存",
          path: "svg#save",
          region: "view",
          tag: "svg",
        },
        {
          background: "rgb(1,1,1)",
          foreground: "rgb(1,1,1)",
          name: "删除",
          path: "svg#trash",
          region: "view",
          tag: "svg",
        },
      ],
      media: true,
      text: [
        {
          background: "rgb(2,2,2)",
          foreground: "rgb(2,2,2)",
          path: "span#label",
          region: "view",
          text: "同色文字",
        },
      ],
    });
    expect(forced?.stats).toMatchObject({
      colorOnlyBlocks: 1,
      icons: 5,
      indistinguishable: 2,
      media: true,
      text: 1,
    });
    expect(forced?.candidates.map((item) => item.rule)).toEqual([
      "forced-colors-icon",
      "forced-colors-icon",
      "forced-colors-text",
    ]);
    expect(forced?.candidates[0]?.level).toBe("P0");
    expect(forced?.candidates[0]?.reason).toContain("不可辨");
    // 纯色块是读数，不逐块变成候选（避免噪音）。
    expect(forced?.candidates.some((item) => item.rule === "forced-colors-block")).toBe(false);
  });

  it("没有原始读数 ⇒ null（这一档没跑，不冒充 0 处）", () => {
    expect(derive.deriveForcedColors(null)).toBeNull();
  });
});

describe("派生：减少动效档（prefers-reduced-motion）", () => {
  it("仍在跑的动画逐处给候选；声明时长只计读数", () => {
    const reduced = derive.deriveReducedMotion({
      declared: [
        {
          duration: 150,
          kind: "transition",
          path: "button#a",
          property: "color",
          region: "view",
        },
        {
          duration: 1000,
          kind: "animation",
          path: "div#spinner",
          property: "spin",
          region: "view",
        },
      ],
      media: true,
      running: [
        {
          duration: 1000,
          infinite: true,
          kind: "CSSAnimation",
          name: "spin",
          path: "div#spinner",
          region: "view",
        },
        {
          duration: 150,
          infinite: false,
          kind: "CSSTransition",
          name: "color",
          path: "button#a",
          region: "view",
        },
      ],
    });
    expect(reduced?.stats).toMatchObject({
      animations: 1,
      declared: 2,
      media: true,
      running: 2,
      transitions: 1,
    });
    expect(reduced?.candidates).toHaveLength(2);
    expect(reduced?.candidates[0]?.rule).toBe("reduced-motion");
    expect(reduced?.candidates[0]?.level).toBe("P2");
    expect(reduced?.candidates[0]?.reason).toContain("无限循环");
    expect(reduced?.stats.top).toHaveLength(2);
  });

  it("没有原始读数 ⇒ null（这一档没跑，不冒充 0 处）", () => {
    expect(derive.deriveReducedMotion(null)).toBeNull();
  });
});

describe("视口矩阵档（--matrix）", () => {
  it("默认挡位与可读标签是同一份", () => {
    expect(MATRIX_SIZES).toEqual([
      { height: 700, width: 1024 },
      { height: 800, width: 1280 },
      { height: 900, width: 1440 },
      { height: 1080, width: 1920 },
    ]);
    expect(matrixSizesLabel()).toBe("1024×700 / 1280×800 / 1440×900 / 1920×1080");
  });

  it("首个出问题的视口按升序挑；没读成的行不冒充 0", () => {
    const rows = [
      { error: null, height: 700, overflowPx: 0, truncated: 2, width: 1024 },
      { error: null, height: 800, overflowPx: 12, truncated: 3, width: 1280 },
      { error: null, height: 900, overflowPx: 0, truncated: 0, width: 1440 },
      { error: "导航失败", height: 1080, overflowPx: 0, truncated: 0, width: 1920 },
    ];
    const summary = summarizeMatrix(rows);
    expect(summary.overflowFirst?.width).toBe(1280);
    expect(summary.truncatedFirst?.width).toBe(1024);
  });

  it("全都没问题 ⇒ null；全是没读成 ⇒ null（不是 0 处）", () => {
    const clean = MATRIX_SIZES.map((size) => ({
      ...size,
      error: null,
      overflowPx: 0,
      truncated: 0,
    }));
    expect(summarizeMatrix(clean)).toEqual({ overflowFirst: null, truncatedFirst: null });
    const broken = MATRIX_SIZES.map((size) => ({
      ...size,
      error: "导航失败",
      overflowPx: 0,
      truncated: 0,
    }));
    expect(summarizeMatrix(broken)).toEqual({ overflowFirst: null, truncatedFirst: null });
  });
});

describe("报告：没探到的屏必须被念出来，候选必须被标成候选", () => {
  it("统计行点名没探到的屏数；结尾逐屏写原因", () => {
    const report = renderReport(
      [
        makeReading(),
        makeReading({
          id: "surface:agent-review",
          label: "镜头评审弹窗",
          reason: "要一次带镜头的 Agent 运行数据",
          status: "unreachable",
        }),
        makeReading({ id: "canvas", label: "画布", reason: "侧栏上找不到", status: "failed" }),
      ],
      3,
    );
    expect(report).toContain("探到 1");
    expect(report).toContain("运行期到不了 1");
    expect(report).toContain("导航失败 1");
    expect(report).toContain(
      "surface:agent-review（镜头评审弹窗）— 运行期到不了：要一次带镜头的 Agent 运行数据",
    );
    expect(report).toContain("canvas（画布）— 导航失败：侧栏上找不到");
    expect(report).toContain("不读成「已审完」");
  });

  it("候选行写明候选不是判决；按 P 级计数", () => {
    const report = renderReport(
      [
        makeReading({
          own: [
            { key: "a", level: "P0", path: "a", reason: "r", region: "view", rule: "focus-ring" },
            {
              key: "b",
              level: "P1",
              path: "b",
              reason: "r",
              region: "view",
              rule: "axe:target-size",
            },
            {
              key: "c",
              level: "P1",
              path: "c",
              reason: "r",
              region: "view",
              rule: "axe:target-size",
            },
          ],
        }),
      ],
      1,
    );
    expect(report).toContain("**候选不是判决**");
    expect(report).toContain("P0 1 · P1 2 · P2 0");
    expect(report).toContain("命中区 2");
    expect(report).toContain("焦点环 1");
  });

  it("对比度候选在报告里带实测比值", () => {
    const report = renderReport(
      [
        makeReading({
          own: [
            {
              contrast: {
                background: "#eef0f4",
                expected: "4.5:1",
                foreground: "#00a63e",
                ratio: "2.82:1",
                size: "8.3pt (11px)",
                weight: "normal",
              },
              key: "a",
              level: "P0",
              path: "span",
              reason: "r",
              region: "view",
              rule: "axe:color-contrast",
            },
          ],
        }),
      ],
      1,
    );
    expect(report).toContain("实测 2.82:1（应 ≥ 4.5:1 · 11px）");
  });

  it("高对比度 / 减少动效两档的读数在报告里可见", () => {
    const report = renderReport(
      [
        makeReading({
          forcedColors: {
            colorOnlyBlocks: 2,
            icons: 12,
            indistinguishable: 3,
            media: true,
            text: 0,
          },
          reducedMotion: {
            animations: 1,
            declared: 4,
            media: true,
            running: 2,
            top: [
              {
                duration: 1000,
                kind: "animation",
                path: "div#spinner",
                property: "spin",
                region: "view",
              },
            ],
            transitions: 3,
          },
          states: ["dark", "light", "forced-colors", "reduced-motion"],
        }),
      ],
      1,
    );
    expect(report).toContain("高对比度（forced-colors）：图标 12 处 · 同色不可辨 3 处");
    expect(report).toContain("纯色块无边框无文字 2 处");
    expect(report).toContain(
      "减少动效（prefers-reduced-motion）：在跑 2 处 · 非零时长声明 4 处（transition 3 · animation 1）",
    );
    expect(report).toContain("div#spinner — animation spin 1000ms");
    expect(report).toContain("媒体档：高对比度 1 屏（图标同色不可辨 3 处）· 减少动效 1 屏");
  });

  it("视口矩阵档：给出首现视口与逐档行，且不冒充跑过 Tab", () => {
    const rows = [
      { error: null, height: 700, overflowPx: 0, truncated: 2, width: 1024 },
      { error: null, height: 800, overflowPx: 12, truncated: 3, width: 1280 },
      { error: null, height: 900, overflowPx: 0, truncated: 0, width: 1440 },
      { error: null, height: 1080, overflowPx: 0, truncated: 0, width: 1920 },
    ];
    const report = renderReport(
      [
        makeReading({
          matrix: {
            overflowFirst: rows[1] ?? null,
            rows,
            sizes: MATRIX_SIZES,
            truncatedFirst: rows[0] ?? null,
          },
          states: ["matrix"],
        }),
      ],
      1,
    );
    expect(report).toContain("视口矩阵：1024×700 / 1280×800 / 1440×900 / 1920×1080");
    expect(report).toContain("横向溢出首现：1280×800（12px）");
    expect(report).toContain("截断首现：1024×700（2 处）");
    expect(report).toContain("▸ 1280×800：溢出 12px · 截断 3 处");
    // 矩阵档没跑 Tab / axe / 截图：不许长得像跑过。
    expect(report).not.toContain("Tab：");
    expect(report).not.toContain("截图：");
  });

  it("几何读数在报告里给 N 组间距 / M 处近似对齐，逐条进候选", () => {
    const report = renderReport(
      [
        makeReading({
          own: [
            {
              key: "s",
              level: "P2",
              path: "div#row",
              reason: "同一容器内相邻兄弟出现 3 种间距",
              region: "view",
              rule: "sibling-spacing",
            },
            {
              key: "a",
              level: "P2",
              path: "button#a",
              reason: "左缘与同排中位线差 2px",
              region: "view",
              rule: "near-alignment",
            },
            {
              key: "b",
              level: "P2",
              path: "button#b",
              reason: "基线（底缘近似）与同排中位线差 3px",
              region: "view",
              rule: "near-alignment",
            },
          ],
        }),
      ],
      1,
    );
    expect(report).toContain("几何读数：非挡位间距 1 组 · 近似对齐失败 2 处");
    expect(report).toContain("几何：非挡位间距 1 组 · 近似对齐失败 2 处（读数，不是判决）");
    expect(report).toContain("候选 sibling-spacing（1 处）");
    expect(report).toContain("候选 near-alignment（2 处）");
  });

  it("countBy 把 axe: 整族与前缀分开数", () => {
    const list: Array<Candidate> = [
      { key: "a", level: "P0", path: "a", reason: "", region: "view", rule: "axe:color-contrast" },
      { key: "b", level: "P1", path: "b", reason: "", region: "view", rule: "axe:target-size" },
      { key: "c", level: "P0", path: "c", reason: "", region: "view", rule: "focus-ring" },
    ];
    expect(countBy(list, "axe:")).toBe(2);
    expect(countBy(list, "axe:color-contrast")).toBe(1);
    expect(countBy(list, "focus-ring")).toBe(1);
  });
});

describe("CLI 三态", () => {
  it("--help：打印用法并退 0", async () => {
    expect(await main({ argv: ["--help"] })).toBe(0);
    expect(usage()).toContain("pnpm design:audit:render");
  });

  it("--screen 一个屏都没匹配上：用法错，退 1（不起浏览器）", async () => {
    expect(await main({ argv: ["--screen", "根本没有这一屏"] })).toBe(1);
  });
});

describe("侧栏导航项的可访问名匹配（ISSUE #6210）", () => {
  /* clickNav 此前用 `exact: true` 比完整可访问名；导航项带角标（队列在「生图已暂停」
   * 时多一枚「暂停」）后可访问名变成「队列 暂停」，精确匹配找不到，整屏探测卡死。
   * 修法是「名字前缀 + 词边界」；这里钉匹配层——渲染真侧栏需要 Playwright，纯函数
   * 判据是它的确定性等价。 */
  it("导航项带角标仍能找到：可访问名「队列 暂停」命中「队列」", () => {
    const pattern = navNamePattern("队列");
    expect(pattern.test("队列")).toBe(true);
    expect(pattern.test("队列 暂停")).toBe(true);
    expect(pattern.test("队列　暂停")).toBe(true); // 全角空格分隔的角标同义
  });

  it("词边界不误中更长的名字：`队列` 不命中「队列屏」", () => {
    expect(navNamePattern("队列").test("队列屏")).toBe(false);
    expect(navNamePattern("设置").test("设置中心")).toBe(false);
  });

  it("正则元字符按字面匹配：含括号的视图名不炸匹配", () => {
    const pattern = navNamePattern("消息(1)");
    expect(pattern.test("消息(1)")).toBe(true);
    expect(pattern.test("消息(12)")).toBe(false);
  });
});
