// @vitest-environment jsdom
/**
 * a11y 自动化的**执行者**（台账 E6 第三格）：把 `src/components/ui/*.stories.tsx` 每个故事按 Storybook 语义渲染、在 jsdom 跑 axe-core，
 * 补齐 `check-a11y-rules.cjs`（只判规则开关 ⇄ 台账）答不了的「界面真的违规吗」。五条实测口径：逐故事隔离（否则重复计数）、页面级规则显式关掉、
 * 渲不出来登记 `unrenderable`（双向）、按 `story.render ?? meta.render` + args 浅合并、`PAINT_SCOPE_RULES_OFF`（jsdom 无绘制事实 ⇒ 假通过）。台账 `scripts/gates/.a11y-axe-known.json` 无 `--update`，增删皆红。
 */
import { cleanup, render } from "@testing-library/react";
import { createElement, type ComponentType, type ReactNode } from "react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import KNOWN from "../scripts/gates/.a11y-axe-known.json";

import { isPlainRecord, isUnknownArray } from "../src/lib/is-record";
import { installJsdomCapabilityGate } from "./helpers/jsdom-capability";
import { captureConsole } from "./helpers/quiet-console";

type Finding = { component: string; nodes: number; rule: string };

/** 一个故事的渲染函数（CSF3 的 `render`：吃 args、出节点）。 */
type StoryFn = (args: Record<string, unknown>) => ReactNode;

type ArgTypes = Record<string, { defaultValue?: unknown } | undefined>;

type MetaShape = {
  args?: Record<string, unknown>;
  argTypes?: ArgTypes;
  component?: unknown;
  render?: StoryFn;
  title?: string;
};

type StoryShape = {
  args?: Record<string, unknown>;
  argTypes?: ArgTypes;
  /** 故事声明的 Storybook 参数。本用例只读一个键：`test.dangerouslyIgnoreUnhandledErrors`
   *  = 「这条故事**故意**在渲染期抛」（现场见 `use-lazy-chunk-fallback.stories.tsx` 的注释），
   *  它是「这堆 console 噪声可以收掉」的唯一凭据（ISSUE #6500）。 */
  parameters?: { test?: { dangerouslyIgnoreUnhandledErrors?: boolean } };
  render?: StoryFn;
};

type StoryModule = { default?: MetaShape } & Record<string, unknown>;

/** eager glob 的每份值都是普通对象；用类型守卫把 unknown 收成 StoryModule。 */
function isStoryModule(v: unknown): v is StoryModule {
  return isPlainRecord(v);
}

/** 故事对象的字段全可选，收窄只判「是普通对象」，字段类型由守卫签名保证。 */
function isStoryShape(v: unknown): v is StoryShape {
  return isPlainRecord(v);
}

/** meta.component 可能是函数组件，也可能是 forwardRef / memo 包装的对象组件。 */
function isComponentType(v: unknown): v is ComponentType<Record<string, unknown>> {
  return typeof v === "function" || (typeof v === "object" && v !== null);
}

type LedgerPairs = {
  unrenderable: Array<string>;
  violations: Array<{ component: string; rule: string }>;
};

/** asLedger 产出的 JSON 解析回来，逐字段校验后再读（不靠断言）。 */
function isLedgerPairs(v: unknown): v is LedgerPairs {
  if (!isPlainRecord(v)) {
    return false;
  }
  const unrenderable = v.unrenderable;
  const violations = v.violations;
  return (
    isUnknownArray(unrenderable) &&
    unrenderable.every((x) => typeof x === "string") &&
    isUnknownArray(violations) &&
    violations.every(
      (x) => isPlainRecord(x) && typeof x.component === "string" && typeof x.rule === "string",
    )
  );
}

/* eager glob 的泛型签名随 vite 版本变，不写死；每份模块过守卫后收进 StoryModule 表。 */
const globbed = import.meta.glob("../src/components/ui/*.stories.tsx", {
  eager: true,
});
const files: Record<string, StoryModule> = {};
for (const [path, mod] of Object.entries(globbed)) {
  if (isStoryModule(mod)) {
    files[path] = mod;
  }
}

/** 页面级规则：判的是「一整页」，对单枚裸渲染的组件没有意义（见文件头第 ② 条）。 */
const PAGE_SCOPE_RULES_OFF = [
  "region",
  "landmark-one-main",
  "landmark-unique",
  "landmark-no-duplicate-banner",
  "form-field-multiple-labels",
];

