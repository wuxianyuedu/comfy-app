/**
 * `pnpm agent:index` —— 两个代码索引工具的就绪读数入口（ISSUE #2762）：索引没建时语义查询返回空而不报错，会被读成「仓库里没有现成实现」。
 * 判据钉来源：codegraph 未建索引退出码仍 0，只认 `initialized`（拿退出码会把「没建」读成「就绪」）；zvec-grep 只认 `zg status --check-ready` 退出码。
 * zvec 输出原样转发（非零且无「not ready」⇒ 归「没结论」，不折成「没就绪」）；工具不在/解析不了 ⇒ 退 2（不是绿）；合成：2 压过 1 压过 0。
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import {
  combineVerdicts,
  probeCodegraph,
  probeZvec,
  renderProbe,
  runTool,
} from "../scripts/platform/agent-index.mjs";
import { isPlainRecord } from "../src/lib/is-record";

const SCRIPT = join(process.cwd(), "scripts", "platform", "agent-index.mjs");

/** execFileSync 抛出的错误对象：字段可选，按宽松对象声明后再逐字段读。 */
type ExecErrorFields = { status?: number; stderr?: string; stdout?: string };
function isExecErrorFields(v: unknown): v is ExecErrorFields {
  return isPlainRecord(v);
}

/** 一次命令的读数形状（与 `runTool` 的返回值同形）。 */
type RunResult = {
  code: number | null;
  missing: boolean;
  stderr: string;
  stdout: string;
};

function fakeRun(result: RunResult) {
  return () => result;
}

function run(args: Array<string> = []) {
  try {
    const output = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, output };
  } catch (error) {
    const e: ExecErrorFields = isExecErrorFields(error) ? error : {};
    return {
      code: typeof e.status === "number" ? e.status : 1,
      output: `${e.stdout ?? ""}${e.stderr ?? ""}`,
    };
  }
}

describe("agent:index —— codegraph 的就绪读哪里", () => {
  test("**未初始化也是退出码 0**：就绪只认 `initialized`，不认退出码", () => {
    /* 这条是整份用例里最要紧的一条：实测 `codegraph status -j` 在没建索引时
     * 照样退 0，只把 `initialized` 写成 false。拿退出码当结论 = 静默假绿。 */
    const probe = probeCodegraph(
      fakeRun({
        missing: false,
        code: 0,
        stdout: JSON.stringify({ initialized: false, version: "1.6.0", lastIndexed: null }),
        stderr: "",
      }),
    );
    expect(probe.verdict).toBe("not-ready");
  });

  test("已建索引：`initialized` + 文件数 / 上次建索引都从它自己的字段读", () => {
    const probe = probeCodegraph(
      fakeRun({
        missing: false,
        code: 0,
        stdout: JSON.stringify({
          initialized: true,
          version: "1.6.0",
          indexPath: "G:/x/.codegraph",
          lastIndexed: "2026-10-30T00:00:00.000Z",
          fileCount: 1234,
          nodeCount: 5678,
          edgeCount: 9012,
          index: { state: "complete" },
          pendingChanges: 0,
          reindexRecommended: false,
        }),
        stderr: "",
      }),
    );
    expect(probe.verdict).toBe("ready");
    const lines = renderProbe(probe).join("\n");
    expect(lines).toContain("1234");
    expect(lines).toContain("2026-10-30T00:00:00.000Z");
    expect(lines).toContain("complete");
  });

  test("输出不是 JSON ⇒ 没取到读数（退 2 那一档），不是「没就绪」", () => {
    const probe = probeCodegraph(
      fakeRun({ missing: false, code: 0, stdout: "Not initialized\n", stderr: "" }),
    );
    expect(probe.verdict).toBe("unknown");
    expect(probe.reason).toContain("可解析");
  });

  test("命令不在 PATH ⇒ 没取到读数，且给出装法", () => {
    const probe = probeCodegraph(fakeRun({ missing: true, code: null, stdout: "", stderr: "" }));
    expect(probe.verdict).toBe("unknown");
    expect(renderProbe(probe).join("\n")).toContain("pnpm add -g @colbymchenry/codegraph");
  });

  /* ISSUE #5446 A：**缺席的两种形状出口不同**，折成一句话就会把人送去跑一条走不到的路。
   * 「工具不在」的出口是装（`pnpm install` 修不好它，它不在依赖里）；「读数解析不了」的
   * 出口是读它自己那段原话。判据仍是三态不变（这一档仍是 `unknown` / 退 2）。 */
  test("缺席形状分开：工具不在 PATH 标 `missing-tool`，解析不了不标", () => {
    const missing = probeCodegraph(fakeRun({ missing: true, code: null, stdout: "", stderr: "" }));
    expect(missing.absence).toBe("missing-tool");
    const garbage = probeCodegraph(
      fakeRun({ missing: false, code: 0, stdout: "Not initialized\n", stderr: "" }),
    );
    expect(garbage.absence).toBeUndefined();
  });

  test("「工具不在」那一档的话术**不提 --init**（那条路在此刻根本走不到）", () => {
    const lines = renderProbe(
      probeCodegraph(fakeRun({ missing: true, code: null, stdout: "", stderr: "" })),
    ).join("\n");
    expect(lines).toContain("不在 PATH");
    expect(lines).not.toContain("--init");
  });

  test("「解析不了」那一档的话术**不指向装**（先读它自己的原话，别装第二遍）", () => {
    const lines = renderProbe(
      probeCodegraph(fakeRun({ missing: false, code: 0, stdout: "Not initialized\n", stderr: "" })),
    ).join("\n");
    expect(lines).toContain("读数取不到");
  });
});

