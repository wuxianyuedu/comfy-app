/**
 * 逐界面设计审计工具的自测（ISSUE #6085，规范 03 §3.16.4）。
 *
 * 测三样东西，三样的失败形态各不相同：
 *
 * ① **清单派生**（读真仓库）—— 界面清单必须覆盖导航注册表里的**每一个**视图。
 *    它的失效形态是「新增一个视图而清单没跟上 ⇒ 那一屏从此不进审计面，而账面全绿」。
 * ② **五条探针**（纯函数）—— 每条探针都要「该报的报、不该报的不报」。
 *    它们的失效形态是**误报**：一条只会误报的探针会被当成噪音，从此没人看它的输出。
 * ③ **口径**（报告文本 + 与既有判据对拍）—— 候选必须被标成候选（不是判决），
 *    且机器读数那一栏必须是既有判据的**原值**（不是另算一套）。
 */
import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);

type Candidate = {
  basis: string;
  evidence: string;
  file: string;
  fix: string;
  level: "P0" | "P1" | "P2";
  line: number;
  rule: string;
};
type ScreenReading = {
  candidates: Candidate[];
  files: string[];
  id: string;
  kind: string;
  label: string;
  machine: {
    ctaFiles: number;
    ctaOverBudget: number;
    gradientText: number;
    paletteHits: number;
    paletteOverBaseline: number;
    spacingSites: number;
    spacingUnregistered: number;
  };
};

const audit = requireCjs("../scripts/gates/screen-audit.cjs") as {
  attributeValue: (tagText: string, name: string) => string;
  buildReadings: (
    screens: unknown[],
    scope?: unknown[],
  ) => {
    readings: ScreenReading[];
    shared: { candidates: Candidate[]; files: string[] };
  };
  probeEmptyState: (src: string, rel: string) => Candidate[];
  probeFocusRing: (src: string, rel: string) => Candidate[];
  probeIconSystem: (src: string, rel: string) => Candidate[];
  probeLongText: (src: string, rel: string) => Candidate[];
  probeTouchTarget: (src: string, rel: string) => Candidate[];
  renderReport: (
    readings: ScreenReading[],
    shared: {
      candidates: Candidate[];
      files: string[];
      machine: ScreenReading["machine"];
      usage: Map<string, string[]>;
    },
    inventory: { drift: string[]; missing: string[] },
  ) => string;
  stripCommentsKeepLines: (src: string) => string;
  topLevelAttributes: (tagText: string) => string;
};
const inventoryModule = requireCjs("../scripts/gates/screen-inventory.cjs") as {
  buildInventory: () => {
    drift: string[];
    missing: string[];
    screens: Array<{
      entry: string | null;
      files: string[];
      id: string;
      kind: string;
      label: string;
    }>;
  };
};

describe("界面清单：从代码派生，覆盖每一个导航视图", () => {
  it("导航注册表里的每个视图都有入口文件（少一屏即红）", () => {
    const inventory = inventoryModule.buildInventory();
    expect(inventory.missing).toEqual([]);
    const views = inventory.screens.filter((s) => s.kind === "view");
    expect(views.length).toBeGreaterThanOrEqual(27);
    for (const view of views) {
      expect(view.entry, `视图 ${view.id} 没有入口文件`).toBeTruthy();
      expect(view.files.length, `视图 ${view.id} 的文件集是空的`).toBeGreaterThan(0);
    }
  });

  it("声明的附属界面文件都真实存在（不存在就是清单漂移）", () => {
    const inventory = inventoryModule.buildInventory();
    expect(inventory.drift).toEqual([]);
    const surfaces = inventory.screens.filter((s) => s.kind === "surface");
    expect(surfaces.length).toBeGreaterThanOrEqual(8);
  });

  it("共享文件单列一份，不在每一屏里重复计数", () => {
    const inventory = inventoryModule.buildInventory();
    const { readings, shared } = audit.buildReadings(inventory.screens);
    for (const reading of readings) {
      for (const file of reading.files) {
        expect(shared.files, `${file} 同时被算进独占文件与共享文件`).not.toContain(file);
      }
    }
  });
});

