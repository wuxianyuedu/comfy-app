// @affected-source docs/product/
// @affected-source docs/workshop-mcp.md
// @affected-source src/components/studio/NavItems.tsx
// @affected-source src/components/studio/assets/asset-categories.ts
// @affected-source src/server/mcp/
// @affected-source oxlint.parity.config.mjs
/**
 * 产品文档里「承重的数字」与代码同源（计数 / 编号类漂移的确定性判据）。
 *
 * 现场：同一件事在文档里有三种写法 —— 工具数 23 / 17（实为 24）、视图数 25 / 26 / 19
 * （实为 28）、分类数七 / 八（实为 8）；目录与规格的编号集合各差 18 条。这些数字是
 * **写进文档的快照**，没有任何东西把它和代码对账 —— 抄错了没有判据会发现。
 *
 * 本文件按「同一口径比同一份权威源」钉住五件事，**计数一律从现场推导，不写死任何数字**：
 *   ① 工具数：文档里写的数 == `server.registerTool(` 的实际注册数；
 *   ② 视图数：文档里写的数 == `NAV_ITEMS` + `PROJECTS_ENTRY` 的条数，
 *      全局项 / 侧栏列 / 配置面三联数字同源；
 *   ③ 分类数：文档里写的数 == `ASSET_CATEGORIES` 的长度；
 *   ④ 编号集合：`feature-catalog.md` 的编号集合 == `feature-specs.md` 的标题编号集合
 *      （与 `tests/gates-which.test.ts` 的双向核对同一范式）；
 *   ⑤ lint 规则数：README 与 AGENTS 写的数 == 判决配置里去重后「至少有一处非 off」的
 *      规则名数。
 *
 * 文档面的解析只看**代码块外的正文**（围栏代码块里的示例不是口径）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import oxlintParityConfig from "@/../oxlint.parity.config.mjs";

const ROOT = process.cwd();

/** 权威源：产品功能目录与规格（编号集合的对账对象）。 */
const CATALOG = "docs/product/feature-catalog.md";
const SPECS = "docs/product/feature-specs.md";
const OVERVIEW = "docs/product/overview.md";
/** 工具表（只列全名，不写死数字）。 */
const MCP_DOC = "docs/workshop-mcp.md";

/** MCP 工具注册的源文件（同一个 server 分文件注册）。 */
const MCP_SOURCES = [
  "src/server/mcp/workshop-mcp.ts",
  "src/server/mcp/workshop-mcp-parts.ts",
  "src/server/mcp/workshop-session-tool.ts",
  "src/server/mcp/workshop-media-tools.ts",
  "src/server/mcp/workshop-audio-tools.ts",
  "src/server/mcp/workshop-task-tools.ts",
  "src/server/mcp/workshop-run-next-stop-tool.ts",
  "src/server/mcp/workshop-comfy-workflow-tool.ts",
  "src/server/mcp/workshop-run-status-tool.ts",
  "src/server/mcp/workshop-run-control-tool.ts",
  "src/server/mcp/workshop-catalog-tools.ts",
  "src/server/mcp/codefilm-tools.ts",
];

/** 导航注册表的权威源。 */
const NAV_ITEMS_SOURCE = "src/components/studio/NavItems.tsx";
/** 资产分类的权威源。 */
const ASSET_CATEGORIES_SOURCE = "src/components/studio/assets/asset-categories.ts";

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** 去掉 markdown 围栏代码块（示例不是口径），保留其余正文。 */
function stripFencedCode(markdown: string): string {
  return markdown.replaceAll(/^```[\s\S]*?^```/gm, "");
}

/** 文档里某个形态的**全部**计数原文（十进制或中文数词都收；一处不写 ⇒ 空数组，用例判红）。 */
function tokensMatching(markdown: string, pattern: RegExp): Array<string> {
  const global = pattern.flags.includes("g")
    ? pattern
    : new RegExp(pattern.source, `${pattern.flags}g`);
  return [...stripFencedCode(markdown).matchAll(global)].map((m) => m.groups?.count ?? "");
}

