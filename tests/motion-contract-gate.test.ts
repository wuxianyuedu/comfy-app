/**
 * 动效契约闸的可测面（ISSUE #5827）：`scanMotion`（时长 / 曲线 / 回弹 / transition-all）
 * 与 `compareContract`（登记 ⇄ 实测四分支）、`mergeTransitionAll`（`--update` 只许降）。
 *
 * 为什么只测纯函数：判决路径在 `check-motion-contract.cjs` 的 `main()` 里，读的是仓库
 * 自己的 `src/**` 与登记表 —— 沙箱里跑真脚本要连带拷三处依赖，脆且慢（Windows 上还要
 * 整块 skip）。会漂的是「三种 duration 写法」「曲线控制点出 [0,1]」与「新文件 / 超限 /
 * 死条目」这几支，用例直接喂合成源码与合成计数打它们；真实读数的由钩子那一跑承担。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectActionableRefusal } from "./helpers/ratchet-refusal";

const requireCjs = createRequire(import.meta.url);

type DurationHit = { line: number; token: string; value: number };
type CurveHit = { line: number; overshoot: boolean; token: string };
type MotionHit = {
  bounces: Array<{ line: number; token: string }>;
  curves: Array<CurveHit>;
  durations: Array<DurationHit>;
  transitionAll: number;
};
type Measured = {
  curves: Map<string, Array<string>>;
  durations: Map<number, Array<string>>;
  transitionAll: number;
};
type MotionGate = {
  compareContract: (
    contract: {
      durations: Record<string, Record<string, string>>;
      easings: Record<string, Record<string, string>>;
      transitionAll: Record<string, number>;
    },
    measured: Map<string, Measured>,
  ) => {
    dead: Array<string>;
    fresh: Array<string>;
    hard: Array<string>;
    over: Array<string>;
    unregistered: Array<string>;
  };
  DURATION_STEPS: Array<number>;
  mergeTransitionAll: (
    previous: Record<string, number>,
    measured: Map<string, { transitionAll: number }>,
  ) => { next: Record<string, number>; refused: Array<string> };
  scanMotion: (code: string) => MotionHit;
};

const gateModule: unknown = requireCjs(
  path.resolve(import.meta.dirname, "../scripts/gates/check-motion-contract.cjs"),
);

function isMotionGate(value: unknown): value is MotionGate {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    typeof Reflect.get(value, "scanMotion") === "function" &&
    typeof Reflect.get(value, "compareContract") === "function" &&
    typeof Reflect.get(value, "mergeTransitionAll") === "function" &&
    Array.isArray(Reflect.get(value, "DURATION_STEPS"))
  );
}

if (!isMotionGate(gateModule)) {
  throw new Error(
    "check-motion-contract.cjs 没有导出 scanMotion / compareContract / mergeTransitionAll（判据被改坏了）",
  );
}

const { DURATION_STEPS, scanMotion, compareContract, mergeTransitionAll } = gateModule;

/** 空登记表（三段的形状都要在，比对函数按它取默认值）。 */
const EMPTY_CONTRACT = { durations: {}, easings: {}, transitionAll: {} };

/** 把一次扫描结果收成 `compareContract` 要的 measured 形状。 */
function measuredOf(rel: string, hit: MotionHit): Map<string, Measured> {
  return new Map([
    [
      rel,
      {
        curves: new Map(hit.curves.map((c) => [c.token, [c.token]])),
        durations: new Map(
          [...new Set(hit.durations.map((d) => d.value))].map((ms) => [
            ms,
            hit.durations.filter((d) => d.value === ms).map((d) => d.token),
          ]),
        ),
        transitionAll: hit.transitionAll,
      },
    ],
  ]);
}

describe("check-motion-contract · 挡位表", () => {
  it("六档就是 0/100/150/200/300/500（改它就是改契约，必须过人的眼）", () => {
    expect(DURATION_STEPS).toEqual([0, 100, 150, 200, 300, 500]);
  });
});

describe("check-motion-contract · scanMotion", () => {
  it("三种 duration 写法都解析成毫秒", () => {
    const hit = scanMotion(
      '<div className="duration-150 transition" /><div className="duration-[0.35s]" /><div className="duration-[350ms]" />',
    );
    expect(hit.durations.map((d) => d.value)).toEqual([150, 350, 350]);
  });

  it("不误伤 duration 之外的词（duration- 前缀与相邻类名）", () => {
    const hit = scanMotion('<div className="animation-duration-300 my-duration-200" />');
    expect(hit.durations).toHaveLength(0);
  });

  it("cubic-bezier 原样收下，控制点出 [0,1] 判回弹", () => {
    const hit = scanMotion(
      "transition: all 350ms cubic-bezier(0.22, 1, 0.36, 1);\ntransition: all 400ms cubic-bezier(0.34, 1.56, 0.64, 1);",
    );
    expect(hit.curves.map((c) => c.overshoot)).toEqual([false, true]);
  });

  it("animate-bounce 与 animate-[ bounce… ] 都算回弹", () => {
    const hit = scanMotion(
      '<div className="animate-bounce" /><div className="animate-[bounce_1s]" />',
    );
    expect(hit.bounces.map((b) => b.token)).toEqual(["animate-bounce", "animate-[bounce_1s]"]);
  });

  it("transition-all 按行计数（同一行两处算两处）", () => {
    const hit = scanMotion(
      'const a = "transition-all";\n<div className="transition-all hover:transition-all" />',
    );
    expect(hit.transitionAll).toBe(3);
  });

  it("行号从 1 起", () => {
    const hit = scanMotion('const a = "bg-brand";\nconst b = "duration-1000";\n');
    expect(hit.durations).toEqual([{ line: 2, token: "duration-1000", value: 1000 }]);
  });
});