describe("探针 ①：焦点环可见（§3.16.2 第 9 条）", () => {
  it("手写 outline-none 且没有替代环 ⇒ 候选", () => {
    const found = audit.probeFocusRing('<div className="focus-visible:outline-none" />', "a.tsx");
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("P0");
  });

  it("配了替代环（ring / border / bg）⇒ 不报", () => {
    const found = audit.probeFocusRing(
      '<div className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50" />',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });

  it("替代环写在同一字面量的另一行也算配了", () => {
    const found = audit.probeFocusRing(
      ["<div", "  className={`focus-visible:outline-none", "  focus-visible:ring-2`}", "/>"].join(
        "\n",
      ),
      "a.tsx",
    );
    expect(found).toEqual([]);
  });
});

describe("探针 ②：空 / 错 / 载三句话（§3.16.2 第 8 条）", () => {
  it("page 档缺 description 与 action ⇒ 候选", () => {
    const found = audit.probeEmptyState('<EmptyState title="还没有产出" />', "a.tsx");
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("P1");
    expect(found[0]?.evidence).toContain("description");
  });

  it("三段齐全 ⇒ 不报", () => {
    const found = audit.probeEmptyState(
      '<EmptyState title="还没有产出" description="跑一次生成就有" action={<Button>去生成</Button>} />',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });

  it("hint 档没有动作位 ⇒ 不报（只有一段文字）", () => {
    const found = audit.probeEmptyState(
      '<EmptyState description="读不到，可能服务没起" variant="hint" />',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });

  it("嵌套 Button 的 variant 不得被读成 EmptyState 自己的 variant", () => {
    const tag =
      '<EmptyState action={<Button variant="outline">重试</Button>} description="出错了" title="加载失败" variant="error" />';
    expect(audit.topLevelAttributes(tag)).toContain('variant="error"');
    expect(audit.topLevelAttributes(tag)).not.toContain('variant="outline"');
    expect(audit.attributeValue(tag, "description")).toBe("出错了");
    const found = audit.probeEmptyState(tag, "a.tsx");
    expect(found).toEqual([]);
  });
});

describe("探针 ③：触控目标尺寸（§3.16.2 第 10 条）", () => {
  it("手写 button 的命中区小于 24px ⇒ 候选", () => {
    /* p-0.5 = 每边 2px，加 16px 图标 ⇒ 命中区 20px（p-1 是每边 4px，合计 24px，达标不报）。 */
    const found = audit.probeTouchTarget(
      '<button className="p-0.5"><Trash2 className="size-4" /></button>',
      "a.tsx",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("P1");
  });

  it("基元 Button（自带档位）不判", () => {
    const found = audit.probeTouchTarget('<Button size="icon-sm"><Trash2 /></Button>', "a.tsx");
    expect(found).toEqual([]);
  });

  it("命中区够大 ⇒ 不报", () => {
    const found = audit.probeTouchTarget(
      '<button className="p-3"><Trash2 className="size-4" /></button>',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });
});

describe("探针 ④：图标体系（§3.16.2 第 11 条）", () => {
  it("视图层手写 <svg> ⇒ 候选", () => {
    const found = audit.probeIconSystem("<svg><rect /></svg>", "a.tsx");
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("P2");
  });

  it("渐变定义载体（<defs>）不是图标 ⇒ 不报", () => {
    const found = audit.probeIconSystem(
      '<svg aria-hidden style={{ width: 0 }}><defs><linearGradient id="g" /></defs></svg>',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });
});

describe("探针 ⑤：长文本没有看全的途径（§3.16.2 第 7 条）", () => {
  it("身份类文本被截断且无看全入口 ⇒ 候选", () => {
    const found = audit.probeLongText(
      '<span className="min-w-0 flex-1 truncate">{workflow.name}</span>',
      "a.tsx",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.level).toBe("P2");
  });

  it("界面自己写的短标签（label / title）不受此限 ⇒ 不报", () => {
    const found = audit.probeLongText('<span className="truncate">{entry.label}</span>', "a.tsx");
    expect(found).toEqual([]);
  });

  it("TruncatedText 基元自带看全路径 ⇒ 不报", () => {
    const found = audit.probeLongText(
      '<TruncatedText className="truncate">{model.fileName}</TruncatedText>',
      "a.tsx",
    );
    expect(found).toEqual([]);
  });

  it("父级是 <Hint> ⇒ 不报（看全路径在父级上）", () => {
    const found = audit.probeLongText(
      [
        "<Hint label={model.fileName}>",
        '<span className="truncate">{model.fileName}</span>',
        "</Hint>",
      ].join("\n"),
      "a.tsx",
    );
    expect(found).toEqual([]);
  });
});

describe("口径：候选不是判决，机器读数取既有判据的原值", () => {
  it("剥注释保留行号与偏移（候选要指到原文那一行）", () => {
    const src = ["/* 注释", "   跨多行 */", '<div className="truncate">{a.name}</div>'].join("\n");
    const stripped = audit.stripCommentsKeepLines(src);
    expect(stripped.split("\n")).toHaveLength(src.split("\n").length);
    expect(stripped.length).toBe(src.length);
    const found = audit.probeLongText(stripped, "a.tsx");
    expect(found[0]?.line).toBe(3);
  });

  it("报告必须把候选标成候选", () => {
    const report = audit.renderReport(
      [],
      {
        candidates: [],
        files: [],
        machine: {
          ctaFiles: 0,
          ctaOverBudget: 0,
          gradientText: 0,
          paletteHits: 0,
          paletteOverBaseline: 0,
          spacingSites: 0,
          spacingUnregistered: 0,
        },
        usage: new Map(),
      },
      { drift: [], missing: [] },
    );
    expect(report).toContain("候选不是判决");
  });

  it("候选带齐级别 / 判据出处 / 证据 / 修法（提单正文直接用这几栏）", () => {
    const found = audit.probeFocusRing('<div className="focus-visible:outline-none" />', "a.tsx");
    const one = found[0];
    expect(one?.level).toBe("P0");
    expect(one?.basis).toContain("3.16.2");
    expect(one?.evidence.length).toBeGreaterThan(0);
    expect(one?.fix.length).toBeGreaterThan(0);
    expect(one?.file).toBe("a.tsx");
    expect(one?.line).toBe(1);
  });
});

describe("分层：入口只编排，探针层与事实层各自独立（§12.6 R5 / §12.20）", () => {
  it("入口把探针面完整转出（拆层不丢导出）", () => {
    const surface = audit as unknown as Record<string, unknown>;
    for (const name of [
      "attributeValue",
      "enclosingTag",
      "lineAt",
      "literalAt",
      "openingTag",
      "ownChildren",
      "probeEmptyState",
      "probeFocusRing",
      "probeIconSystem",
      "probeLongText",
      "probeTouchTarget",
      "scanLiterals",
      "stripCommentsKeepLines",
      "topLevelAttributes",
    ]) {
      expect(typeof surface[name], `入口丢了导出 ${name}`).toBe("function");
    }
  });

  it("入口的探针表就是声明层那一份（五条、顺序一致）", () => {
    const probesModule = requireCjs("../scripts/gates/screen-audit-probes.cjs") as {
      PROBES: Array<{ id: string }>;
    };
    const ids = (audit as unknown as { PROBES: Array<{ id: string }> }).PROBES.map((p) => p.id);
    expect(ids).toEqual(["focus-ring", "empty-state", "touch-target", "icon-system", "long-text"]);
    expect(ids).toEqual(probesModule.PROBES.map((p) => p.id));
  });

  it("三层各自都在 900 行硬闸之内（§12.6 R5）", () => {
    const fs = requireCjs("node:fs") as {
      readFileSync: (p: string | URL, e: string) => string;
    };
    for (const rel of [
      "../scripts/gates/screen-audit.cjs",
      "../scripts/gates/screen-audit-probes.cjs",
      "../scripts/gates/screen-audit-facts.cjs",
    ]) {
      const abs = new URL(rel, import.meta.url);
      const lines = fs.readFileSync(abs, "utf8").split("\n").length;
      expect(lines, `${rel} 超过 900 行硬闸`).toBeLessThanOrEqual(900);
    }
  });
});
describe("共享判定按全清单算（单屏运行与全量运行归属一致）", () => {
  it("只跑一屏时，全仓共用的文件仍单列在共享桶里，不混进这一屏的独占候选", () => {
    const inventory = inventoryModule.buildInventory();
    const all = audit.buildReadings(inventory.screens);
    const one = audit.buildReadings(
      inventory.screens.filter((s) => s.id === "assets"),
      inventory.screens,
    );
    const sharedInAll = all.shared.files;
    const sharedInOne = one.shared.files;
    expect(sharedInOne.length).toBeGreaterThan(0);
    for (const file of sharedInOne) {
      expect(sharedInAll, `${file} 在全量运行里不是共享件`).toContain(file);
    }
    for (const reading of one.readings) {
      for (const file of reading.files) {
        expect(sharedInOne, `${file} 同时被算进这一屏的独占文件`).not.toContain(file);
      }
    }
  });

  it("全量运行时，共享件不出现在任何一屏的独占文件里", () => {
    const inventory = inventoryModule.buildInventory();
    const all = audit.buildReadings(inventory.screens);
    for (const reading of all.readings) {
      for (const file of reading.files) {
        expect(all.shared.files, `${file} 同时被算进独占文件与共享文件`).not.toContain(file);
      }
    }
  });
});