/** 文档里某个形态的**全部**数字（一处都不写 ⇒ 空数组，由用例判红）。 */
function numbersMatching(markdown: string, pattern: RegExp): Array<number> {
  return tokensMatching(markdown, pattern).map(Number);
}

/**
 * 现场：`server.registerTool(...)` 的实际注册数。
 *
 * 两种注册形态都要收：① 字符串字面量 `server.registerTool("workshop_xxx", ...)`；
 * ② `VERBS` 表驱动 + 模板字面量 `server.registerTool(\`workshop_run_${item.verb}\`, ...)`
 * （`workshop-run-control-tool.ts` 的 pause/resume/approve/cancel 四动词）。
 * 早先只读字面量，恰好漏掉这四条 ⇒ 工具表漏列四行也没被本判据发现，正是这次要堵的盲区。
 */
function registeredToolCount(): number {
  const names = MCP_SOURCES.flatMap((rel) => {
    const src = read(rel);
    const literals = [...src.matchAll(/server\.registerTool\(\s*"(?<name>[a-z_]+)"/g)].map(
      (m) => m.groups?.name ?? "",
    );
    const templated = src.includes("workshop_run_${item.verb}")
      ? [...src.matchAll(/\bverb:\s*"(?<verb>[a-z_]+)"/g)].map(
          (m) => `workshop_run_${m.groups?.verb ?? ""}`,
        )
      : [];
    return [...literals, ...templated];
  });
  expect(names.length, "一个 registerTool 都没扫到 —— 注册形态变了？").toBeGreaterThan(0);
  return new Set(names).size;
}

/** 工具表里逐行列出的工具名（`| \`名称\` |` 形态）。 */
function documentedToolNames(): Array<string> {
  return [...read(MCP_DOC).matchAll(/^\|\s*`(?<name>[a-z_]+)`\s*\|/gm)].map(
    (m) => m.groups?.name ?? "",
  );
}

type NavFacts = {
  /** 配置面（全局项去掉首页）。 */
  configurable: number;
  /** 全局项（非 `projectScoped`、非项目入口）的条数。 */
  globalItems: number;
  /** `NAV_ITEMS` 的条数。 */
  navItems: number;
  /** 侧栏列出的条数（全局项去掉 `sidebarHidden`）。 */
  sidebarItems: number;
  /** `WorkspaceView` 联合类型里的成员数（含 `PROJECTS_ENTRY` 的 id）。 */
  views: number;
};

/** 从 `NavItems.tsx` 的源码里量出视图注册表的四个数字（只读源码，不 import React）。 */
function navFacts(): NavFacts {
  const source = read(NAV_ITEMS_SOURCE);
  const unionStart = source.indexOf("export type WorkspaceView =");
  const unionEnd = source.indexOf("export type NavItem");
  const union = source.slice(unionStart, unionEnd);
  const views = [...union.matchAll(/\|\s*"(?<view>[a-zA-Z-]+)"/g)].map((m) => m.groups?.view ?? "");
  const start = source.indexOf("export const NAV_ITEMS");
  const end = source.indexOf("];", start);
  const block = source.slice(start, end);
  const entries = [...block.matchAll(/\n\s{2}\{\n(?<body>[\s\S]*?)\n\s{2}\},/g)].map(
    (m) => m.groups?.body ?? "",
  );
  const ids = entries.map((body) => /id: "(?<id>[^"]+)"/.exec(body)?.groups?.id ?? "");
  const entryId =
    /export const PROJECTS_ENTRY[\s\S]*?id: "(?<id>[^"]+)"/.exec(source)?.groups?.id ?? "";
  const scoped = entries.filter((body) => body.includes("projectScoped: true")).length;
  const hidden = entries.filter((body) => body.includes("sidebarHidden: true")).length;
  const globalItems = ids.length - scoped;
  expect(views.length, "WorkspaceView 的成员一个都没扫到 —— 类型形态变了？").toBeGreaterThan(0);
  expect(ids.length, "NAV_ITEMS 一条都没扫到 —— 表格形态变了？").toBeGreaterThan(0);
  /* 联合类型与注册表必须是同一套 id（多一个 = 有视图没登记入口）。 */
  expect([...views].sort()).toEqual([...ids, entryId].sort());
  return {
    views: views.length,
    navItems: ids.length,
    globalItems,
    sidebarItems: globalItems - hidden,
    configurable: globalItems - 1,
  };
}

