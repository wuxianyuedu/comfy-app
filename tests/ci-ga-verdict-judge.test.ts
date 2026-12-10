/**
 * `api_trigger_ga_verdict` 判定格的**同源校验**（ISSUE #6369 / #6365 现场）。
 *
 * 这一格有两个执行者：`scripts/ci/ci-ga-verdict-judge.mjs`（Node 侧，可测）与
 * `.cnb.yml` 里内联的 sh（线上真正跑的那一份，`git.enable: false` 时没有仓库代码）。
 * 两份必须逐字同形 —— 所以本文件不只判 Node 侧的三态，还把 `.cnb.yml` 的 script
 * 抽出来喂同一批输入，比日志与退码。改一边不改另一边，当场红。
 *
 * 钉住的事：
 *   ① 同源（sha 与 pr 都对得上）才折结论：绿词 ⇒ 0、红词/缺席 ⇒ 1；
 *   ② **不同源 ⇒ 2，不是 1**：别人的 failure 不许拦本 PR 的合，别人的 success 更不许放行；
 *   ③ 比不了（平台没注入 `CNB_PULL_REQUEST_*`）⇒ 照旧折结论，不把「没有」判成「不同源」；
 *   ④ 六态 `target_check` 与 `sha_check` / `pr_check` 两份日志读数都还在（#6218 / #6240 的读数不许丢）；
 *   ⑤ `.cnb.yml` 内联那份与 Node 那份**同输入同输出**（逐行 + 退码）。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { judgeVerdict, JUDGE_CODE, targetCheck } from "../scripts/ci/ci-ga-verdict-judge.mjs";
import { identityFromStage } from "../scripts/ci/ci-ga-verdict-owner.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/**
 * 是能按键取值的普通对象吗（不做类型断言 —— `catch` 的 `error` 是 `unknown`）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} true ⇒ 可按键取值
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 从 `.cnb.yml` 里抽出 `GA 结论判定` 那段 stage script（与 no-platform-ci-config 同一份解析口径）。 */
function inlineScript(): string {
  const text = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8");
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => /^\s*- name: GA 结论判定\s*$/.test(line));
  expect(at, "`.cnb.yml` 里找不到 `GA 结论判定` 这段 stage").toBeGreaterThan(-1);
  const scriptAt = lines.findIndex((line, i) => i > at && /^\s*script:\s*\|\s*$/.test(line));
  expect(scriptAt, "`GA 结论判定` 里找不到 `script: |`").toBeGreaterThan(at);
  const indent = (lines[scriptAt] ?? "").search(/\S/);
  const body: string[] = [];
  for (const line of lines.slice(scriptAt + 1)) {
    if (line.trim() !== "" && (line.search(/\S/) ?? 0) <= indent) {
      break;
    }
    body.push(line);
  }
  return body.join("\n");
}

const SCRIPT = inlineScript();
/** 内联那份要落成临时文件才能交给 `sh` 跑：`git.enable: false` 时工作区没有代码，
 * 但这里只验判定语义，不验「工作区有没有仓库」这件事。 */
const workdir = mkdtempSync(path.join(tmpdir(), "ga-verdict-judge-"));
const scriptPath = path.join(workdir, "stage.sh");
writeFileSync(scriptPath, `#!/bin/sh\n${SCRIPT}\n`, "utf8");
afterAll(() => {
  rmSync(workdir, { force: true, recursive: true });
});

