/**
 * 视觉反模式闸的可测面（ISSUE #5744）：`scanSlop`（两条正则）与 `compareBaseline`（棘轮比对）。
 *
 * 为什么只测纯函数而不搭沙箱：这一格的判决路径在 `check-design-slop.cjs` 的 `main()` 里，
 * 而它读的是仓库自己的 `src/**` 与登记表 —— 沙箱里跑真脚本要连带拷 `src`、`tests/helpers`
 * 与登记表三处依赖，脆且慢（Windows 上还要整块 skip）。两条规则的正则与「新文件 / 超限 /
 * 死条目」三分支才是会漂的地方，用例直接喂合成源码与合成计数打它们，等于把判据的
 * 判别力钉在原地；真实仓库的读数由钩子那一跑承担。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectActionableRefusal } from "./helpers/ratchet-refusal";

const requireCjs = createRequire(import.meta.url);

type SlopHit = { line: number; token: string };
type SlopGate = {
  compareBaseline: (
    registered: Record<string, number>,
    counts: Map<string, number>,
  ) => { dead: Array<string>; fresh: Array<string>; over: Array<string> };
  mergeBaseline: (
    previous: Record<string, number>,
    counts: Map<string, number>,
  ) => { next: Record<string, number>; raised: Array<string> };
  scanSlop: (code: string) => { gradientText: Array<SlopHit>; palette: Array<SlopHit> };
};

/** `require` 的返回值天然是 `any`，先落成 `unknown`，再用形状守卫收窄（不做类型断言）。 */
const gateModule: unknown = requireCjs(
  path.resolve(import.meta.dirname, "../scripts/gates/check-design-slop.cjs"),
);

function isSlopGate(value: unknown): value is SlopGate {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    typeof Reflect.get(value, "scanSlop") === "function" &&
    typeof Reflect.get(value, "compareBaseline") === "function" &&
    typeof Reflect.get(value, "mergeBaseline") === "function"
  );
}

if (!isSlopGate(gateModule)) {
  throw new Error("check-design-slop.cjs 没有导出 scanSlop / compareBaseline（判据被改坏了）");
}

const { scanSlop, compareBaseline, mergeBaseline } = gateModule;

describe("check-design-slop · scanSlop", () => {
  it("抓到调色板工具类（含渐变停靠色与色阶）", () => {
    const { palette } = scanSlop(
      '<div className="bg-slate-800 text-zinc-400 border-rose-200 from-yellow-500/20" />',
    );
    expect(palette.map((hit) => hit.token)).toEqual([
      "bg-slate-800",
      "text-zinc-400",
      "border-rose-200",
      "from-yellow-500",
    ]);
  });

  it("不误伤语义 token、bg-clip-padding 与不带色阶的类名", () => {
    const { palette } = scanSlop(
      '<div className="bg-brand text-ink-muted border-border bg-clip-padding bg-slate-800/50" />',
    );
    /* `bg-slate-800/50` 带透明度仍是调色板裸类 ⇒ 只放行前三类与 `bg-clip-padding`。 */
    expect(palette.map((hit) => hit.token)).toEqual(["bg-slate-800"]);
  });

  it("抓到渐变文字，且 `bg-clip-padding` 不算", () => {
    const gradient = scanSlop('<h1 className="bg-clip-text text-transparent" />');
    expect(gradient.gradientText).toHaveLength(1);
    const padding = scanSlop('<div className="bg-clip-padding" />');
    expect(padding.gradientText).toHaveLength(0);
    const css = scanSlop("h1 { background-clip: text; }");
    expect(css.gradientText).toHaveLength(1);
  });

  it("行号从 1 起，按行计（多行源码不串味）", () => {
    const { palette } = scanSlop('const a = "bg-brand";\nconst b = "bg-slate-700";\n');
    expect(palette).toEqual([{ token: "bg-slate-700", line: 2 }]);
  });
});

describe("check-design-slop · compareBaseline", () => {
  it("未登记的文件是新命中", () => {
    const { fresh } = compareBaseline({}, new Map([["src/a.tsx", 2]]));
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toContain("src/a.tsx");
  });

  it("计数上涨算超限，持平与下降都放行", () => {
    expect(compareBaseline({ "src/a.tsx": 2 }, new Map([["src/a.tsx", 3]])).over).toHaveLength(1);
    expect(compareBaseline({ "src/a.tsx": 2 }, new Map([["src/a.tsx", 2]])).over).toHaveLength(0);
    expect(compareBaseline({ "src/a.tsx": 2 }, new Map([["src/a.tsx", 1]])).over).toHaveLength(0);
  });

  it("登记了却归零（或文件已没了）算死条目", () => {
    const { dead } = compareBaseline({ "src/gone.tsx": 4 }, new Map());
    expect(dead).toHaveLength(1);
    expect(dead[0]).toContain("src/gone.tsx");
  });
});

describe("check-design-slop · mergeBaseline（--update 拒涨，台账 E5）", () => {
  it("计数上涨 ⇒ 给出理由，且落盘值仍是旧值（不把新命中记成存量）", () => {
    const { next, raised } = mergeBaseline({ "src/a.tsx": 2 }, new Map([["src/a.tsx", 5]]));
    expect(raised).toHaveLength(1);
    expect(raised[0]).toContain("src/a.tsx");
    expect(next["src/a.tsx"]).toBe(2);
    /* 台账 E5 第 ⑥ 步：拒涨那句话必须给出上涨态里可执行的下一步（不能是「再跑 --update」这种死路）。 */
    expectActionableRefusal(raised.join("\n"), "check-design-slop.cjs");
  });

  it("计数下降 ⇒ 写小；新文件 ⇒ 首次登记；两者都不拒", () => {
    const { next, raised } = mergeBaseline(
      { "src/a.tsx": 4 },
      new Map([
        ["src/a.tsx", 1],
        ["src/b.tsx", 3],
      ]),
    );
    expect(raised).toHaveLength(0);
    expect(next).toEqual({ "src/a.tsx": 1, "src/b.tsx": 3 });
  });

  it("归零的文件被删条目（与「死条目要清掉」同口径）", () => {
    const { next, raised } = mergeBaseline({ "src/gone.tsx": 4 }, new Map());
    expect(raised).toHaveLength(0);
    expect(next).toEqual({});
  });
});
