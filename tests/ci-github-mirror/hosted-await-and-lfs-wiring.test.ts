// ci-github-mirror-push 的判据（原 `tests/ci-github-mirror-push.test.ts` 按 describe 组拆分，
// 用例体逐行搬移、不重排）：等托管机与 LFS 核对接线。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mirrorRefFor } from "../../scripts/ci/ci-github-mirror-push.mjs";
import {
  excerptFailureText,
  maybeSkipViaHosted,
} from "../../scripts/ci/ci-mirror-hosted-await.mjs";
import { TOKEN, SHA, okEnv, gitOk, dispatchedState } from "../helpers/ci-mirror-push-fixtures";

describe("等托管机（ci-mirror-hosted-await，那次改动）", () => {
  /** ref 行的旧值形态：同 PR 上一跑留下的 sha —— 不算命中（边界第 3 条）。 */
  const OLD_SHA = "1111111111111111111111111111111111111111";
  const AWAIT_REF = `refs/heads/${mirrorRefFor("2649")}`;
  /* 树等价的量具：本格 HEAD^{tree} 与远端那一笔各回各的，相等 = 托管机交付了等价内容。 */
  const LOCAL_TREE = "0123456789abcdef0123456789abcdef01234567";
  const OTHER_TREE = "fedcba9876543210fedcba9876543210fedcba98";
  const OTHER_SHA = "2222222222222222222222222222222222222222";

  /** 组一套注入面：rev-parse 照答真 SHA 与本格 HEAD 的树；ls-remote 按场景给行（缺省回旧值 = 一直没推到）。 */
  function awaitHarness(
    opts: {
      fetchCode?: number;
      /** 浅取失败时的回话原文（读数用；判据只看 `fetchCode`）。 */
      fetchStderr?: string;
      lsResults?: Array<{ code: number; stderr?: string; stdout?: string }>;
      /** `FETCH_HEAD^{tree}` 假回话（缺省 = 与本格同树 ⇒ 树等价命中）。 */
      remoteTree?: string;
      tick?: number;
    } = {},
  ) {
    const heard: Array<string> = [];
    const written: Array<string> = [];
    const ls: Array<Array<string>> = [];
    const fetches: Array<Array<string>> = [];
    const sleeps: Array<number> = [];
    const lsSeq = opts.lsResults ? [...opts.lsResults] : null;
    let t = 0;
    const runGit = (args: Array<string>) => {
      if (args[0] === "rev-parse") {
        if (args[1] === "HEAD^{tree}") {
          return { code: 0, stdout: `${LOCAL_TREE}\n`, stderr: "" };
        }
        if (args[1] === "FETCH_HEAD^{tree}") {
          return { code: 0, stdout: `${opts.remoteTree ?? LOCAL_TREE}\n`, stderr: "" };
        }
        return { code: 0, stdout: `${SHA}\n`, stderr: "" };
      }
      if (args[0] === "fetch") {
        fetches.push(args);
        return { code: opts.fetchCode ?? 0, stdout: "", stderr: opts.fetchStderr ?? "" };
      }
      if (args[0] === "ls-remote") {
        ls.push(args);
        const head = lsSeq?.shift();
        if (head) {
          return { code: head.code, stdout: head.stdout ?? "", stderr: head.stderr ?? "" };
        }
        return { code: 0, stdout: `${OLD_SHA}\t${AWAIT_REF}\n`, stderr: "" };
      }
      return gitOk(args);
    };
    const io = {
      env: okEnv,
      log: (line: string) => {
        heard.push(line);
      },
    };
    const extras = {
      mkdirSync: () => undefined,
      now: () => (t += opts.tick ?? 0),
      root: "G:/fake-root",
      runGit,
      sleep: (ms: number) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      writeFileSync: (file: string, data: string) => {
        written.push(`${file}
${data}`);
      },
    };
    return { extras, fetches, heard, io, ls, sleeps, written };
  }

  it("第一读就见本跑 HEAD ⇒ skipped，回执照落（「成功了就不在自托管跑」）", async () => {
    const h = awaitHarness({
      lsResults: [{ code: 0, stdout: `${SHA}\t${AWAIT_REF}\n` }],
    });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(true);
    expect(h.ls).toHaveLength(1);
    const state = dispatchedState(h.written);
    expect(state.dispatched).toBe(true);
    expect(state.reason ?? "").toContain("托管机");
    expect(h.heard.join("\n")).toContain("跳过推送");
  });

  it("ref 的 sha 与本跑 HEAD 逐字相等 ⇒ 直接判已落，一次浅取都不发（读数写明跳过浅取）", async () => {
    /* sha 相等 = 同一个提交对象 ⇒ 树必然一致，比树是多余的网络往返；
     * 而浅取正是弱网下最先断的一跳（实测 `exit 128`）。 */
    const h = awaitHarness({
      lsResults: [{ code: 0, stdout: `${SHA}\t${AWAIT_REF}\n` }],
    });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(true);
    expect(h.fetches, "同 sha 还去浅取就是多余的往返").toEqual([]);
    expect(h.heard.join("\n")).toContain("ref 已等于目标 sha");
    expect(h.heard.join("\n")).toContain("跳过浅取");
  });

  it("ref 在但树与本跑不同 ⇒ 当场落回兜底，不等满预算（那次改动 重跑现场形态）", async () => {
    /* 重跑现场：托管机管线被平台 skip（上一跑已成功过），ref 上是上一跑推的旧值 ——
     * 旧值永远不会自己变成我们的树，等满 300s 只是白等（实测）。当场兜底，fail-closed 不变。 */
    const h = awaitHarness({ remoteTree: OTHER_TREE, tick: 100_000 });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(false);
    expect(verdict.why).toContain("上一跑的旧值");
    expect(h.fetches, "一次浅取就定性").toHaveLength(1);
    expect(h.sleeps, "当场返回，一秒都不白等").toEqual([]);
    expect(h.written, "没派发就不许落 dispatched:true（回读格会空等）").toEqual([]);
    expect(h.heard.join("\n")).toContain("不等满预算");
    expect(h.heard.join("\n")).toContain("落回原有重试推送");
  });

  it("ref 上是托管机推的另一笔 merge 提交但树一致 ⇒ skipped，回执带那笔 sha（那次改动 现场形态）", async () => {
    /* 两条流水线各自合成 merge 提交：sha 不同（实测 550f9e58 vs c415c6ef）、树相同 ——
     * 认「树」不认 sha；跳过路径的回执必须带托管机实际推送的那笔（判决回读认领用）。 */
    const h = awaitHarness({
      lsResults: [{ code: 0, stdout: `${OTHER_SHA}\t${AWAIT_REF}\n` }],
      tick: 100_000,
    });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(true);
    expect(verdict.sha).toBe(OTHER_SHA);
    expect(h.fetches, "内容核验走一次浅取").toHaveLength(1);
    const state = dispatchedState(h.written);
    expect(state.dispatched).toBe(true);
    expect(state.sha).toBe(OTHER_SHA);
    expect(h.heard.join("\n")).toContain("树一致");
  });

  it("浅取没通 ⇒ 预算内继续等，到点落回兜底；失败原文脱敏后落日志（那次改动 的 128 现场）", async () => {
    const h = awaitHarness({
      fetchCode: 128,
      fetchStderr: "fatal: RPC failed; curl 56 Recv failure: Connection reset by peer",
      tick: 100_000,
    });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(false);
    /* 浅取失败不是判决：同一笔回执下一轮照旧再验（预算内 3 轮 = 3 次浅取）。 */
    expect(h.fetches).toHaveLength(3);
    expect(h.heard.join("\n")).toContain("浅取没通");
    /* 只念退出码的话，「128 是哪一类」在日志里无从分辨 —— 原文必须跟着落。 */
    expect(h.heard.join("\n")).toContain("RPC failed");
    expect(h.heard.join("\n")).toContain("已脱敏");
  });

  it("每一读都没通（egress 抖动）⇒ 预算内继续等，到点落回兜底", async () => {
    const h = awaitHarness({
      lsResults: [{ code: 1 }, { code: 1 }, { code: 1 }],
      tick: 100_000,
    });
    const verdict = await maybeSkipViaHosted(h.io, h.extras);
    expect(verdict.skipped).toBe(false);
    expect(h.heard.join("\n")).toContain("这一读没通");
  });

  it("前提取不到（令牌缺席）⇒ 直接落回 runMirror，一次远端读都不发", async () => {
    const h = awaitHarness();
    const verdict = await maybeSkipViaHosted(
      { env: { ...okEnv, GITHUB_MIRROR_TOKEN: "" }, log: h.io.log },
      h.extras,
    );
    expect(verdict.skipped).toBe(false);
    expect(h.ls, "前提层的事归 runMirror 的话术，这一层不抢").toHaveLength(0);
  });

  it("失败原文读数：令牌 / URL userinfo / 本机绝对路径全换占位，头尾之外明示省略", () => {
    const long = [
      `fatal: unable to access 'https://x-access-token:${TOKEN}@github.com/root/comfy-app.git/': Failed to connect to github.com port 443 after 21128 ms`,
      "fatal: remote error: not our ref 26a3c3ed",
      `Authorization: Basic ${"A".repeat(40)}`,
      String.raw`  C:\work\repo\.git\objects\pack (bad)`,
      "  /home/runner/work/comfy-app/.git (bad)",
      ...Array.from({ length: 20 }, (_, i) => `trace line ${String(i)}`),
    ];
    const out = excerptFailureText(long.join("\n"), TOKEN, {
      headLines: 2,
      maxLineChars: 160,
      tailLines: 2,
    });
    const joined = out.join("\n");
    expect(joined, "令牌原值不许进日志").not.toContain(TOKEN);
    expect(joined, "URL 里的 userinfo 整段换占位").not.toContain("x-access-token");
    expect(joined, "Basic 那一截也要换").not.toContain("AAAAAAAA");
    expect(joined, "本机绝对路径不许留（盘符）").not.toContain(String.raw`C:\work`);
    expect(joined, "本机绝对路径不许留（POSIX）").not.toContain("/home/runner");
    expect(joined, "头尾之外明示省略").toContain("中间省略");
    expect(joined, "三类之一要看得见：服务端拒绝").toContain("not our ref");
    expect(out, "头 2 + 省略 1 + 尾 2").toHaveLength(5);
  });

  it("超长单行裁到封顶并标注（单 stage 日志 102400 字节上限）", () => {
    const out = excerptFailureText(`fatal: ${"x".repeat(300)}`, "", { maxLineChars: 100 });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("本行截断");
    expect(out[0]?.length ?? 0).toBeLessThan(160);
  });
});