/** 拿一份 env 跑 `.cnb.yml` 那段内联脚本，回退码与输出行。 */
function runInline(env: Record<string, string>): { code: number; lines: string[] } {
  /* 只给这条 stage 真正要读的那几枚（`sh` 自己也要 PATH）；`NODE_ENV` 一类的宿主
   * 变量刻意不透传 —— 判定读数不该随执行者的进程环境漂。 */
  const clean: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH ?? "/usr/bin:/bin",
  };
  try {
    const out = execFileSync("sh", [scriptPath], {
      encoding: "utf8",
      env: { ...clean, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, lines: out.trim().split("\n").filter(Boolean) };
  } catch (error) {
    const failed: unknown = error;
    const status = isRecord(failed) && typeof failed.status === "number" ? failed.status : -1;
    const stdout = isRecord(failed) && typeof failed.stdout === "string" ? failed.stdout : "";
    const lines = stdout.trim().split("\n").filter(Boolean);
    return { code: status, lines };
  }
}

/** 本跑的预合并 sha（40 位，前 8 位 `765a0613` = #6365 那条 build 的读数）。 */
const SHA_MINE = `765a0613${"a".repeat(32)}`;
/** 别人那笔的 sha（#6365 现场：`029f716a` 属于 #6367）。 */
const SHA_OTHER = `029f716a${"b".repeat(32)}`;

/** 一条「本跑的、回调形态」基线 env：#6365 现场之前逐字同形的正常形态。 */
const BASE = {
  CNB_COMMIT: SHA_MINE,
  CNB_PULL_REQUEST_IID: "6365",
  CNB_PULL_REQUEST_MERGE_SHA: SHA_MINE,
  GA_CALLBACK_SHA: SHA_MINE,
  GA_PR_NUMBER: "6365",
  GA_ROLE: "callback",
  GA_VERDICT: "success",
};

describe("同源校验：别人的 failure 不再把本跑判红（ISSUE #6369）", () => {
  it("同源 + 绿词 ⇒ 0；同源 + 红词 ⇒ 1（fail-closed 一个字没松）", () => {
    expect(judgeVerdict(BASE).code).toBe(JUDGE_CODE.OK);
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "neutral" }).code).toBe(JUDGE_CODE.OK);
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "skipped" }).code).toBe(JUDGE_CODE.OK);
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "failure" }).code).toBe(JUDGE_CODE.FAIL);
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "" }).code).toBe(JUDGE_CODE.FAIL);
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "cancelled" }).code).toBe(JUDGE_CODE.FAIL);
  });

  it("PR 号不同源 ⇒ 2（#6365 现场：pr=6367 的 failure 被送进 #6365 的结论回读格）", () => {
    const judged = judgeVerdict({ ...BASE, GA_PR_NUMBER: "6367", GA_VERDICT: "failure" });
    expect(judged.code).toBe(JUDGE_CODE.NO_FACT);
    expect(judged.lines.join("\n")).toContain("pr(6367 != 6365)");
    /* 别人的绿同样不许放行本跑：这一格不是「别人的红才危险」。 */
    expect(judgeVerdict({ ...BASE, GA_PR_NUMBER: "6367", GA_VERDICT: "success" }).code).toBe(
      JUDGE_CODE.NO_FACT,
    );
  });

  it("sha 不同源 ⇒ 2，并把两个 sha 都念出来", () => {
    const judged = judgeVerdict({ ...BASE, GA_CALLBACK_SHA: SHA_OTHER });
    expect(judged.code).toBe(JUDGE_CODE.NO_FACT);
    expect(judged.lines.join("\n")).toContain("sha(029f716a != 765a0613)");
  });

  it("两条都不同源时两个原因都点名，不是只报第一条", () => {
    const judged = judgeVerdict({
      ...BASE,
      GA_CALLBACK_SHA: SHA_OTHER,
      GA_PR_NUMBER: "6367",
    });
    const text = judged.lines.join("\n");
    expect(text).toContain("sha(029f716a != 765a0613)");
    expect(text).toContain("pr(6367 != 6365)");
  });

  it("结论落 2 而不是 1，且明说「等本跑自己的回调」", () => {
    const judged = judgeVerdict({ ...BASE, GA_PR_NUMBER: "6367" });
    expect(judged.code).toBe(JUDGE_CODE.NO_FACT);
    expect(judged.code).not.toBe(JUDGE_CODE.FAIL);
    expect(judged.lines.at(-1)).toContain("wait for this run's callback");
  });

  it("比不了就不作恶：平台那一侧缺席时照旧折结论（#6218 的平台形态）", () => {
    /* 这一档跑在 `api_trigger*` 上，平台不注入 `CNB_PULL_REQUEST_*` — 拿「环境里
     * 没有」去判「不同源」会把每一跑都判成 2，判决链整条断掉。 */
    const noPrEnv = { ...BASE, GA_VERDICT: "failure" };
    delete (noPrEnv as Record<string, string>).CNB_PULL_REQUEST_IID;
    expect(judgeVerdict(noPrEnv).code).toBe(JUDGE_CODE.FAIL);
    const noBoth = { ...BASE, GA_VERDICT: "success" };
    delete (noBoth as Record<string, string>).CNB_PULL_REQUEST_IID;
    delete (noBoth as Record<string, string>).CNB_PULL_REQUEST_MERGE_SHA;
    expect(judgeVerdict(noBoth).code).toBe(JUDGE_CODE.OK);
  });

  it("角色不是 callback ⇒ 2（没判过 ≠ 判过，这一条没动）", () => {
    expect(judgeVerdict({ ...BASE, GA_ROLE: "" }).code).toBe(JUDGE_CODE.NO_FACT);
    expect(judgeVerdict({ ...BASE, GA_ROLE: "placeholder" }).code).toBe(JUDGE_CODE.NO_FACT);
  });
});

