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
import {
  identityFromStage,
  identityReadingOfCallbackLog,
} from "../scripts/ci/ci-ga-verdict-owner.mjs";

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
  const body: Array<string> = [];
  for (const line of lines.slice(scriptAt + 1)) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    if (line.trim() !== "" && (line.search(/\S/) ?? 0) <= indent) {
      break;
    }
    body.push(line);
  }
  return body.join("\n");
}

/**
 * 一格假日志的形状：`.cnb.yml` 的整段 sh 被**回显**时只有源码行，真正跑出来的自报行是另一份。
 */
type ContentOf = (stageId: string) => Array<string>;
/** 假执行者的调用记录（`calls` 是逐条命令串，供断言「问了哪几格」）。 */
type StageBox = { calls: Array<string>; content: ContentOf };

const SCRIPT = inlineScript();
/** 内联那份要落成临时文件才能交给 `sh` 跑：`git.enable: false` 时工作区没有代码，
 * 但这里只验判定语义，不验「工作区有没有仓库」这件事。 */
const workdir = mkdtempSync(path.join(tmpdir(), "ga-verdict-judge-"));
const scriptPath = path.join(workdir, "stage.sh");
writeFileSync(scriptPath, `#!/bin/sh\n${SCRIPT}\n`, "utf8");
afterAll(() => {
  rmSync(workdir, { force: true, recursive: true });
});

/**
 * 内联 sh 对拍的跳过开关（ISSUE #6653）。
 *
 * 下面这两组比的是「`.cnb.yml` 里那段内联 sh」与 Node 那份**同输入同输出**。本机是 win32 时
 * PATH 上没有 `sh` ⇒ `runInline()` 一个字节都收不到，15 条全报
 * `expected [] to deeply equal [...(6)]` —— **红的形状与「判据写错」逐字同形**，而真相是这条
 * 判据在这里根本跑不起来（判据没错，是它没法在 Windows 上判）。同族先例见
 * `tests/app-port-vectors-timeout-classification.test.ts` 的 `needsPosixExec`（ISSUE #1959）。
 *
 * **刻意按平台判、不按「本机有没有 `sh`」探测**：装了 Git Bash 的 Windows 上 `sh` 可能存在，
 * 一探就静默把对拍对象换成 Git Bash 的 `sh` —— 那不再是平台 runner 上真正在跑的那一份，
 * 等于把判据换弱（#6653 的「换执行者」那条路要求先在同一台机器上证明两份逐字相同，我们没有那个证据）。
 *
 * 跳过面恰好等于 win32 由「跳过面本身」那一档钉住 —— 谁把它写宽（探测、或干脆全平台跳），Linux 就红。
 */
const NO_LOCAL_SH = process.platform === "win32";

/** 需要真 `sh` 的那一条用例（与 `app-port-vectors-timeout-classification.test.ts` 的
 *  `needsPosixExec` 同一别名约定）。**逐条挂、不整组挂**：同组里不启进程的判据（如 #6480
 *  那条「旧形状仍认不出」）在本机照旧判得了，整组跳会把它们一起弄丢。 */
const needsSh = it.skipIf(NO_LOCAL_SH);

/** 拿一份 env 跑 `.cnb.yml` 那段内联脚本，回退码与输出行。 */
function runInline(env: Record<string, string>): { code: number; lines: Array<string> } {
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
    /* #6546：被取代 / 取消 ⇒ 2（没判过），话术点名「不是判据红」。 */
    const cancelled = judgeVerdict({ ...BASE, GA_VERDICT: "cancelled" });
    expect(cancelled.code).toBe(JUDGE_CODE.NO_FACT);
    expect(cancelled.lines.join("\n")).toContain("superseded/cancelled, not a red assertion");
    expect(judgeVerdict({ ...BASE, GA_VERDICT: "unknown" }).code).toBe(JUDGE_CODE.NO_FACT);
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

  /* #6548：`merge-env-absent` 不能停在「比不了」—— 读数要给出**处置**（绑定 sha 即权威、
   * 回读按 GA_CALLBACK_SHA 定向枚举），且只在真的这一档时出现。 */
  it("merge-env-absent 给出可执行的处置行，其它态不念（ISSUE #6548）", () => {
    const absent = judgeVerdict({
      GA_ROLE: "callback",
      GA_CALLBACK_SHA: SHA_MINE,
      GA_PR_NUMBER: "6548",
      GA_VERDICT: "success",
      CNB_COMMIT: SHA_MINE,
      CNB_PULL_REQUEST_IID: "6548",
      CNB_PULL_REQUEST_MERGE_SHA: "",
    });
    const text = absent.lines.join("\n");
    expect(text).toContain("target_check=merge-env-absent");
    expect(text).toContain("bound sha is authoritative");
    expect(absent.code).toBe(JUDGE_CODE.OK);
    /* 有对照枚时（bound）不念处置行 —— 它不是「比不了」。 */
    const bound = judgeVerdict({
      ...BASE,
      CNB_PULL_REQUEST_MERGE_SHA: SHA_MINE,
    });
    expect(bound.lines.join("\n")).not.toContain("bound sha is authoritative");
  });
});

