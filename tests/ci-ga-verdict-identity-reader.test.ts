/**
 * `scripts/ci/ci-ga-verdict-identity-reader.mjs` 的判据（ISSUE #6619 之后那张 CI 单）。
 *
 * 这个模块只做一件事：**「回调自报身份」这条证据要不要缓存**。它是今天卡住的那条因果的
 * 落点 —— 缓存错了，整跑唯一一条走得通的归属证据就被永久判死（#6490 / #6493 / #6499 /
 * #6500 四张单都是同一个接缝的不同形态）。所以判据按「问了几次平台」来钉，而不是只钉读数：
 *
 *   ① 认出身份的那一份 ⇒ 第二次不再起子进程（缓存命中）；
 *   ② 骨架 / 403 / 读到正文但没有那一行 ⇒ **每次都要重新问**（缓存一个「当时为空」就是把
 *      这一跑判死）；
 *   ③ `pending` 是「这一读是不是骨架」的原始读数，收工口靠它决定「落终态之后要不要再读一眼」；
 *   ④ `--json` 一行都不念；非 `--json` 念「自报身份」与「执行者」，且版本只探一次；
 *   ⑤ 没有执行者（`run === null`）⇒ 自有的一档，不是「认不出」。
 */
import { describe, expect, it, vi } from "vitest";

import { makeIdentityReader } from "../scripts/ci/ci-ga-verdict-identity-reader.mjs";
import {
  IDENTITY_DENIED,
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_INPUT,
  IDENTITY_READ,
} from "../scripts/ci/ci-ga-verdict-owner.mjs";

const REPO = "moon-read/comfy-app-t3";
const SN = "cnb-abc-1k9zzzzzz";
const MERGE_SHA = `0f1e2d3c${"a".repeat(32)}`;
const SELF_LINE = `[ga-verdict] callback self sha=${MERGE_SHA} pr=6620`;
/** 平台答回来的判定格名（`isVerdictStageOf` 按它分「还没跑到」）。 */
const VERDICT_STAGE = "GA 结论判定";

type Receipt = { error: string | null; status: number; stderr: string; stdout: string };

const READ: Receipt = {
  error: null,
  status: 0,
  stderr: "",
  stdout: JSON.stringify({ data: { content: [SELF_LINE], name: VERDICT_STAGE } }),
};
/** 骨架：判定格挂在排行榜上、正文一行都没有（`ok !== true`）。 */
const SKELETON: Receipt = {
  error: null,
  status: 0,
  stderr: "",
  stdout: JSON.stringify({ data: { duration: 0, id: "stage-0", name: VERDICT_STAGE } }),
};
const DENIED: Receipt = { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };

/** 一次读 = 「认格 id」+「读正文」两跳；`reply` 决定正文那一跳答什么。 */
function readerOf(reply: () => Receipt, options: { json?: boolean; run?: boolean } = {}) {
  const log: Array<string> = [];
  const calls: Array<Array<string>> = [];
  const version = vi.fn(() => "1.25.25");
  const run =
    options.run === false
      ? null
      : (_cmd: string, args: Array<string>) => {
          calls.push(args);
          if (args.includes("get-build-status")) {
            /* PR 档令牌没有 `repo-cnb-history:r` ⇒ 恒 403，回落 stage-0 —— 现场形态。 */
            return DENIED;
          }
          return reply();
        };
  const read = makeIdentityReader({
    env: {},
    json: options.json ?? false,
    log: (line: string) => log.push(line),
    repo: REPO,
    run,
    version,
  });
  return { calls, log, read, version };
}

describe("makeIdentityReader：认出身份的那一份才落缓存", () => {
  it("认出来 ⇒ 读数带上两枚身份，第二次不再起子进程", () => {
    const { calls, read } = readerOf(() => READ);
    const first = read(SN);
    expect(first.mark).toBe(IDENTITY_READ);
    expect(first.identity).toEqual({ pr: "6620", sha: MERGE_SHA.toLowerCase() });
    expect(first.pending).toBe(false);
    const afterFirst = calls.length;
    expect(afterFirst).toBeGreaterThan(0);

    const second = read(SN);
    expect(second.identity).toEqual(first.identity);
    expect(second.mark).toBe(IDENTITY_READ);
    /* 缓存命中：这一眼一次平台调用都不该发（10s 一眼的轮询，白读就是白耗预算）。 */
    expect(calls.length).toBe(afterFirst);
    /* 缓存里那一份也带 `pending`（契约形状只有一份：认出来必然读到正文）。 */
    expect(second.pending).toBe(false);
  });

  it("缓存按构建号分：另一个 build 仍要真去问", () => {
    const { calls, read } = readerOf(() => READ);
    read(SN);
    const afterFirst = calls.length;
    read("cnb-other-1k9zzzzzy");
    expect(calls.length).toBeGreaterThan(afterFirst);
  });
});

describe("makeIdentityReader：认不出的一律不落缓存", () => {
  it("骨架不落：第二眼重新问，那一眼读到正文就认得出（#6490 / #6493）", () => {
    let reply: Receipt = SKELETON;
    const { calls, read } = readerOf(() => reply);
    const first = read(SN);
    expect(first.mark).toBe(IDENTITY_NO_CONTENT);
    expect(first.identity).toEqual({ pr: "", sha: "" });
    /* `pending` 是「这一读是不是骨架」的原始读数（收工口靠它再读一眼，#6510）。 */
    expect(first.pending).toBe(true);
    const afterFirst = calls.length;

    reply = READ;
    const second = read(SN);
    expect(calls.length).toBeGreaterThan(afterFirst);
    expect(second.mark).toBe(IDENTITY_READ);
    expect(second.pending).toBe(false);
  });

  it("403 不落：mark 是 (denied)，与「平台只回骨架」分得开", () => {
    const { calls, read } = readerOf(() => DENIED);
    const first = read(SN);
    expect(first.mark).toBe(IDENTITY_DENIED);
    expect(first.identity).toEqual({ pr: "", sha: "" });
    const afterFirst = calls.length;
    read(SN);
    expect(calls.length).toBeGreaterThan(afterFirst);
  });

  it("没有执行者 ⇒ 自有的一档，不是「认不出」（run === null 时不发请求）", () => {
    const { calls, read } = readerOf(() => READ, { run: false });
    const reading = read(SN);
    expect(reading.mark).toBe(IDENTITY_NO_INPUT);
    expect(reading.identity).toEqual({ pr: "", sha: "" });
    expect(reading.pending).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("makeIdentityReader：读数与 --json", () => {
  it("非 --json 念「自报身份」，骨架那档额外念执行者与应答顶层键", () => {
    const { log, read } = readerOf(() => SKELETON);
    read(SN);
    const text = log.join("\n");
    expect(text).toContain(`自报身份：build ${SN}`);
    expect(text).toContain("执行者：cnb 1.25.25");
    expect(text).toContain("应答顶层键");
  });

  it("版本只探一次：连问两眼骨架，`cnb --version` 只起一次", () => {
    const { read, version } = readerOf(() => SKELETON);
    read(SN);
    read("cnb-other-1k9zzzzzy");
    expect(version).toHaveBeenCalledTimes(1);
  });

  it("--json 一行都不念（机器读数只认字段）", () => {
    const { log, read } = readerOf(() => SKELETON, { json: true });
    read(SN);
    expect(log).toHaveLength(0);
  });

  it("认出来那一眼不念「执行者」（它只在读到骨架时有信息量）", () => {
    const { log, read } = readerOf(() => READ);
    read(SN);
    const text = log.join("\n");
    expect(text).toContain("自报身份");
    expect(text).not.toContain("执行者：");
  });
});