describe("日志身份读数一个字都不许丢（#6218 / #6240）", () => {
  it("sha_check / target_check / pr_check 三份读数都在，且六态齐全", () => {
    const text = judgeVerdict({ ...BASE, GA_VERDICT: "failure" }).lines.join("\n");
    expect(text).toContain("[ga-verdict] callback sha=");
    expect(text).toContain("sha_check=match");
    expect(text).toContain("target_check=bound");
    expect(text).toContain("pr_check=match");
    const seen = new Set(
      [
        { mergeSha: "", sha: "" },
        { mergeSha: "", sha: "a".repeat(40) },
        { mergeSha: "a".repeat(40), sha: "" },
        { mergeSha: "a".repeat(40), sha: "a".repeat(40) },
        { mergeSha: "a".repeat(40), sha: "b".repeat(40) },
      ].map(targetCheck),
    );
    expect(seen).toEqual(new Set(["no-sha", "unbound", "merge-env-absent", "bound", "other-sha"]));
  });
});

describe("`.cnb.yml` 内联那份与 Node 那份同输入同输出（两份执行者逐字同形）", () => {
  const CASES: Array<[string, Record<string, string>]> = [
    ["同源绿", BASE],
    ["同源红", { ...BASE, GA_VERDICT: "failure" }],
    ["同源但结论缺席", { ...BASE, GA_VERDICT: "" }],
    ["结论是大写绿词", { ...BASE, GA_VERDICT: "SUCCESS" }],
    ["PR 不同源 + failure（#6365 现场）", { ...BASE, GA_PR_NUMBER: "6367", GA_VERDICT: "failure" }],
    ["PR 不同源 + success", { ...BASE, GA_PR_NUMBER: "6367", GA_VERDICT: "success" }],
    ["sha 不同源", { ...BASE, GA_CALLBACK_SHA: SHA_OTHER }],
    ["两条都不同源", { ...BASE, GA_CALLBACK_SHA: SHA_OTHER, GA_PR_NUMBER: "6367" }],
    ["角色不对", { ...BASE, GA_ROLE: "" }],
    [
      "平台两枚都缺席（比不了）",
      { ...BASE, GA_VERDICT: "failure", CNB_PULL_REQUEST_IID: "", CNB_PULL_REQUEST_MERGE_SHA: "" },
    ],
    ["两枚 sha 都缺席", { ...BASE, GA_CALLBACK_SHA: "", CNB_COMMIT: "" }],
    ["本 build 没带 sha", { ...BASE, GA_CALLBACK_SHA: "" }],
    ["预合并 sha 缺席（#6218 的平台形态）", { ...BASE, CNB_PULL_REQUEST_MERGE_SHA: "" }],
  ];

  for (const [name, env] of CASES) {
    it(`${name}：退码与逐行日志都与 Node 侧一致`, () => {
      const node = judgeVerdict(env);
      const inline = runInline(env);
      expect(inline.lines).toEqual(node.lines);
      expect(inline.code).toBe(node.code);
    });
  }

  /* ISSUE #6480：自报身份那一行**必须是一行**，而且与回读格的正则同形。
   *
   * 上面那一批对拍逐行比得到 —— 但它们比的是「两份执行者彼此像不像」，而这两份
   * **一起**错在同一个形状上时照样全绿。现场错法：`echo "[ga-verdict] $short\npr=… sha=…"`
   * 在 `sh` 内建 `echo` 里不解释 `\n`，线上真正落地的是**一行字面量**
   * （`[ga-verdict] <short>\npr=<号> sha=<sha>`），而 Node 那份抛两行 —— 两边都不满足
   * 「`sha=<40位>` 与 `pr=` 同一行」，回读格于是永远认不出本跑自报的身份，
   * PR 档（三环归属 403）下这一格恒退 2。
   *
   * 所以这里不比对，直接判「线上那一份能被认出来」：读内联 sh 的真实输出，喂给回读格
   * 那一条正则的同一份认法（`identityFromStage`）。 */
  it("线上那份自报行认得出身份（一行、sha 与 pr 同行）", () => {
    for (const [name, env] of CASES) {
      const inline = runInline(env);
      const content = inline.lines;
      const self = content.filter((line) => line.startsWith("[ga-verdict] callback self "));
      expect(self.length, `${name}：自报行应当恰好一条`).toBe(1);
      expect(self[0]).not.toContain(String.raw`\n`);
      /* 入参是 `cnbJson` 的解析结果（`{ json }`），不是原始 exec 结果 —— 给错了形状
       * 这一格会**静默**认不出（`field(res.json, …)` 取不到 content），断言就变成
       * 「在验一个自己没有输入的空转函数」。 */
      const read = identityFromStage({ json: { data: { content } } });
      /* 值本身也必须是「和 env 对得上」的那一份：只判「认得出」会漏掉「认得是别人」。
       * 判**空串**的用例（`GA_CALLBACK_SHA` / `GA_PR_NUMBER` 缺席）在这一格认不出是
       * 对的 —— 身份缺席时什么都不自报比自报一个空值更好（`sha=` 撞不上 40 位）。 */
      const wantSha = (env.GA_CALLBACK_SHA ?? "").toLowerCase();
      const wantPr = env.GA_PR_NUMBER ?? "";
      const both = wantSha !== "" && wantPr !== "";
      /* `text` 一并带上（ISSUE #6487）：它是那一格**读到的正文**，只供话术分开
       * 「真没有那一行」与「有、只是判据没认下」—— 这里只判「这一格确实读到了正文」。 */
      expect(read.text).toContain("[ga-verdict] callback self ");
      expect(read).toEqual(
        both ? { pr: wantPr, sha: wantSha, text: read.text } : { pr: "", sha: "", text: read.text },
      );
    }
  });
});

