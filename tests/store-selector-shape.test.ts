/**
 * 「视图层 store selector 不许现拼对象 / 现造新数组」判据自身的用例（ISSUE #1780），与 router 信封那份同构：三层缺一都会静默失效。
 * ① 真扫 `src/**` 按名字匹配 store 订阅 hook，断言无对象字面量 / `.map`·`.filter` 造数组，并断言扫描面非空（路径写错时「零命中」像「全修好了」）；② 名单的唯一出处 `scripts/lib/store-selector-hooks.mjs`（#6415 起两份配置都 import 它，不再各抄一份）必须覆盖全部 `create<...>()` 出来的 zustand store（漏登记 = 新 store 失去保护）。
 * ③ 用真 oxlint CLI 最小探针验行为：反模式必须报、合法写法必须不报 ——「有配置 ≠ 配置在跑」（§11.7）。按**名字**限定而非 `/^use[A-Z]/` 泛匹配的理由见判决配置注释（`useMemo`/`useState` 的合法写法会被泛匹配全报）。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { probeRules } from "./helpers/oxlint-probe";
import { stripComments } from "./helpers/strip-comments";

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
/** #2777：这条规则的生效面已切到 oxlint 判决配置（#3157 起 eslint 已退役，它是唯一出处）。 */
const CONFIG = path.join(ROOT, "oxlint.parity.config.mjs");
/** 全量评估尺里也有一份同名清单（两份必须逐字一致，见下面 ② 的用例）。 */
const RULER_CONFIG = path.join(ROOT, "oxlint.config.ts");

/** 递归收集 `src/**` 下的全部 `.ts` / `.tsx`（跳过用例与 story）。 */
function sourceFiles(dir = SRC): Array<string> {
  const out: Array<string> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full));
      continue;
    }
    if (!/\.tsx?$/.test(entry.name)) {
      continue;
    }
    if (/\.(?:test|stories)\.tsx?$/.test(entry.name)) {
      continue;
    }
    out.push(full);
  }
  return out;
}