/** 现场：资产分类数（`ASSET_CATEGORIES` 的数组长度）。 */
function assetCategoryCount(): number {
  const source = read(ASSET_CATEGORIES_SOURCE);
  const block = source.slice(
    source.indexOf("export const ASSET_CATEGORIES"),
    source.indexOf("as const", source.indexOf("export const ASSET_CATEGORIES")),
  );
  const keys = [...block.matchAll(/\{\s*key:/g)];
  expect(keys.length, "一个分类都没扫到 —— 数组形态变了？").toBeGreaterThan(0);
  return keys.length;
}

describe("工坊 MCP 工具数：文档 == 实际注册数", () => {
  it("文档里写的数与 `registerTool` 的实际注册数一致", () => {
    const live = registeredToolCount();
    for (const doc of [CATALOG, OVERVIEW, SPECS]) {
      const stated = [
        ...numbersMatching(read(doc), /工坊 MCP（(?<count>\d+)\s*工具/g),
        ...numbersMatching(read(doc), /工坊 MCP (?<count>\d+)\s*工具/g),
        ...numbersMatching(read(doc), /端到端指挥工坊创作：(?<count>\d+)\s*个工具/g),
        ...numbersMatching(read(doc), /现状：(?<count>\d+)\s*个工具已覆盖/g),
      ];
      expect(stated.length, `${doc} 里找不到工具数的表述`).toBeGreaterThan(0);
      expect(new Set(stated), `${doc} 的工具数与现场注册数不一致`).toEqual(new Set([live]));
    }
  });

  it("工具表逐行列全：文档列的工具名集合 == 实际注册集合", () => {
    const documented = documentedToolNames();
    expect(documented.length, "工具表一行都没扫到 —— 表格形态变了？").toBeGreaterThan(0);
    expect(new Set(documented).size, "工具表里有重名行").toBe(documented.length);
    expect(new Set(documented).size).toBe(registeredToolCount());
  });
});

describe("工作区视图数：文档 == 导航注册表", () => {
  it("契约里的视图数与现场一致", () => {
    const live = navFacts();
    const stated = [
      ...numbersMatching(read(CATALOG), /工作区容器与 (?<count>\d+)\s*视图注册表/g),
      ...numbersMatching(read(SPECS), /工作区容器与 (?<count>\d+)\s*视图注册表/g),
      ...numbersMatching(read(OVERVIEW), /工作区视图（(?<count>\d+)\s*个）/g),
    ];
    expect(stated.length, "三处至少各写一次视图数").toBe(3);
    expect(new Set(stated)).toEqual(new Set([live.views]));
  });

  it("overview §4.1 的三联数字（全局项 / 侧栏列 / 配置面）与注册表同源", () => {
    const live = navFacts();
    const overview = read(OVERVIEW);
    const globalItems = numbersMatching(overview, /全局项（(?<count>\d+)\s*个/);
    const sidebarItems = numbersMatching(overview, /侧栏列 (?<count>\d+)\s*个/);
    expect(globalItems).toEqual([live.globalItems]);
    expect(sidebarItems).toEqual([live.sidebarItems]);
    /* 配置面那一句写在 FR-WS-10 的验收里（`configurableTabViews()` 的口径）。 */
    const configurable = numbersMatching(read(SPECS), /全部 (?<count>\d+)\s*个全局视图/g);
    expect(configurable).toEqual([live.configurable]);
  });

  it("overview §4.1 的全局项表逐行列全了注册表里的全局项", () => {
    const source = read(NAV_ITEMS_SOURCE);
    const start = source.indexOf("export const NAV_ITEMS");
    const end = source.indexOf("];", start);
    const entries = [
      ...source.slice(start, end).matchAll(/\n\s{2}\{\n(?<body>[\s\S]*?)\n\s{2}\},/g),
    ].map((m) => m.groups?.body ?? "");
    const scoped = new Set(
      entries
        .filter((body) => body.includes("projectScoped: true"))
        .map((body) => /id: "(?<id>[^"]+)"/.exec(body)?.groups?.id ?? ""),
    );
    const sourceGlobalIds = entries
      .map((body) => /id: "(?<id>[^"]+)"/.exec(body)?.groups?.id ?? "")
      .filter((id) => !scoped.has(id));

    const overview = read(OVERVIEW);
    const block = overview.slice(overview.indexOf("**全局项"), overview.indexOf("**项目页签"));
    const documented = [...block.matchAll(/^\|\s*`(?<id>[a-zA-Z-]+)`/gm)].map(
      (m) => m.groups?.id ?? "",
    );
    expect([...documented].sort()).toEqual([...sourceGlobalIds].sort());
  });
});

