/**
 * AI 开发过程日志（`scripts/agent-runs/**` + `scripts/agent-hooks/run-log.mjs`）的契约。
 *
 * 钉四件：① 脱敏/截断/剔除敏感路径都落在 `agent-run-core.mjs` 一处，日志里看不到明文凭据；
 * ② 大输出只留截断预览 + sha256 引用；③ 聚合的四态纪律——「没跑到」不折成「绿」——
 * 以及 Top 摩擦点指回原始 run；④ 保留期清理可验证、且日志目录不进 Git（落 `.tmp/`）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  OUTPUT_PREVIEW_LIMIT,
  appendEvent,
  isSensitivePath,
  listRunFiles,
  pruneAgentRuns,
  readRunFile,
  redactText,
  runPaths,
  RUN_ROOT_REL,
  sanitizeEvent,
  truncateOutput,
} from "../scripts/agent-runs/agent-run-core.mjs";
import {
  aggregateRuns,
  parseWindow,
  renderReport,
  summarizeRun,
} from "../scripts/agent-runs/agent-run-report.mjs";
import { finishRun, recordEvent, startRun } from "../scripts/agent-runs/agent-run-store.mjs";
import { commitEvents, parseStepLines } from "../scripts/agent-runs/record-commit.mjs";
import { eventOf, phaseOf, phaseOfCommand } from "../scripts/agent-hooks/run-log.mjs";
import { main } from "../scripts/agent-runs/dev-report.mjs";

const tmpRoots: Array<string> = [];

/** 沙盒仓库根（`scripts/` 之外的任何目录都行：日志只按 `.tmp/agent-runs` 找）。 */
function makeRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runs-"));
  tmpRoots.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpRoots.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("脱敏与截断（agent-run-core）", () => {
  it("敏感键的值、凭据形状、URL 内嵌口令一律替换成 ***（不回显原值）", () => {
    expect(redactText("token=abc123secretvalue").text).not.toContain("abc123secretvalue");
    expect(redactText("Authorization: Bearer abcdefghijklmnop").text).toContain("***");
    /* 夹具里的口令一律写成占位形状（判据 check-tracked-secrets 拦「明文凭据进球库文字」）；
     * 这里要测的是「URL 里内嵌的那一段被整段替换」，与那一段具体写了什么无关。 */
    const urlWithSecret = ["https://user:", "placeholder-secret", "@example.com/x"].join("");
    expect(redactText(urlWithSecret).text).not.toContain("placeholder-secret");
    expect(redactText(urlWithSecret).text).toContain("***");
    const pgUrl = ["postgres://u:", "placeholder-pw", "@127.0.0.1:5432/db"].join("");
    expect(redactText(pgUrl).text).not.toContain("placeholder-pw");
  });

  it("不敏感键的普通文本原样保留（不误脱敏）", () => {
    const r = redactText("phase=gate name=函数长度 result=red");
    expect(r.text).toBe("phase=gate name=函数长度 result=red");
    expect(r.redactions).toBe(0);
  });

  it("sanitizeEvent 丢掉敏感键、剔除 .env 类路径，并统计命中数", () => {
    const { event, redactions } = sanitizeEvent({
      phase: "edit",
      token: "should-not-appear",
      files: ["src/a.ts", ".env.local", "src/.env"],
    });
    expect(JSON.stringify(event)).not.toContain("should-not-appear");
    expect(event["files"]).toEqual(["src/a.ts"]);
    expect(redactions).toBe(3);
    expect(isSensitivePath(".env") && isSensitivePath("x/.env.production")).toBe(true);
    expect(isSensitivePath("src/lib/envfile.ts")).toBe(false);
  });

  it("大输出只留截断预览 + sha256 + 字节数（整段不复制）", () => {
    const big = "x".repeat(OUTPUT_PREVIEW_LIMIT + 500);
    const cut = truncateOutput(big);
    expect(cut.truncated).toBe(true);
    expect(cut.preview.length).toBeLessThan(big.length);
    expect(cut.preview).toContain("已截断");
    expect(cut.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(cut.bytes).toBe(Buffer.byteLength(big, "utf8"));
  });

  it("小输出不截断、原样保留（truncated=false 与 true 分得开）", () => {
    const cut = truncateOutput("一行输出");
    expect(cut.truncated).toBe(false);
    expect(cut.preview).toBe("一行输出");
  });
});

describe("落盘与保留期（agent-run-core / store）", () => {
  it("事件落在 .tmp/agent-runs/<日期>/<run-id>.jsonl（不是仓内受管目录）", () => {
    const root = makeRoot();
    const { ok, runId } = startRun(root, { now: new Date("2027-01-01T05:00:00Z") });
    expect(ok).toBe(true);
    const res = recordEvent(
      root,
      { phase: "gate", name: "函数长度", result: "red", durationMs: 12 },
      { runId },
    );
    expect(res.ok).toBe(true);
    const { jsonl } = runPaths(root, runId);
    expect(fs.existsSync(jsonl)).toBe(true);
    expect(jsonl.startsWith(path.join(root, RUN_ROOT_REL))).toBe(true);
    expect(jsonl.replaceAll("\\", "/")).toContain(".tmp/agent-runs/");
  });

  it("半截行跳过并计数（不把坏行读成一条事件）", () => {
    const root = makeRoot();
    const { runId } = startRun(root, { now: new Date("2027-01-01T05:00:00Z") });
    const { jsonl } = runPaths(root, runId);
    fs.appendFileSync(jsonl, "{not json}\n", "utf8");
    const { events, broken } = readRunFile(jsonl);
    expect(events.length).toBe(1);
    expect(broken).toBe(1);
  });

  it("保留期清理：过期日期目录整删、期内保留", () => {
    const root = makeRoot();
    startRun(root, { runId: "2026-12-01-050000-aaaa", now: new Date("2026-12-01T05:00:00Z") });
    startRun(root, { runId: "2027-01-01-050000-bbbb", now: new Date("2027-01-01T05:00:00Z") });
    const res = pruneAgentRuns(root, { keepDays: 30, now: new Date("2027-01-01T06:00:00Z") });
    expect(res.removed).toEqual(["2026-12-01"]);
    expect(res.kept).toBe(1);
    expect(listRunFiles(root, { sinceDay: "2026-01-01" }).length).toBe(1);
  });

  it("窗口外的 run 不出现在列表里（listRunFiles 按日期目录过滤）", () => {
    const root = makeRoot();
    startRun(root, { runId: "2026-12-01-050000-aaaa", now: new Date("2026-12-01T05:00:00Z") });
    startRun(root, { runId: "2027-01-01-050000-bbbb", now: new Date("2027-01-01T05:00:00Z") });
    expect(listRunFiles(root, { sinceDay: "2026-12-31" }).length).toBe(1);
  });

  it("收尾落 summary.md，且记账失败不影响调用方（best-effort）", () => {
    const root = makeRoot();
    const begun = startRun(root, { now: new Date("2027-01-01T05:00:00Z") });
    const done = finishRun(root, {
      runId: begun.runId,
      status: "success",
      renderSummary: () => "# ok\n",
    });
    expect(done.ok).toBe(true);
    expect(fs.readFileSync(runPaths(root, begun.runId).summary, "utf8")).toBe("# ok\n");
  });

  it("落盘失败只回 ok:false（不抛）——记账线路的失败不升级成调用方故障", () => {
    const root = makeRoot();
    /* `.tmp` 被一个**文件**占住 ⇒ mkdir / append 必然失败：把「失败路径」做成真失败。 */
    fs.writeFileSync(path.join(root, ".tmp"), "占位", "utf8");
    const res = appendEvent(root, "2027-01-01-050000-cccc", { phase: "gate" });
    expect(res.ok).toBe(false);
    expect(typeof res.reason).toBe("string");
  });
});

describe("聚合：四态纪律与 Top 摩擦点", () => {
  const ev = (o: Record<string, unknown>) => ({ ts: "2027-01-01T05:00:00.000Z", ...o });

  it("「没跑到」不折成「绿」：没有门禁事件的 run 进 noGateRuns、首次通过率是 null", () => {
    const run = summarizeRun({
      runId: "r1",
      file: "/x/r1.jsonl",
      events: [ev({ phase: "edit", name: "Edit" }), ev({ phase: "wrapup", status: "success" })],
    });
    expect(run.gateSeen).toBe(false);
    const agg = aggregateRuns([run]);
    expect(agg.noGateRuns).toEqual(["r1"]);
    expect(agg.firstPassRate).toBeNull();
    expect(renderReport(agg, { sinceDay: "2026-12-25" }).join("\n")).toContain("未测到");
  });

  it("首次通过率只算「第一条门禁就是绿」的 run；红过一次不算", () => {
    const good = summarizeRun({
      runId: "r1",
      file: "/x/r1.jsonl",
      events: [
        ev({ phase: "gate", name: "a", result: "green" }),
        ev({ phase: "wrapup", status: "success" }),
      ],
    });
    const bad = summarizeRun({
      runId: "r2",
      file: "/x/r2.jsonl",
      events: [
        ev({ phase: "gate", name: "a", result: "red", attempt: 1 }),
        ev({ phase: "edit", name: "Edit" }),
        ev({ phase: "gate", name: "a", result: "green", attempt: 2 }),
        ev({ phase: "wrapup", status: "success" }),
      ],
    });
    const agg = aggregateRuns([good, bad]);
    expect(agg.firstPassRate).toBe(0.5);
    expect(agg.retries).toBe(1);
    expect(agg.rework).toBe(1);
    expect(agg.friction[0]?.label).toContain("a");
    expect(agg.friction[0]?.logs[0]).toContain("r2.jsonl");
  });

  it("skip / unrun 与 green 分开计数（不把跳过算绿）", () => {
    const run = summarizeRun({
      runId: "r3",
      file: "/x/r3.jsonl",
      events: [
        ev({ phase: "gate", name: "a", result: "skip" }),
        ev({ phase: "test", name: "b" }),
        ev({ phase: "wrapup", status: "success" }),
      ],
    });
    expect(run.results).toMatchObject({ green: 0, red: 0, skip: 1, unrun: 1 });
    expect(run.firstGateResult).toBe("skip");
    expect(aggregateRuns([run]).firstPassRate).toBe(0);
  });

  it("慢步与用户介入进摩擦计数与读数", () => {
    const run = summarizeRun({
      runId: "r4",
      file: "/x/r4.jsonl",
      events: [
        ev({ phase: "gate", name: "慢判据", result: "green", durationMs: 120_000 + 80_000 }),
        ev({ phase: "understand", name: "ask", userIntervention: true }),
        ev({ phase: "wait", name: "ship:wait", durationMs: 5000 }),
        ev({ phase: "wrapup", status: "success" }),
      ],
    });
    const agg = aggregateRuns([run]);
    expect(agg.interventions).toBe(1);
    expect(agg.waitsMs).toBe(5000);
    expect(agg.friction.some((f) => f.kind === "slow-step")).toBe(true);
  });

  it("parseWindow 认 7d / 24h / 2w / yyyy-mm-dd，认不出就当用法错", () => {
    const now = new Date("2027-01-08T00:00:00Z");
    expect(parseWindow("7d", now)).toEqual({ ok: true, sinceDay: "2027-01-01" });
    expect(parseWindow("24h", now)).toEqual({ ok: true, sinceDay: "2027-01-07" });
    expect(parseWindow("2w", now)).toEqual({ ok: true, sinceDay: "2026-12-25" });
    expect(parseWindow("2026-12-30", now)).toEqual({ ok: true, sinceDay: "2026-12-30" });
    expect(parseWindow("一周", now).ok).toBe(false);
  });
});

describe("采集两侧：提交钩子与代理 PostToolUse（不拦、不猜）", () => {
  it("commitEvents：退出码非零时最后一条步骤记 red、其余 green，并带 commit 事件", () => {
    const { steps } = parseStepLines("函数长度=1200\n类型检查=3000\n");
    const events = commitEvents({ totalMs: 9000, exitCode: 1, stagedFiles: 3, steps });
    expect(events.map((e) => e["name"])).toEqual(["函数长度", "类型检查", "pre-commit"]);
    expect(events[0]?.["result"]).toBe("green");
    expect(events[1]?.["result"]).toBe("red");
    expect(events[2]?.["phase"]).toBe("commit");
    expect(events[2]?.["exitCode"]).toBe(1);
  });

  it("commitEvents：一条步骤都没有时如实标 gateUnrun（不冒充跑过门禁）", () => {
    const events = commitEvents({ totalMs: 100, exitCode: 0, stagedFiles: 0, steps: [] });
    expect(events.at(-1)?.["gateUnrun"]).toBe(true);
  });

  it("parseStepLines 丢掉解析不出的行并计数", () => {
    const r = parseStepLines("坏行\n好步=42\n");
    expect(r.steps).toEqual([{ name: "好步", ms: 42 }]);
    expect(r.dropped).toBe(1);
  });

  it("run-log：编辑工具 → edit，命令按真实动作归 gate/test/commit/pr", () => {
    expect(phaseOf("Edit", "")).toBe("edit");
    expect(phaseOf("Bash", "pnpm exec vitest run x.test.ts")).toBe("test");
    expect(phaseOf("Bash", "pnpm exec tsc --noEmit")).toBe("gate");
    expect(phaseOf("Bash", "git commit -m x")).toBe("commit");
    expect(phaseOf("Bash", "git push origin HEAD")).toBe("pr");
    expect(phaseOfCommand("pnpm dev:next")).toBe("understand");
  });

  it("run-log：eventOf 取退出码与耗时，没给退出码就不写结果（「没给」≠ 0）", () => {
    const withExit = eventOf({
      tool_name: "Bash",
      tool_input: { command: "pnpm lint", cwd: "/repo" },
      tool_response: { exit_code: 1 },
      duration_ms: 1500,
    });
    expect(withExit?.event["exitCode"]).toBe(1);
    expect(withExit?.event["result"]).toBe("red");
    expect(withExit?.event["durationMs"]).toBe(1500);
    const noExit = eventOf({ tool_name: "Read", tool_input: {} });
    expect(noExit?.event["exitCode"]).toBeUndefined();
    expect(noExit?.event["result"]).toBeUndefined();
  });

  it("run-log：入参认不出时回 null（钩子随后 fail-open 退 0）", () => {
    expect(eventOf(null)).toBeNull();
  });
});

describe("dev-report 入口（record / --json / --run / --prune）", () => {
  it("record 补录一条事件并落到当前 run；--json 读出聚合", () => {
    const root = makeRoot();
    const now = new Date("2027-01-01T05:00:00Z");
    const lines: Array<string> = [];
    const io = {
      root,
      now,
      stdout: (l: string) => lines.push(l),
      stderr: (l: string) => lines.push(l),
    };
    expect(main(["--start", "--goal", "试验"], io)).toBe(0);
    expect(
      main(
        ["record", "--phase", "gate", "--name", "函数长度", "--result", "red", "--ms", "1200"],
        io,
      ),
    ).toBe(0);
    const out: Array<string> = [];
    expect(
      main(["--json", "--last", "7d"], { root, now, stdout: (l: string) => out.push(l) }),
    ).toBe(0);
    const parsed: unknown = JSON.parse(out.join("\n"));
    expect(parsed && typeof parsed === "object" && "runs" in parsed ? parsed.runs : 0).toBe(1);
    const text: Array<string> = [];
    expect(main(["--last", "7d"], { root, now, stdout: (l: string) => text.push(l) })).toBe(0);
    expect(text.join("\n")).toContain("Top 摩擦点");
    expect(text.join("\n")).toContain("函数长度");
  });

  it("unknown flag / 窗口认不出 / --result 不在四态 → 退 2（不是「没有 run」）", () => {
    const root = makeRoot();
    const errs: Array<string> = [];
    const io = { root, stdout: () => undefined, stderr: (l: string) => errs.push(l) };
    expect(main(["--nope"], io)).toBe(2);
    expect(main(["--last", "一周"], io)).toBe(2);
    expect(main(["record", "--result", "maybe"], io)).toBe(2);
    expect(errs.length).toBeGreaterThan(0);
  });

  it("--prune 按保留期清理；--run 读某一份 run 的摘要", () => {
    const root = makeRoot();
    const now = new Date("2027-01-01T05:00:00Z");
    const begun = startRun(root, { now });
    finishRun(root, { runId: begun.runId, status: "success", renderSummary: () => "# run\n" });
    const out: Array<string> = [];
    const io = {
      root,
      now,
      stdout: (l: string) => out.push(l),
      stderr: (l: string) => out.push(l),
    };
    expect(main(["--run", begun.runId], io)).toBe(0);
    expect(out.join("\n")).toContain("# run");
    expect(main(["--prune", "--keep-days", "1"], io)).toBe(0);
    expect(main(["--run", begun.runId], io)).toBe(0);
  });
});