describe("自报身份那一行：线上落地的那一行必须被回读格认得出（ISSUE #6480）", () => {
  /* 现场：`.cnb.yml` 旧写法是 `echo "[ga-verdict] $short\npr=$pr sha=$sha"`，而 `sh`
   * 的 `echo` **内建不解释 `\n`** —— 线上真正落地的是**一行字面量**
   * （`[ga-verdict] <short>\npr=<号> sha=<sha>`，`\n` 原样、`sha=` 还排在 `pr=` 后面），
   * 而回读格的正则要「`sha=<40位>` 与 `pr=` 在同一行、`sha=` 在前」。
   *
   * 这一档以前判不出来，因为对拍只比「Node 那份的行 === 内联那份的行」，而两份在那个
   * 形状上**一起错**：Node 抛两行、内联落一行字面量，谁也没撞见回读格。所以这里的
   * 判据是**跨模块**的：把内联那份的真实输出喂给回读格的同一份认法。 */
  it("内联那份打出来的自报行，回读格认得出 pr 与 sha", () => {
    const inline = runInline(BASE);
    const read = identityFromStage({ json: { data: { content: inline.lines } } });
    expect(read).toEqual({ pr: "6365", sha: SHA_MINE, text: read.text });
  });

  it("旧形状（字面量 `\\n` 一行）仍认不出 —— 认不出才是那一跑的事实", () => {
    /* 这一条钉住「改形状」不是可选项：旧形状下自报身份**恒认不出**，PR 档三环 403
     * （#3491）时这一格恒退 2、PR 永远绿不了。放宽正则去认它反而是错的 ——
     * 那一行里 `\n` 与 `sha=` 的位置都不是回读格要的形状。 */
    const old = `[ga-verdict] ${SHA_MINE.slice(0, 31)}\\npr=6365 sha=${SHA_MINE}`;
    const read = identityFromStage({ json: { data: { content: [old] } } });
    /* 认不出，但**正文照旧交出去**（ISSUE #6487）：话术靠它说「这一格读到了什么」，
     * 而不是一律念「里面没有那一行」。 */
    expect(read).toEqual({ pr: "", sha: "", text: old });
  });
});
