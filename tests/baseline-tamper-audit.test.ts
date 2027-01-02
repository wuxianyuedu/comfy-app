/**
 * 基线/台账 JSON 的「手改抬数」归属核实表：逐张登记它是被自测拦、被登记为不拦，还是登记表型单列。
 * 验收口径：self-test 要有在盘用例；not-blocked 要有理由；registry 不按「抬数」判、单列。
 */
// 本用例运行期用 readdir 遍历下列仓库子树做全树断言（不是 import）——显式登记给
// 「受影响用例」增量面（规范 13 章 §13.5.8 声明机制；判据 scripts/gates/check-affected-readdir.cjs）：
// @affected-source scripts/
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const EXTERNAL = [
  "e2e/.runtime-budget-baseline.json",
  "src/lib/comfyui/object-info-baseline.json",
  "scripts/affected-tests/retired-baselines.json",
];

type AuditEntry = {
  /** 拦的用例文件、或 registry 的说明、或 not-blocked 的补充读数。 */
  evidence: string;
  file: string;
  kind: "not-blocked" | "registry" | "self-test";
  reason?: string;
};

const AUDIT: Array<AuditEntry> = [
  {
    evidence:
      "tests/a11y-axe-stories.test.ts:188 违规清单与 unrenderable 清单与登记表逐字一致（双向）",
    file: "scripts/gates/.a11y-axe-known.json",
    kind: "self-test",
  },
  {
    evidence: "规则档位与官方规则表对账，属登记表型",
    file: "scripts/gates/.a11y-rule-ledger.json",
    kind: "registry",
  },
  {
    evidence: "annotate 消费者索引，属登记表型",
    file: "scripts/gates/.annotate-consumers.json",
    kind: "registry",
  },
  {
    evidence: "入口重依赖白名单，属登记表型（按静态图事实判，不按计数抬数判）",
    file: "scripts/gates/.barrel-heavy-deps.json",
    kind: "registry",
  },
  {
    evidence: "自测覆盖 --update 拒涨与显式例外流程，未做 committed 基线对现场实测",
    file: "scripts/gates/.bundle-budget-baseline.json",
    kind: "not-blocked",
    reason: "依赖 next build 产物才能现算体积；手改 JSON 抬高预算不被自测拦，变更走评审 diff",
  },
  {
    evidence: "覆盖率门槛下降签字台账，属登记表型",
    file: "scripts/gates/.coverage-thresholds-signed.json",
    kind: "registry",
  },
  {
    evidence: "声明执行者索引，属登记表型",
    file: "scripts/gates/.declaration-readers.json",
    kind: "registry",
  },
  {
    evidence: "tests/dependency-audit.test.ts:199 双向对账：基线外新增红、基线里不再命中红",
    file: "scripts/gates/.dependency-audit-baseline.json",
    kind: "self-test",
  },
  {
    evidence: "自测覆盖 mergeBaseline --update 拒涨，未做 committed 基线对现场实测",
    file: "scripts/gates/.design-slop-baseline.json",
    kind: "not-blocked",
    reason: "计数由 Tailwind 源码扫描现算；手改 JSON 抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "自测覆盖 --update 拒涨与实际超基线判红，未做 committed 基线对现场实测",
    file: "scripts/gates/.form-field-wiring-baseline.json",
    kind: "not-blocked",
    reason: "计数由 JSX 扫描现算；手改 JSON 抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "判据执行者台账，属登记表型",
    file: "scripts/gates/.gate-executor-ledger.json",
    kind: "registry",
  },
  {
    evidence:
      "tests/check-gate-selftests.test.ts: 正反样本覆盖清单过期 / 非法状态 / 孤立条目，真仓检查核对份数与状态",
    file: "scripts/gates/.gate-selftest-inventory.json",
    kind: "self-test",
  },
  {
    evidence: "门禁阈值与理由台账，属登记表型",
    file: "scripts/gates/.gate-thresholds.json",
    kind: "registry",
  },
  {
    evidence: "自测覆盖 --update 拒涨，未做 committed 基线对现场实测",
    file: "scripts/gates/.idempotency-baseline.json",
    kind: "not-blocked",
    reason: "计数需扫描 React 写端点并跑规则；手改 JSON 抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "自测覆盖 mergeTransitionAll --update 拒涨，未做 committed 基线对现场实测",
    file: "scripts/gates/.motion-contract.json",
    kind: "not-blocked",
    reason: "transitionAll 是计数棘轮，其余为动效登记表；手改抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "按需职责清单，属登记表型",
    file: "scripts/gates/.on-demand-duties.json",
    kind: "registry",
  },
  {
    evidence: "仅测试 / story 可达生产模块的登记表，属登记表型",
    file: "scripts/gates/.production-reachability-registry.json",
    kind: "registry",
  },
  {
    evidence: "仅评审条款清单，属登记表型",
    file: "scripts/gates/.review-only-clauses.json",
    kind: "registry",
  },
  {
    evidence: "Rust 覆盖率门槛，自测只判 updateVerdict 拒回退，未做 committed 基线对实测",
    file: "scripts/gates/.rust-coverage-baseline.json",
    kind: "not-blocked",
    reason:
      "现算需跑 Rust 全量 instrumentation 编译（分钟级）；手改抬门槛不被自测拦，变更走评审 diff",
  },
  {
    evidence:
      "tests/scripts-runtime-ratchet.test.ts:143 真仓读数 ⇄ 基线逐条对账（涨了 / 名单漂了 / 名单外新命中都红）",
    file: "scripts/gates/.scripts-runtime-ratchet-baseline.json",
    kind: "self-test",
  },
  {
    evidence: "真仓自测核账本形状与逐格合计，未做 committed 逐格对真实现场 tsc",
    file: "scripts/gates/.scripts-typecheck-baseline.json",
    kind: "not-blocked",
    reason: "现算需跑脚本档全量 tsc；手改 JSON 抬格不被自测拦，变更走评审 diff",
  },
  {
    evidence: "tests/storybook-component-coverage.test.ts:103 基线数字与现场扫描逐项相等",
    file: "scripts/gates/.storybook-coverage-baseline.json",
    kind: "self-test",
  },
  {
    evidence: "任务元数据消费者索引，属登记表型",
    file: "scripts/gates/.task-meta-consumers.json",
    kind: "registry",
  },
  {
    evidence: "测试 todo 消费者索引，属登记表型",
    file: "scripts/gates/.test-todo-consumers.json",
    kind: "registry",
  },
  {
    evidence: "登记表型单列：@ts-nocheck 文件台账，由真仓正控核对份数 = 条数（另见 7144 口径）",
    file: "scripts/gates/.ts-nocheck-baseline.json",
    kind: "registry",
  },
  {
    evidence: "自测覆盖 --update 遇上涨拒绝，未做 committed 基线对真实现场对账",
    file: "scripts/gates/.tsc-diagnostic-executors.json",
    kind: "not-blocked",
    reason: "现算需跑全量 tsc 诊断扫描；手改 JSON 抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "棘轮车道已空、基线只写空账，自测已覆盖全部判据转硬闸",
    file: "scripts/gates/.ui-primitives-baseline.json",
    kind: "not-blocked",
    reason: "棘轮已退役无成员（--update 写回空 rules）；手改 JSON 抬数不影响已翻硬闸的判据",
  },
  {
    evidence:
      "ui/ 基元登记（shadcn 原件 ⇄ 自写件两列），属登记表型；双向一致由 tests/ui-primitive-registry.test.ts 判",
    file: "scripts/gates/.ui-primitive-registry.json",
    kind: "registry",
  },
  {
    evidence: "视觉节奏角色与强调预算登记，属登记表型",
    file: "scripts/gates/.visual-rhythm.json",
    kind: "registry",
  },
  {
    evidence: "自测覆盖 --update 建立/拒涨与下降提示，未做 committed 基线对真实现场对账",
    file: "scripts/gates/.void-floats-baseline.json",
    kind: "not-blocked",
    reason: "计数由 src/lib AST 现算；手改 JSON 抬数不被自测拦，变更走评审 diff",
  },
  {
    evidence: "写端点限流豁免清单，属登记表型",
    file: "scripts/gates/.write-rate-limit-exempt.json",
    kind: "registry",
  },
  {
    evidence:
      "tests/e2e-runtime-budget.test.ts:285 基线读数与 spec 逐字一致，但实测预算不是违规计数棘轮",
    file: "e2e/.runtime-budget-baseline.json",
    kind: "not-blocked",
    reason: "性能预算校准常量非违规计数上限；同步 spec 不一致会红，两边同改抬预算不拦，走评审 diff",
  },
  {
    evidence: "object-info 离线缓存快照，测试只判三层读取语义，非违规计数棘轮",
    file: "src/lib/comfyui/object-info-baseline.json",
    kind: "not-blocked",
    reason: "数据快照不是违规计数，由同步工具从本机刷新；不按抬数棘轮判",
  },
  {
    evidence: "已退役基线名录，属登记表型",
    file: "scripts/affected-tests/retired-baselines.json",
    kind: "registry",
  },
];