/**
 * 需要**真实绘制**的规则（`PAINT_SCOPE_RULES_OFF`）：jsdom 给不了它们要的事实，硬判得到「探测失败 ⇒ `incomplete` ⇒ 按 `violations` 收时丢掉」的假通过。
 * 三条理由（按 axe-core 4.x 调用点，规则改名/拆分时要重核）：`color-contrast` 要 canvas 度量 + 伪元素 `content` + 真实 `boundingClientRect`（jsdom 分别 null / 未实现 / 恒 0，且默认 `css: false`）；
 * `label-content-name-mismatch` 要 `visibleVirtual({ pixelThreshold })` 的像素阈值；`link-in-text-block` 要 `::before` 与真实 `display`。⚠️ 关掉≠覆盖，落点在 Storybook a11y 面板（人看，非机器判据），台账 E6 仍记空。
 */
const PAINT_SCOPE_RULES_OFF = [
  "color-contrast",
  "label-content-name-mismatch",
  "link-in-text-block",
];

const RULES_OFF = [...PAGE_SCOPE_RULES_OFF, ...PAINT_SCOPE_RULES_OFF];

/** `axe.run` 的第二参（关掉 RULES_OFF 那一批）。 */
type AxeOptions = NonNullable<Parameters<typeof axe.run>[1]>;

/* 提到模块级而不是在每个故事的调用点现拼（ISSUE #6500）：那一处外面套着
 * `describe → it → captureConsole(async …)` 三层回调，再把 `RULES_OFF.map(...)`
 * 的箭头函数放进去就是第 4 层 —— `max-nested-callbacks`（上限 3）当场红。
 * 这份选项与故事无关，本来也只需要算一次。 */
const AXE_OPTIONS: AxeOptions = {
  resultTypes: ["violations"],
  rules: Object.fromEntries(RULES_OFF.map((rule) => [rule, { enabled: false }])),
};

/** 组件文件（`button.tsx`）—— 登记的键用它，不随故事数量漂。 */
function componentOf(storyFile: string): string {
  return `${storyFile.replace("../src/components/ui/", "").replace(".stories.tsx", "")}.tsx`;
}

/** 一条失败原因压成一行（登记表不存它，只打印给人看 —— 见文件头第 ③ 条与「名单怎么改」）。 */
/**
 * 违规样本的唯一登记口：每个「组件 | 规则」只留第一条节点的两句证据。
 *
 * `node.html` 会被 axe 自己在长属性处截断（实测 `class="border-input focus-v..."`），
 * 光看它答不出「凭什么报我」；`failureSummary` 才是那半句 —— 它直接说「缺的是可见文本 /
 * 缺 aria-label / 需要的子角色没渲染」。两个都留，各截 300 字。
 */
function recordNodeSample(samples: Map<string, string>, pair: string, violation: axe.Result): void {
  if (samples.has(pair)) {
    return;
  }
  const first = violation.nodes[0];
  samples.set(
    pair,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    `${first?.failureSummary ?? "?"} ⟵ ${first?.target?.join(" ") ?? "?"}`.slice(0, 300),
  );
}

function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error).slice(0, 200);
  }
  /* 只给 `error.message` 常常是「Cannot read properties of undefined」这种指不出位置的话，
   * 而栈里第一个**指向 ui 组件文件**的帧恰好就是那一处。Windows 的栈用反斜杠，先归一。 */
  const frame = error.stack
    ?.split("\n")
    .map((l) => l.replaceAll("\\", "/"))
    .find((l) => l.includes("src/components/ui/"));
  return (
    frame !== undefined && frame !== "" ? `${error.message} ← ${frame.trim()}` : error.message
  ).slice(0, 200);
}

/** 一份逐字可粘的清单（判红时必须打印它 —— 红话要给得出下一步）。 */
function asLedger(findings: Array<Finding>, unrenderable: Array<string>): string {
  const byPair = new Map<string, Finding>();
  for (const f of findings) {
    const key = `${f.component}|${f.rule}`;
    const prev = byPair.get(key);
    byPair.set(key, { ...f, nodes: (prev?.nodes ?? 0) + f.nodes });
  }
  return JSON.stringify(
    {
      violations: [...byPair.values()]
        .sort((a, b) => `${a.component}|${a.rule}`.localeCompare(`${b.component}|${b.rule}`))
        .map((f) => ({ component: f.component, rule: f.rule, nodes: f.nodes })),
      unrenderable: [...new Set(unrenderable)].sort(),
    },
    null,
    2,
  );
}