describe("check-motion-contract · compareContract", () => {
  it("挡位内的时长不需要登记", () => {
    const hit = scanMotion('<div className="duration-150" />');
    expect(compareContract(EMPTY_CONTRACT, measuredOf("src/a.tsx", hit)).unregistered).toHaveLength(
      0,
    );
  });

  it("档外时长未登记 ⇒ 未登记；登记过 ⇒ 放行", () => {
    const hit = scanMotion('<div className="duration-1000" />');
    const measured = measuredOf("src/a.tsx", hit);
    expect(compareContract(EMPTY_CONTRACT, measured).unregistered).toHaveLength(1);
    const registered = {
      ...EMPTY_CONTRACT,
      durations: { "src/a.tsx": { "1000": "进度条填充要连续" } },
    };
    expect(compareContract(registered, measured).unregistered).toHaveLength(0);
  });

  it("一次性曲线未登记 ⇒ 未登记；登记过 ⇒ 放行", () => {
    const hit = scanMotion("transition: 350ms cubic-bezier(0.22, 1, 0.36, 1);");
    const measured = measuredOf("src/a.tsx", hit);
    expect(compareContract(EMPTY_CONTRACT, measured).unregistered).toHaveLength(1);
    const registered = {
      ...EMPTY_CONTRACT,
      easings: { "src/a.tsx": { "cubic-bezier(0.22,1,0.36,1)": "上游配方" } },
    };
    expect(compareContract(registered, measured).unregistered).toHaveLength(0);
  });

  it("transition-all：未登记是新文件，上涨是超限，持平与下降放行", () => {
    const two = measuredOf("src/a.tsx", scanMotion('"transition-all transition-all"'));
    expect(compareContract(EMPTY_CONTRACT, two).fresh).toHaveLength(1);
    expect(
      compareContract({ ...EMPTY_CONTRACT, transitionAll: { "src/a.tsx": 1 } }, two).over,
    ).toHaveLength(1);
    expect(
      compareContract({ ...EMPTY_CONTRACT, transitionAll: { "src/a.tsx": 2 } }, two).over,
    ).toHaveLength(0);
    const one = measuredOf("src/a.tsx", scanMotion('"transition-all"'));
    expect(
      compareContract({ ...EMPTY_CONTRACT, transitionAll: { "src/a.tsx": 2 } }, one).over,
    ).toHaveLength(0);
  });

  it("登记了却没人用 ⇒ 死条目（时长 / 曲线 / transition-all 三张表都判）", () => {
    const contract = {
      durations: { "src/gone.tsx": { "700": "why" } },
      easings: { "src/gone.tsx": { "cubic-bezier(0.22,1,0.36,1)": "why" } },
      transitionAll: { "src/gone.tsx": 2 },
    };
    const { dead } = compareContract(contract, new Map());
    expect(dead).toHaveLength(3);
    expect(dead.join("\n")).toContain("src/gone.tsx");
  });

  it("登记表里有多余的毫秒键、源码里只剩另一档 ⇒ 只判多余那条为死条目", () => {
    const hit = scanMotion('<div className="duration-700" />');
    const contract = {
      ...EMPTY_CONTRACT,
      durations: { "src/a.tsx": { "700": "why", "1000": "why" } },
    };
    const { dead, unregistered } = compareContract(contract, measuredOf("src/a.tsx", hit));
    expect(unregistered).toHaveLength(0);
    expect(dead).toHaveLength(1);
    expect(dead[0]).toContain("1000");
  });
});

describe("check-motion-contract · mergeTransitionAll（--update 只碰这一张表）", () => {
  it("计数上涨 ⇒ 拒绝并给出可执行出路，落盘值仍是旧值", () => {
    const { next, refused } = mergeTransitionAll(
      { "src/a.tsx": 1 },
      new Map([["src/a.tsx", { transitionAll: 3 }]]),
    );
    expect(refused).toHaveLength(1);
    expect(next["src/a.tsx"]).toBe(1);
    expectActionableRefusal(refused.join("\n"), "check-motion-contract.cjs");
  });

  it("新文件 ⇒ 拒绝（时长/曲线的 why 不许脚本代写）", () => {
    const { next, refused } = mergeTransitionAll(
      {},
      new Map([["src/b.tsx", { transitionAll: 2 }]]),
    );
    expect(refused).toHaveLength(1);
    expect(next["src/b.tsx"]).toBeUndefined();
  });

  it("计数下降 ⇒ 写小；归零 ⇒ 删条目", () => {
    const { next, refused } = mergeTransitionAll(
      { "src/a.tsx": 4, "src/gone.tsx": 2 },
      new Map([["src/a.tsx", { transitionAll: 1 }]]),
    );
    expect(refused).toHaveLength(0);
    expect(next).toEqual({ "src/a.tsx": 1 });
  });
});