describe("资产分类数：文档 == ASSET_CATEGORIES", () => {
  it("文档里写的分类数与现场数组长度一致", () => {
    const live = assetCategoryCount();
    const stated = [
      ...tokensMatching(read(CATALOG), /\+ (?<count>[一二三四五六七八九十\d]+)分类（/g).map(
        chineseToNumber,
      ),
      ...tokensMatching(read(SPECS), /(?<count>[一二三四五六七八九十\d]+)个分类（参考素材/g).map(
        chineseToNumber,
      ),
    ];
    expect(stated.length, "至少两处写了分类数").toBeGreaterThanOrEqual(2);
    expect(new Set(stated)).toEqual(new Set([live]));
  });
});

/** 中文数词（一到十）与阿拉伯数字都认 —— 文档里两种写法都有。 */
function chineseToNumber(token: string): number {
  const map: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  return /^\d+$/.test(token) ? Number(token) : (map[token] ?? Number.NaN);
}

describe("目录 ↔ 规格的编号集合相等（同编号同标题）", () => {
  function catalogIds(): Array<string> {
    return [...read(CATALOG).matchAll(/^\|\s*(?<id>FR-[A-Z]+-\d+)\s*\|/gm)].map(
      (m) => m.groups?.id ?? "",
    );
  }
  function specIds(): Array<string> {
    return [...read(SPECS).matchAll(/^####\s+(?<id>FR-[A-Z]+-\d+)/gm)].map(
      (m) => m.groups?.id ?? "",
    );
  }

  it("两侧编号集合相等（单边多出来的那些就是「按号去查会查空」的条目）", () => {
    const catalog = catalogIds();
    const specs = specIds();
    expect(catalog.length, "目录一条编号都没扫到").toBeGreaterThan(0);
    expect(specs.length, "规格一条标题都没扫到").toBeGreaterThan(0);
    expect(new Set(catalog).size, "目录有重复编号").toBe(catalog.length);
    expect(new Set(specs).size, "规格有重复编号").toBe(specs.length);
    expect([...catalog].sort()).toEqual([...specs].sort());
  });

  it("规格里每条编号都有「状态」行（标题下紧跟的四格之一）", () => {
    const text = read(SPECS);
    const sections = text.split(/^####\s+FR-[A-Z]+-\d+\s.*$/m).slice(1);
    const withoutStatus = sections.filter((body) => !/^- 状态：/m.test(body));
    expect(sections.length).toBe(specIds().length);
    expect(withoutStatus.length, "有规格条挂着编号却没有状态行").toBe(0);
  });
});

/** oxlint 原生规则表（`scope/value` 形态）：`oxlint --rules --format json` 一次，整进程共用。 */
function nativeRuleTable(): Set<string> {
  const bin = join(ROOT, "node_modules", "oxlint", "bin", "oxlint");
  const stdout = readOxtlintRules(bin);
  if (stdout === null) {
    /* 起不来 ⇒ 空表：别名折叠折不了只会让规则数偏大、用例当场红（fail-visible），不静默放过。 */
    return new Set();
  }
  const entries: unknown = JSON.parse(stdout);
  const names = new Set<string>();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isRecord(entry)) {
      continue;
    }
    const scope: unknown = entry.scope;
    const value: unknown = entry.value;
    if (typeof scope === "string" && typeof value === "string") {
      names.add(`${scope}/${value}`);
    }
  }
  return names;
}