describe("a11y 自动化：ui 基元的每个故事过 axe", () => {
  it("违规清单与 unrenderable 清单与登记表逐字一致（双向不陈旧）", async () => {
    /* 能力缺口的处置器必须在场。它由 `tests/setup.ts` 接线，这里断言的是「接线没断」：
     * vitest 若改了 jsdom 实例的挂载形状，`installJsdomCapabilityGate` 会静默回 null，
     * 那两行 `Not implemented` 就回来了 —— 而回来之后的形态与「本来就没噪音」同形。 */
    const capability = installJsdomCapabilityGate(globalThis);
    expect(capability, "jsdom 能力缺口的处置器没接上（见 tests/setup.ts）").not.toBeNull();
    /* 关掉的规则名必须**真的是 axe 里的规则**。打错一个字母的那一档，`axe.run` 会在
     * 每个故事上各抛一次「Rule not found」——几百条红看起来像「渲染面坏了」，
     * 而病灶是一个字符串。这里一次判掉（`RULES_OFF` = 页面级 + 绘制层两组，都覆盖）。 */
    const axeRuleIds = new Set(axe.getRules().map((rule) => rule.ruleId));
    expect(
      RULES_OFF.filter((rule) => !axeRuleIds.has(rule)),
      "RULES_OFF 里有点不出名的规则（打错字，或 axe 升级后改了名）",
    ).toEqual([]);
    /* 第 ⑤ 条的前提要被判出来，不是写在注释里相信：这一档不注入应用的样式表，
     * 所以 `text-white` / `bg-black` 落不进 computed style —— `color-contrast` 在这里
     * **从来没有判点**。哪天环境变了（有人把 CSS 注入打开），这一格先红，
     * 而那时该做的事是把上面那三条重新打开，不是把红压下去。 */
    const cssProbe = document.createElement("div");
    cssProbe.className = "text-white bg-black";
    document.body.append(cssProbe);
    const probeColor = window.getComputedStyle(cssProbe).color;
    cssProbe.remove();
    expect(
      probeColor,
      `探针拿到了 ${probeColor || "（空）"} —— 环境的 CSS 现在生效了，第 ⑤ 条的前提变了：重算 PAINT_SCOPE_RULES_OFF 那三条还该不该关着`,
    ).not.toBe("rgb(255, 255, 255)");

    const findings: Array<Finding> = [];
    /* 每条**新**违规留一个命中节点的 HTML（只第一条、截断）。登记表里只有
     * `(组件, 规则, 节点数)`，那三样不足以回答「凭什么报我」—— 而这一档最常见的
     * 争议正是「这是组件的缺陷，还是这一档渲出来的形态」。有了节点原文，
     * 定性不必再跑一遍去加探针。 */
    const nodeSamples = new Map<string, string>();
    const unrenderable: Array<string> = [];
    const reasons = new Map<string, string>();
    /* 收了噪声却没在故事里声明「故意报错」的那些键（ISSUE #6500）—— 静音不等于放行。 */
    const noisyUndeclared: Array<string> = [];
    const argTypeDefaultHits: Array<string> = [];
    let rendered = 0;

    for (const [path, mod] of Object.entries(files)) {
      const component = componentOf(path);
      const meta: MetaShape = mod.default ?? {};
      const Comp = meta.component;
      for (const [storyName, raw] of Object.entries(mod)) {
        if (storyName === "default") {
          continue;
        }
        if (!isStoryShape(raw)) {
          continue;
        }
        const story = raw;
        const key = `${component} > ${storyName}`;
        /* `argTypes[x].defaultValue` 在 Storybook 里由 argsEnhancers 折进 args。
         * 本用例的浅合并与它等价的前提是这一档为空 —— 出现了就是「渲的输入与
         * Storybook 不同」，当场红而不是让它变成一个安静的差别。 */
        for (const [argName, def] of Object.entries({
          ...meta.argTypes,
          ...story.argTypes,
        })) {
          if (def && "defaultValue" in def) {
            argTypeDefaultHits.push(`${key} > ${argName}`);
          }
        }
        const args = { ...meta.args, ...story.args };
        const renderFn =
          typeof story.render === "function"
            ? story.render
            : typeof meta.render === "function"
              ? meta.render
              : undefined;
        /* 每个故事一趟：渲染 → 判 → **立刻卸载**。放在 afterEach 里做等于没做
         * （见文件头第 ① 条，那一次的假存量比这份名单大两个数量级）。 */
        /* 用 holder 而不是 let view = null：赋值发生在 captureConsole 的回调里，
         * TS 的控制流分析看不到，let 会被**窄化成 null**，后面的 view?.unmount()
         * 于是报 Property unmount does not exist on type never（本文件实测）。 */
        const mountedView: { current: ReturnType<typeof render> | null } = { current: null };
        try {
          let tree: ReactNode;
          if (renderFn) {
            tree = renderFn(args);
          } else if (isComponentType(Comp)) {
            tree = createElement(Comp, args);
          } else {
            throw new Error("故事没有 render，meta.component 也不是组件");
          }
          /* Storybook 允许「副作用式 render」（不返回节点、直接改 DOM），也允许
           * `cond && <X/>` 这种渲成 `false` 的形状。这一档给不出那种画面时的正确说法是
           * **渲染不了**，而不是渲一棵空树让 axe 判通过 —— 空树的判定结果永远是「零违规」。 */
          if (tree === null || tree === undefined || tree === false || tree === "") {
            throw new Error("render 未返回可判的节点（副作用式 / 空 render）");
          }
          /* 渲染 + axe 跑在一个把 `console.error/warn` 收进内存的窗口里：错误态故事会由
           * React 与 `ErrorBoundary.componentDidCatch` 各自打一段 stderr，那是**现场**、
           * 不是缺陷 —— 但它和真错误在 CI 日志里长得一样（ISSUE #6500）。收掉之后
           * **必须**还判一次「这些故事声明过没有」，见本段末尾那段断言。 */
          // oxlint-disable-next-line no-await-in-loop -- 用例逐轮 await 以保持断言顺序与桩状态
          const { value: results, captured } = await captureConsole(async () => {
            const mounted = render(tree);
            mountedView.current = mounted;
            return axe.run(mounted.baseElement, AXE_OPTIONS);
          });
          const noiseCount = captured.errors.length + captured.warnings.length;
          if (noiseCount > 0 && story.parameters?.test?.dangerouslyIgnoreUnhandledErrors !== true) {
            noisyUndeclared.push(`${key}（${noiseCount} 条）`);
          }
          rendered += 1;
          for (const violation of results.violations) {
            findings.push({
              component,
              rule: violation.id,
              nodes: violation.nodes.length,
            });
            recordNodeSample(nodeSamples, `${component}|${violation.id}`, violation);
          }
        } catch (error) {
          /* 键里**不带错误文本**（见第 ③ 条）：登记表只承担「这一档覆盖不到它」这一件事。
           * 原因收在 `reasons` 里，判红时随消息打出来。 */
          unrenderable.push(key);
          reasons.set(key, reasonOf(error));
        } finally {
          mountedView.current?.unmount();
          cleanup();
        }
      }
    }

    /* 判据本身不许「读不到就当过」：故事面为空 ⇒ 枚举坏了（glob 路径、目录改名），
       这与「真的没有违规」是两件事 —— 前者必须红（§11.23「判据在场 ≠ 判据在跑」）。 */
    expect(
      rendered,
      `枚举到的故事渲染成功数为 ${rendered}（文件 ${Object.keys(files).length} 份）—— 为零说明这一档根本没在跑`,
    ).toBeGreaterThan(0);

    expect(
      argTypeDefaultHits,
      `argTypes 里出现了 defaultValue（${argTypeDefaultHits.join("、")}）—— Storybook 会把它折进 args，而本用例按「{...meta.args, ...story.args}」浅合并。先把它折进合并再登记，别拿与 Storybook 不同的输入判 a11y。`,
    ).toEqual([]);

    /* 静音不是放行（ISSUE #6500）：打了 stderr 的故事必须在**故事自己**那里声明
     * `parameters.test.dangerouslyIgnoreUnhandledErrors = true`。没声明却打了 ⇒ 那是没人
     * 预期的错误，把它点出来，而不是连日志一起收掉当没发生。 */
    expect(
      noisyUndeclared,
      `这些故事渲染时打了 console 输出、却没在故事里声明 parameters.test.dangerouslyIgnoreUnhandledErrors（${noisyUndeclared.join("、")}）—— 要么它是故意报错的现场（去故事里声明），要么是真错（别静音它）`,
    ).toEqual([]);

    const actual = asLedger(findings, unrenderable);
    /* SAFETY: 类型断言已复核 */
    const registered = asLedger(
      (KNOWN.violations as Array<Finding>).map((v) => ({
        ...v,
        nodes: 0,
      })),
      KNOWN.unrenderable,
    );
    const actualParsed: unknown = JSON.parse(actual);
    const registeredParsed: unknown = JSON.parse(registered);
    if (!isLedgerPairs(actualParsed) || !isLedgerPairs(registeredParsed)) {
      throw new Error("a11y 台账配对形状不对");
    }
    const actualPairs = actualParsed;
    const registeredPairs = registeredParsed;

    const found = new Set(actualPairs.violations.map((v) => `${v.component}|${v.rule}`));
    const registeredSet = new Set(
      registeredPairs.violations.map((v) => `${v.component}|${v.rule}`),
    );
    const newViolations = [...found].filter((p) => !registeredSet.has(p));
    const stale = [...registeredSet].filter((p) => !found.has(p));
    /* 渲染结果的差量**逐条**列出来（业主口径：这份名单会变，要一条一条读过再改账，
     * 不许顺手覆盖）。只给一个 delta 数字会让人直接粘贴 —— 而每一条的进出都是一次覆盖面的变化。 */
    const actualUnrenderable = new Set(actualPairs.unrenderable);
    const registeredUnrenderable = new Set(registeredPairs.unrenderable);
    const unrenderableGained = [...actualUnrenderable].filter(
      (k) => !registeredUnrenderable.has(k),
    );
    const unrenderableLost = [...registeredUnrenderable].filter((k) => !actualUnrenderable.has(k));

    /* 不一致时把**候选清单**落到系统临时目录（不是仓库、更不是登记表本身）：
     * 登记表的更新方式是「人读过再粘贴」，判据自己不许有「跑一下就绿」的出口
     * —— 这份文件只是省掉「从终端输出里刮 JSON」那一步（刮出来的东西不可靠）。 */
    if (
      newViolations.length > 0 ||
      stale.length > 0 ||
      unrenderableGained.length > 0 ||
      unrenderableLost.length > 0
    ) {
      const os = await import("node:os");
      const fse = await import("node:fs");
      fse.writeFileSync(`${os.tmpdir()}/a11y-axe-candidate.json`, `${actual}\n`, "utf8");
    }

    const gapLines = capability?.summaryLines() ?? [];
    expect(
      {
        newViolations,
        stale,
        unrenderableGained,
        unrenderableLost,
      },
      [
        `a11y 名单与登记表不一致。可逐字粘贴的新清单：\n${actual}`,
        newViolations.length > 0
          ? `新出现的违规（附第一个命中节点的原文，用来分「组件的缺陷」与「这一档渲出来的形态」）：\n${newViolations
              .map((p) => `  · ${p} —— ${nodeSamples.get(p) ?? "?"}`)
              .join("\n")}`
          : "",
        stale.length > 0
          ? `登记里已经不再命中的（修好了就该撤账）：\n${stale.map((p) => `  · ${p}`).join("\n")}`
          : "",
        unrenderableGained.length > 0
          ? `当轮渲不出来的（逐条原因，账里不存它）：\n${unrenderableGained
              .map((k) => `  · ${k} —— ${reasons.get(k) ?? "?"}`)
              .join("\n")}`
          : "",
        unrenderableLost.length > 0
          ? `当轮**渲得出来了**、登记该撤的（覆盖面变大了，不是坏消息）：\n${unrenderableLost
              .map((k) => `  · ${k}`)
              .join("\n")}`
          : "",
        gapLines.length > 0
          ? `本轮 jsdom 能力缺口的条数（确认「安静」是白名单在管，不是判据没跑）：\n${gapLines.join("\n")}`
          : "",
      ]
        .filter((l) => l !== "")
        .join("\n\n"),
    ).toEqual({
      newViolations: [],
      stale: [],
      unrenderableGained: [],
      unrenderableLost: [],
    });
  }, 600_000);
});