/* 那次改动 的接线防回潮：第四跳（LFS 核对 batch）曾经是**唯一**没接上重试的，
 * 于是「wire/LFS 都推成功了，却因最后一次核对的 fetch 抖动把整格判挂」。
 * 这里逐实例钉住两处调用点都把 maxAttempts / sleep / now 注进去，别再漏一次。
 * （§12.18：接线后的防回潮用逐实例 grep 断言，不新写启发式扫描器。） */
describe("LFS 核对调用的接线（那次改动）", () => {
  const readMirrorPush = (): string =>
    `${readFileSync(path.join(process.cwd(), "scripts/ci/ci-github-mirror-push.mjs"), "utf8")}
${readFileSync(path.join(process.cwd(), "scripts/ci/ci-github-mirror-push-parts.mjs"), "utf8")}`;
  const sources = [
    { file: "scripts/ci/ci-github-mirror-push.mjs", label: "PR 档 runMirror" },
    { file: "scripts/ci/ci-github-mirror-master.mjs", label: "master 档 runMasterMirror" },
  ] as const;

  it.for(sources)("$label 的 verifyLfsObjects 调用带 maxAttempts / sleep / now", ({ file }) => {
    const src =
      file === "scripts/ci/ci-github-mirror-push.mjs"
        ? readMirrorPush()
        : readFileSync(path.join(process.cwd(), file), "utf8");
    const call = src.slice(
      src.indexOf("verifyLfsObjects({"),
      src.indexOf("verifyLfsObjects({") + 600,
    );
    expect(call).toContain("maxAttempts:");
    expect(call).toContain("sleep,");
    expect(call).toContain("now:");
  });

  it("PR 档按 once 收窄，master 档用默认上限", () => {
    const pr = readMirrorPush();
    const master = readFileSync(
      path.join(process.cwd(), "scripts/ci/ci-github-mirror-master.mjs"),
      "utf8",
    );
    expect(pr.slice(pr.indexOf("verifyLfsObjects({"))).toContain("once ? 1 : VERIFY_MAX_ATTEMPTS");
    expect(master.slice(master.indexOf("verifyLfsObjects({"))).toContain("VERIFY_MAX_ATTEMPTS");
  });
});