/** 仓库里真实的 zustand store hook 名（`export const useXxx = create<...>()`）。 */
function realStoreHooks(): Array<string> {
  const names = new Set<string>();
  for (const file of sourceFiles()) {
    const code = stripComments(readFileSync(file, "utf8"));
    for (const m of code.matchAll(
      /export\s+const\s+(?<hook>use[A-Za-z0-9_]+)\s*=\s*create(?:Store)?\s*[<(]/g,
    )) {
      const name = m.groups?.["hook"] ?? "";
      if (name !== "") {
        names.add(name);
      }
    }
  }
  return [...names].sort();
}

/** `STORES` 里没有、但语义上同样是「订阅 store state」的取数 hook。 */
const EXTRA_SUBSCRIBERS = [
  // 面板订阅句柄：LogProvider 用 `useStore(createStore<...>())` 造出来再导出，
  // 不是 `create<...>()` 直接产出的单例，所以上面那个正则扫不到它。
  "useLogPanel",
];

/** 名单与两条规则项的唯一出处（#6415 起两份配置都 import 它，不再各抄一份）。 */
const ROSTER = path.join(ROOT, "scripts/lib/store-selector-hooks.mjs");

/** 从唯一出处取 `STORE_SELECTOR_HOOKS` 清单（不在此重抄一份）。 */
function configuredHooks(file = ROSTER): Array<string> {
  const src = readFileSync(file, "utf8");
  const block = /STORE_SELECTOR_HOOKS = (?:Object\.freeze\()?\[(?<block>[\s\S]*?)\]/.exec(src)
    ?.groups?.["block"];
  if (block === undefined || block === "") {
    return [];
  }
  return [...block.matchAll(/"(?<name>[^"]+)"/g)]
    .map((m) => m.groups?.["name"] ?? "")
    .filter((n) => n.length > 0)
    .sort();
}

describe("① 存量为零：视图层没有现拼对象 / 现造新数组的 store selector", () => {
  it("扫描面非空（路径写错时「零命中」是假绿）", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(200);
    for (const f of files.slice(0, 5)) {
      expect(statSync(f).isFile()).toBe(true);
    }
  });

  it("没有 store selector 造新引用的调用点", () => {
    const hooks = configuredHooks();
    expect(hooks.length).toBeGreaterThan(3);
    const names = hooks.join("|");
    // ⚠️ 判据必须容忍**换行**：真实代码里 `useMessageCenterStore((s) =>\n
    // s.messages.filter(...))` 是常见写法，只按单行匹配会整片漏掉
    // （实测：单行版对注入的反模式毫无反应）。所以先把源码压成单行再匹配。
    const oneLine = (code: string) => code.replaceAll(/\s+/g, " ");
    const objLiteral = new RegExp(
      `\\b(?:${names})\\s*\\(\\s*\\(?[A-Za-z_$][\\w$]*\\)?\\s*=>\\s*[({[]`,
    );
    const newArray = new RegExp(
      `\\b(?:${names})\\s*\\(\\s*\\(?[A-Za-z_$][\\w$]*\\)?\\s*=>\\s*[^)]*?\\.(?:map|filter|slice|concat|sort)\\(`,
    );
    const hits: Array<string> = [];
    for (const file of sourceFiles()) {
      const flat = oneLine(stripComments(readFileSync(file, "utf8")));
      for (const re of [objLiteral, newArray]) {
        const m = re.exec(flat);
        if (m) {
          hits.push(`${path.relative(ROOT, file)}  ~${m[0].trim()}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});

describe("② 清单与仓库同步：漏登记新 store 会红", () => {
  it("每个真实 zustand store 都在 STORE_SELECTOR_HOOKS 里", () => {
    const configured = configuredHooks();
    const missing = realStoreHooks().filter((h) => !configured.includes(h));
    expect(missing).toEqual([]);
  });

  it("清单里每一项都对应仓库里真实存在的 hook", () => {
    const real = new Set([...realStoreHooks(), ...EXTRA_SUBSCRIBERS]);
    const phantom = configuredHooks().filter((h) => !real.has(h));
    expect(phantom).toEqual([]);
  });

  it("清单有多条（扫描面不是空的）", () => {
    expect(configuredHooks().length).toBeGreaterThan(3);
  });

  it("两份配置都 import 唯一出处，不再各抄一份名单（#6415：抄两份就得再写一条对照用例）", () => {
    const paritySource = [
      CONFIG,
      path.join(ROOT, "scripts/lib/oxlint-parity-overrides-a.mjs"),
      path.join(ROOT, "scripts/lib/oxlint-parity-overrides-b.mjs"),
    ]
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    for (const src of [paritySource, readFileSync(RULER_CONFIG, "utf8")]) {
      expect(src).toContain("store-selector-hooks.mjs");
      /* 反向：名单本体不许再落在配置里 —— 落回去就等于把唯一出处又拆成两份。 */
      expect(src.includes("const STORE_SELECTOR_HOOKS = [")).toBe(false);
    }
  });
});

describe("③ selector 真的会响", () => {
  /* 两条 selector 的定义现在住在唯一出处里（#6415），探针取的就是那一份。 */
  const src = readFileSync(ROSTER, "utf8");

  /** 从配置里取出两条真实 selector（模板变量换成清单内容），不在此重抄定义。 */
  function realSelectors(): Array<string> {
    const hooks = configuredHooks().join("|");
    return src
      .split("\n")
      .filter((line) => line.includes("CallExpression[callee.name"))
      .map((line) => {
        const body = /selector:\s*`(?<body>[^`]*)`/.exec(line)?.groups?.["body"] ?? "";
        return body.replace('${STORE_SELECTOR_HOOKS.join("|")}', hooks);
      })
      .filter((s) => s.length > 0);
  }

  it("配置里确实声明了两条带箭头函数体的 selector", () => {
    expect(src).toContain("STORE_SELECTOR_HOOKS");
    expect(realSelectors().length).toBe(2);
    expect(realSelectors()[0]).toContain('body.type="ObjectExpression"');
    expect(realSelectors()[1]).toContain("callee.property.name");
  });

  it("反模式报、合法写法不报", () => {
    const selectors = realSelectors();
    expect(selectors.length).toBe(2);
    const hits = probeRules(
      {
        "eslint-js/no-restricted-syntax": [
          "error",
          ...selectors.map((selector) => ({ selector, message: "x" })),
        ],
      },
      {
        // 反模式：对象字面量 / 造新数组
        "object.ts": `const a = useShellTabs((s) => ({ tabs: s.tabs, active: s.activeTabId }));`,
        "new-array.ts": `const b = useMessageCenterStore((s) => s.messages.filter((m) => !m.read));`,
        // 合法：原始值 / store 里已固化的引用 / reduce 成原始值
        "primitive.ts": `const c = useShellTabs((s) => s.activeTabId);`,
        "store-value.ts": `const d = useLogCategoryStore((s) => s.enabled);`,
        "reduce.ts": `const e = useMessageCenterStore((s) => s.messages.reduce((n, m) => n + (m.read ? 0 : 1), 0));`,
        // 普通 React hook 造对象**不在拦的范围**（泛匹配 `use[A-Z]` 会误报一片）
        "use-memo.ts": `const f = useMemo(() => ({ n: 1 }), []);`,
        "use-state.ts": `const g = useState(() => rows.slice(0, 8));`,
      },
    );
    expect(hits.has("object.ts"), "对象字面量必须报").toBe(true);
    expect(hits.has("new-array.ts"), "造新数组必须报").toBe(true);
    expect(hits.has("primitive.ts"), "只取原始值不该报").toBe(false);
    expect(hits.has("store-value.ts"), "取 store 里已固化的引用不该报").toBe(false);
    expect(hits.has("reduce.ts"), "reduce 成原始值不该报").toBe(false);
    expect(hits.has("use-memo.ts"), "useMemo 造对象不在拦的范围").toBe(false);
    expect(hits.has("use-state.ts"), "useState 造数组不在拦的范围").toBe(false);
  });
});