describe("agent:index —— zvec-grep 的就绪读哪里", () => {
  test("`--check-ready` 退 0 ⇒ 就绪", () => {
    const probe = probeZvec(fakeRun({ missing: false, code: 0, stdout: "ready\n", stderr: "" }));
    expect(probe.verdict).toBe("ready");
  });

  test("退非零且说了 not ready ⇒ 没就绪，输出原样转发（不吞 stderr）", () => {
    const probe = probeZvec(
      fakeRun({
        missing: false,
        code: 1,
        stdout: "? Workspace index is not configured\n  Policy undecided\n",
        stderr: "Error: Workspace index is not ready (state: undecided)\n",
      }),
    );
    expect(probe.verdict).toBe("not-ready");
    const lines = renderProbe(probe).join("\n");
    /* 两段都要在：状态在 stdout、结论在 stderr —— 丢任何一段都读不出现场。 */
    expect(lines).toContain("Policy undecided");
    expect(lines).toContain("state: undecided");
  });

  test("退非零但**没有**它那句 not ready ⇒ 没结论（别的故障不许折成「没就绪」）", () => {
    const probe = probeZvec(
      fakeRun({ missing: false, code: 2, stdout: "", stderr: "Segmentation fault\n" }),
    );
    expect(probe.verdict).toBe("unknown");
    expect(renderProbe(probe).join("\n")).toContain("Segmentation fault");
  });

  test("命令不在 PATH ⇒ 没取到读数，且给出装法", () => {
    const probe = probeZvec(fakeRun({ missing: true, code: null, stdout: "", stderr: "" }));
    expect(probe.verdict).toBe("unknown");
    expect(probe.absence).toBe("missing-tool");
    expect(renderProbe(probe).join("\n")).toContain("pnpm add -g @zvec/zvec-grep");
  });
});

describe("agent:index —— 合成口径与缺席形状", () => {
  test("2 压过 1 压过 0（与仓库其余入口同一条）", () => {
    expect(combineVerdicts([])).toBe(0);
    expect(combineVerdicts([{ verdict: "ready" }, { verdict: "ready" }])).toBe(0);
    expect(combineVerdicts([{ verdict: "ready" }, { verdict: "not-ready" }])).toBe(1);
    expect(combineVerdicts([{ verdict: "not-ready" }, { verdict: "unknown" }])).toBe(2);
  });

  test("不存在的命令：`missing` 为真（两种平台的缺席形状都归这一格）", () => {
    /* POSIX 是 spawn ENOENT，Windows 走 cmd.exe 时是「is not recognized …」；
     * 两者都是「没取到读数」，不是「没就绪」。 */
    const res = runTool("comfyapp-definitely-not-a-command", ["status"]);
    expect(res.missing).toBe(true);
  });
});

describe("agent:index —— 入口本身", () => {
  test("不认识的旗标 ⇒ 退 2 并点名", () => {
    const { code, output } = run(["--fulll"]);
    expect(code).toBe(2);
    expect(output).toContain("--fulll");
    expect(output).toContain("不认识");
  });

  test("`--help` ⇒ 退 0，用法里有两个开关与三态退出码", () => {
    const { code, output } = run(["--help"]);
    expect(code).toBe(0);
    expect(output).toContain("--init");
    expect(output).toContain("0 = 两个工具都报就绪");
  });

  test("默认跑那一屏里，缺席话术与装法成对出现（不伪造「工具都在」的前提）", () => {
    /* 端到端只断言**这一屏自身的自洽**：说「工具不在」就必须同时给出装法，
     * 说「没就绪」就必须同时给出 `--init` —— 两句永远成对（ISSUE #5446 A 的分叉）。
     * 不断言跑在这台机器上时是哪一档：钉了就等于要求「本机必须没装工具」。 */
    const { code, output } = run([]);
    expect([0, 1, 2]).toContain(code);
    const missing = output.includes("工具不在场");
    const notReady = output.includes("报**没就绪**");
    /* 两种终止结论互斥（都不成立时是「解析不了」那第三档）。 */
    expect(Number(missing && notReady)).toBe(0);
    /* 成对性用「取反后不得单独出现」来表达：漏配的那一句会把它自己那一项变成 true。 */
    expect({ 缺席却说不出装法: missing && !output.includes("pnpm add -g") }).toEqual({
      缺席却说不出装法: false,
    });
    expect({ 缺席却不提判据不成立: missing && !output.includes("第一道判据不成立") }).toEqual({
      缺席却不提判据不成立: false,
    });
    expect({ 没就绪却不说下一步: notReady && !output.includes("--init") }).toEqual({
      没就绪却不说下一步: false,
    });
  });

  test("默认跑（只读诊断）：两个工具各出一组读数，退出码只在 0/1/2 里", () => {
    /* 不钉具体数字：这台机器建没建索引不该是端到端用例的前提。钉的是形状 ——
     * 两个工具都得被问到，而且读数必须是三态之一（崩了就没有输出可言）。 */
    const { code, output } = run([]);
    expect([0, 1, 2]).toContain(code);
    expect(output).toContain("codegraph：");
    expect(output).toContain("zg：");
    expect(output).toContain("查不到 ≠ 不存在");
  });
});