function liveBaselineFiles(): Array<string> {
  const gates = path.join(ROOT, "scripts", "gates");
  const dotJson = readdirSync(gates)
    .filter((name) => name.startsWith(".") && name.endsWith(".json"))
    .map((name) => `scripts/gates/${name}`);
  return [...dotJson, ...EXTERNAL].sort();
}

describe("基线/台账 JSON 手改抬数归属核实", () => {
  it("覆盖 scripts/gates 的点号 JSON 与三份外围基线，无漏无双", () => {
    const live = liveBaselineFiles();
    const listed = AUDIT.map((entry) => entry.file).sort();
    expect(listed).toEqual(live);
  });

  it("每一条分类都有在盘证据或理由（self-test 有用例、not-blocked 有理由）", () => {
    const problems: Array<string> = [];
    for (const entry of AUDIT) {
      if (!existsSync(path.join(ROOT, entry.file))) {
        problems.push(`${entry.file} 不在盘`);
      }
      if (entry.kind === "self-test") {
        const match = /^(?<file>[^:]+)/.exec(entry.evidence)?.groups?.["file"];
        if (!match || !existsSync(path.join(ROOT, match))) {
          problems.push(`${entry.file} 的 self-test 用例不在盘：${entry.evidence}`);
        }
      }
      if (entry.kind === "not-blocked" && (entry.reason?.length ?? 0) < 12) {
        problems.push(`${entry.file} 的 not-blocked 理由过短`);
      }
      if (entry.kind === "registry" && entry.evidence.trim().length < 4) {
        problems.push(`${entry.file} 的 registry 说明过短`);
      }
    }
    expect(problems).toEqual([]);
  });
});