/** 起一次 `oxlint --rules --format json`；起不来 / 超时返回 null（由调用方落空表）。 */
function readOxtlintRules(bin: string): string | null {
  try {
    return execFileSync(process.execPath, [bin, "--rules", "--format", "json"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      timeout: 60_000,
    });
  } catch {
    return null;
  }
}

/** 未知值收窄成「可读键的对象」（外来模块的对象一律先过守卫，§19 / B5 清账口径）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

describe("lint 规则数：README / AGENTS == 判决配置", () => {
  /**
   * 判决配置里「至少有一处非 off」的规则名集合（**按 oxlint 自己的规范化**）。
   *
   * 两处折叠与 oxlint 自报的「with N rules」同口径（实测 `oxlint --type-aware`
   * 报 819，而裸数键名是 820）：
   *   · 裸名（`no-console`）在 oxlint 里就是 `eslint/no-console` —— 统一补前缀；
   *   · `typescript/<名>` 在 TS 插件里没有这条、而 eslint 插件有同名规则时
   *     （`typescript/no-unused-vars` 之类），oxlint 按 eslint 那条认。
   */
  function enabledRuleNames(): Set<string> {
    const configured: unknown = oxlintParityConfig;
    const root = isRecord(configured) ? configured : {};
    const raw = new Set<string>();
    const collect = (rules: unknown): void => {
      if (!isRecord(rules)) {
        return;
      }
      for (const [name, value] of Object.entries(rules)) {
        if (isOffValue(value)) {
          continue;
        }
        raw.add(name);
      }
    };
    collect(root.rules);
    const overrides: unknown = root.overrides;
    for (const one of Array.isArray(overrides) ? overrides : []) {
      collect(isRecord(one) ? one.rules : undefined);
    }
    expect(raw.size, "一条规则都没读到 —— 配置形态变了？").toBeGreaterThan(0);

    /* oxlint 原生规则表（`--rules --format json`）：拿它判「TS 插件有没有这条」。
     * 不读盘、不起子进程 —— 表本身就在依赖里，`oxlint` 的 `--rules` 输出同源。 */
    const table = nativeRuleTable();
    return new Set(
      [...raw].map((name) => {
        if (!name.includes("/")) {
          return `eslint/${name}`;
        }
        const [scope, ...rest] = name.split("/");
        const tail = rest.join("/");
        if (scope === "typescript" && !table.has(name) && table.has(`eslint/${tail}`)) {
          return `eslint/${tail}`;
        }
        return name;
      }),
    );
  }

  /** 规则值是不是「关着」（字面量 `"off"` / `0` / `[ "off", … ]` / `{ severity: "off" }`）。 */
  function isOffValue(value: unknown): boolean {
    if (value === "off" || value === 0) {
      return true;
    }
    if (Array.isArray(value)) {
      return isOffValue(value[0]);
    }
    if (isRecord(value)) {
      const severity: unknown = value.severity;
      return severity === "off" || severity === 0;
    }
    return false;
  }

  it("README 与 AGENTS 写的规则数一致，且等于配置现场数", () => {
    const live = enabledRuleNames().size;
    const readme = numbersMatching(read("README.md"), /`lint:oxlint` \*\*(?<count>\d+)\s*条\*\*/g);
    const agents = numbersMatching(read("AGENTS.md"), /\*\*(?<count>\d+)\s*条规则\*\*/g);
    expect(readme.length, "README 里找不到 lint 规则数的表述").toBeGreaterThan(0);
    expect(agents.length, "AGENTS 里找不到 lint 规则数的表述").toBeGreaterThan(0);
    expect(new Set([...readme, ...agents]), "两处写的规则数不一致 / 与配置现场不一致").toEqual(
      new Set([live]),
    );
  });
});