describe("跳过面本身：只对 win32 关，Linux 必须真跑（ISSUE #6653 判据第 2 条）", () => {
  /* 这一档**不**跳过，全平台都跑 —— 它是上面那个开关的守卫。
   *
   * 断言读的是**本文件的源码文本**，不是 `NO_LOCAL_SH` 的值：拿 `process.platform === "win32"`
   * 去比 `NO_LOCAL_SH` 是同一表达式自比，恒真、拦不住任何东西（那正是「验一个自己没有输入的
   * 空转函数」）。读源码才问得出真问题：**这枚开关的定义里有没有掺进探测** —— 有人改成
   * 「本机没有 sh 就跳」时，装了 Git Bash 的 Windows 会真去跑 Git Bash 的 `sh`（对拍对象被换弱），
   * Linux 上 `/bin/sh` 一旦不在场就静默全跳，两种都让「平台侧那 15 条还在守」变成空话。 */
  it("NO_LOCAL_SH 的定义恰好是平台判据，没掺 sh 探测", () => {
    const src = readFileSync(path.join(ROOT, "tests", "ci-ga-verdict-judge.test.ts"), "utf8");
    const defined = /^const NO_LOCAL_SH = (?<decl>.+);$/m.exec(src);
    expect(
      defined,
      "本文件里应当还能读到 NO_LOCAL_SH 那一行定义（改了名就同步改这一档）",
    ).not.toBeNull();
    expect(defined?.groups?.decl).toBe('process.platform === "win32"');
  });
  it("跳过面恰好是那 3 处站点，不掺整组暗跳", () => {
    const src = readFileSync(path.join(ROOT, "tests", "ci-ga-verdict-judge.test.ts"), "utf8");
    /* 3 处站点 = 13 条对拍的循环体（一处站点展开成 13 条用例）+「线上那份自报行」+ #6480 那条启进程的。
     *
     * 刻意**不用整组别名**把那 14 条一起暗掉：`conditional-skip-registry` 只认「语句起点的
     * `X.skip`/`X.skipIf(g)(`」与「同文件 `const X = it.skipIf(g)` 别名 + 其 `X(` 调用点」两种形状，
     * 而 `NO_LOCAL_SH ? describe.… : describe` 那种三元别名落在它的扫描面之外 ⇒ 这 14 条会成为
     * **没人登记的暗跳**（正是那档要防的事）。另外同组里「旧形状仍认不出」是纯文本判据、本机
     * 判得了，整组跳还会把它一起弄丢。 */
    expect(src.match(/\bneedsSh\(/g) ?? []).toHaveLength(3);
    expect(src.match(/^\s*describe\.sk\w*\(/gm) ?? []).toHaveLength(0);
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
      {
        ...BASE,
        GA_VERDICT: "failure",
        CNB_PULL_REQUEST_IID: "",
        CNB_PULL_REQUEST_MERGE_SHA: "",
      },
    ],
    ["两枚 sha 都缺席", { ...BASE, GA_CALLBACK_SHA: "", CNB_COMMIT: "" }],
    ["本 build 没带 sha", { ...BASE, GA_CALLBACK_SHA: "" }],
    ["预合并 sha 缺席（#6218 的平台形态）", { ...BASE, CNB_PULL_REQUEST_MERGE_SHA: "" }],
  ];

  for (const [name, env] of CASES) {
    needsSh(`${name}：退码与逐行日志都与 Node 侧一致`, () => {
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
  needsSh("线上那份自报行认得出身份（一行、sha 与 pr 同行）", () => {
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
      /* `hasScript` 是「这一格出现过那段 sh 的调用字样」那一枚读数（ISSUE #6488）——
       * 自报行在这儿，换格救不了；这里只判它跟着一起交出来了。 */
      /* `hit` 是「这一格出现过自报行」那一枚读数（ISSUE #6494）：两种情形下都为真 ——
       * 自报行确实落地了，只是值可能不合法（`sha=` / `pr=` 缺席那一形）。 */
      /* `stageName` / `isVerdictStage` 是平台答回来的格名那两枚读数（ISSUE #6500）：
       * 这一段喂的应答里没有 `name` ⇒ 两枚都是「没有」，一并钉住。 */
      expect(read).toEqual(
        both
          ? {
              pr: wantPr,
              sha: wantSha,
              text: read.text,
              hasScript: true,
              hit: true,
              stageName: "",
              isVerdictStage: false,
            }
          : {
              pr: "",
              sha: "",
              text: read.text,
              hasScript: true,
              hit: true,
              stageName: "",
              isVerdictStage: false,
            },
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
  needsSh("内联那份打出来的自报行，回读格认得出 pr 与 sha", () => {
    const inline = runInline(BASE);
    const read = identityFromStage({ json: { data: { content: inline.lines } } });
    expect(read).toEqual({
      pr: "6365",
      sha: SHA_MINE,
      text: read.text,
      hasScript: true,
      hit: true,
      stageName: "",
      isVerdictStage: false,
    });
  });

  it("旧形状（字面量 `\\n` 一行）仍认不出 —— 认不出才是那一跑的事实", () => {
    /* 这一条钉住「改形状」不是可选项：旧形状下自报身份**恒认不出**，PR 档三环 403
     * （#3491）时这一格恒退 2、PR 永远绿不了。放宽正则去认它反而是错的 ——
     * 那一行里 `\n` 与 `sha=` 的位置都不是回读格要的形状。 */
    const old = `[ga-verdict] ${SHA_MINE.slice(0, 31)}\\npr=6365 sha=${SHA_MINE}`;
    const read = identityFromStage({ json: { data: { content: [old] } } });
    /* 认不出，但**正文照旧交出去**（ISSUE #6487）：话术靠它说「这一格读到了什么」，
     * 而不是一律念「里面没有那一行」。
     *
     * `hasScript` 在这一形上是**假**：这一行开头是 `[ga-verdict] <短 sha>`，不是
     * `[ga-verdict] callback …` —— 那一族字样（{@link carriesCallbackScript} 认的那一条）
     * 压根没落地。于是它落回「这一格读到的不是判定格、该去问结构」那一档（ISSUE #6488），
     * 话术才不会把「换了一格也救不了」和「读错了格」混成一句。 */
    /* `hit` 在这一形上也是**假**：那一行开头是 `[ga-verdict] <短 sha>`，不是
     * `[ga-verdict] callback …` —— 「自报行出现过没有」问的正是这一段，它压根没落地。 */
    expect(read).toEqual({
      pr: "",
      sha: "",
      text: old,
      hasScript: false,
      hit: false,
      stageName: "",
      isVerdictStage: false,
    });
  });
});

describe("自报身份那一格：读的是按名字查到的判定格，不是蒙出来的 `stage-0`（ISSUE #6488）", () => {
  /* 现场（PR #6484 · `cnb-p79-1k9gb2o1o` · 回调 `cnb-bd8-1k9gb8ci7`）：`stage-0` 回的 89 行
   * 里第 39 行是**那段 sh 的源码**（`echo "[ga-verdict] callback self sha=$sha pr=$pr"`）、
   * 第 87 行才是执行出来的自报行 —— 而 `stage-0` 这一格的真名是 `prepare`
   * （`get-build-status` 的 `stages[]` 这么写着），判定格另有其名。
   *
   * 旧判据只看「认没认出自报身份」：认不出就再问一次流水线结构 —— 这一半是对的。
   * 这一组钉住的是另一半：真去问了之后，读的必须是**按名字查到的那一格**，
   * 而不是同一个 `stage-0` 再读一遍。 */
  const SELF_SHA = "a".repeat(40);
  const TARGET_SCRIPT = ["role=${GA_ROLE:-}", 'echo "[ga-verdict] callback self sha=$sha pr=$pr"'];
  /** @type {ContentOf} 判定格跑得出自报行、其余格只有源码回显 */
  const stageAware: ContentOf = (stageId) =>
    stageId === "prepare" ? TARGET_SCRIPT : [`[ga-verdict] callback self sha=${SELF_SHA} pr=6484`];
  const STAGES = [
    { status: "success", name: "Prepare", id: "prepare" },
    { status: "success", name: "GA 结论判定", id: "stage-verdict" },
  ];
  /**
   * 假执行者：日志按格 id 分，流水线结构按名字给。
   *
   * @param {{calls: string[], content: ContentOf}} box 调用记录与逐格日志
   * @returns {(cmd: string, args: string[]) => {stdout: string, stderr: string}} 平台执行者
   */
  const runner = (box: StageBox) => (_cmd: string, args: Array<string>) => {
    box.calls.push(args.join(" "));
    if (args.includes("get-build-stage")) {
      const stageId = args[args.indexOf("--stageId") + 1] ?? "";
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: JSON.stringify({ status: 200, data: { content: box.content(stageId) } }),
      };
    }
    return {
      error: null,
      status: 0,
      stderr: "",
      stdout: JSON.stringify({
        status: 200,
        data: { pipelinesStatus: { "sn-001": { stages: STAGES } } },
      }),
    };
  };
  /**
   * 按顺序取出被问过的格 id（只看 `get-build-stage` 那几条）。
   *
   * @param {string[]} calls 全部调用
   * @returns {string[]} 格 id 序列
   */
  const askedOf = (calls: Array<string>): Array<string> =>
    calls
      .filter((one) => one.includes("get-build-stage"))
      .map((one) => one.split("--stageId ")[1]?.split(" ")[0] ?? "");

  it("`stage-0` 只有源码行 ⇒ 按名字问到判定格再读，认出真身份", () => {
    /* `stage-0` 这一格的真名是 `prepare`：它把 `.cnb.yml` 的整段 sh 回显一遍，
     * 自报行只以**源码**形态出现（`sha=$sha`）—— 所以按「认没认出」判它是没蒙对。 */
    const box: StageBox = { calls: [], content: stageAware };
    const read = identityReadingOfCallbackLog(runner(box), "o/r", "sn");
    expect(read.identity).toEqual({ pr: "6484", sha: SELF_SHA });
    expect(read.mark).toBe("(read)");
    /* 读的必须是**按名字查到的那一格**（`GA 结论判定`），不是蒙出来的 `stage-0` ——
     * 那一蒙读的是 `prepare` 的回显，自报行压根不在里面（ISSUE #6488 现场）。 */
    expect(askedOf(box.calls)).toEqual(["stage-verdict"]);
    expect(box.calls.some((one) => one.includes("get-build-status"))).toBe(true);
  });

  it("`stage-0` 里那段 sh 的调用字样在 ⇒ 一次都不再问流水线结构（换格救不了）", () => {
    /* 两形都钉住：
     *   · 自报行**执行出来了**、只是没认下（ISSUE #6480 那一形的字面量 `\n`）；
     *   · 自报行只以**源码**形态在（`prepare` 的回显）。
     * 两种情况下「再问一次流水线结构」读到的都还是同一格 —— 所以不必再问，下一步是
     * 换通路（派发侧送 `GA_CALLBACK_SHA`），不是换格。 */
    for (const content of [
      [`[ga-verdict] callback self sha=${SELF_SHA}\\npr=6484 sha=${SELF_SHA}`],
      TARGET_SCRIPT,
    ]) {
      const box: StageBox = { calls: [], content: () => content };
      const read = identityReadingOfCallbackLog(runner(box), "o/r", "sn");
      expect(read.identity).toEqual({ pr: "", sha: "" });
      expect(read.mark).toBe("(no-line)");
      /* 只读一格：这一格里那段 sh 的调用字样在 ⇒ 换格救不了，不必再读第二遍。 */
      expect(askedOf(box.calls)).toEqual(["stage-verdict"]);
      expect(read.text).toContain("[ga-verdict] callback self ");
    }
  });
});
