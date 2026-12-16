/**
 * `--gh-logs pr:<号>` 的认领 key（ISSUE #6660）。
 *
 * 现场（PR #6595）：relay 就挂在同一张 PR 上，读者却念「有 9 笔 relay，但没有目标 sha
 * 这一笔」。成因是认领 key 用了 `pulls get-pull` 的 `data.head.sha` —— 实测那是**源分支
 * 头**，而 GA marker 里那个 `sha=` 是**预合并 sha**，两者「同树不同 sha」，恒不相等。
 *
 * 这一份用例把那条判据钉住：**PR 详情给什么都不参与认领**，认的只是那条
 * `pull_request` build 绑的 sha；并且认领出来以后**必须真的读得到附件**
 * （不是只比对一个字符串）。
 */
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { pickPrClaimSha } from "../scripts/ship/ship-gh-logs-cnb-first.mjs";
import { resolveRelayLogs } from "../scripts/ship/ship-ga-logs-cnb.mjs";
import type { ExecResult } from "../scripts/ship/ship-exec.mjs";

const SLUG = "moon-read/comfy-app-t3";
const PR = 6595;

/** 源分支头：`data.head.sha` 里给的就是这一枚（实测 #6595 = `e7cc7002…`）。 */
const BRANCH_HEAD = "e7cc7002b43925e695578083bf850907d252b79a";

/** 预合并 sha：GA marker 里那个 `sha=`（#6595 现场 = `6ea2e03b…`）。 */
const MERGE = "6ea2e03b23bb04ff2ad5bfdcc5d046706d389c2a";

/** 日志正文（附件里那一份，编码前）。 */
const LOG_TEXT = "##[error] 失败行：R1 组件文件须 PascalCase";

function envelope(data: unknown): string {
  return `status: 200\n${JSON.stringify({ status: 200, data })}`;
}

/** 一条 relay 评论：marker + 附件链（形状由 `parseRelayComment` 认）。 */
function relayComment(sha: string): string {
  return [
    `<!-- GA_LOG_RELAY_V1 run=49125878815 sha=${sha} pr=${PR} jobs=1 bytes=39972 scope=failed -->`,
    "### GA 判红日志附件（挂在 PR 本体，ISSUE #3454）",
    `- [ga-logs-49125878815-${sha.slice(0, 8)}.b64](https://cnb.cool/x/-/files/uid/uuid/ga-logs-49125878815-${sha.slice(0, 8)}.b64)`,
  ].join("\n");
}

/** 同一份 relay 正文的附件体（gzip → base64，与写者那一侧同形）。 */
const PAYLOAD_B64 = gzipSync(Buffer.from(LOG_TEXT, "utf8")).toString("base64");

/**
 * 平台执行者：`get-pull` 给**源分支头**（错的 key），`get-build-logs --event pull_request`
 * 给**预合并 sha**（对的 key），评论里挂的是 marker+附件。
 *
 * ⚠️ build 行的形状按**真实回话**造（ISSUE #6790）：平台那条**不带** `number` / `pr` /
 * `pull_request` 任何一枚，指认归属靠的是 `eventUrl`。旧夹具给了一个 `number` 字段，
 * 于是用例守的是一条生产永不走的路，而真实走的那条（退到「列表里最新一条」）会把
 * **别的 PR** 的 sha 认领过来 —— 用例全绿、线上等满预算。
 */
const buildRow = (pr: number, sha: string) => ({
  event: "pull_request",
  eventUrl: `https://cnb.cool/${SLUG}/-/pulls/${String(pr)}`,
  sha,
});

function fakeRun(opts: { prBuilds?: Array<unknown> } = {}) {
  const calls: Array<string> = [];
  const run = (_cmd: string, args: Array<string>): ExecResult => {
    const key = args.join(" ");
    calls.push(key);
    if (key.includes("build get-build-logs") || key.startsWith("get-build-logs")) {
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: envelope(opts.prBuilds ?? [buildRow(PR, MERGE)]),
      };
    }
    if (key.includes("get-pull")) {
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: envelope({ head: { sha: BRANCH_HEAD }, number: PR }),
      };
    }
    if (key.includes("list-comments")) {
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: envelope([{ body: relayComment(MERGE) }]),
      };
    }
    if (key.includes("get-files")) {
      return { error: null, status: 0, stderr: "", stdout: envelope(PAYLOAD_B64) };
    }
    return { error: null, status: 0, stderr: "", stdout: envelope([]) };
  };
  return { calls, run };
}

describe("认领 key：只认那条 pull_request build 的预合并 sha（ISSUE #6660）", () => {
  it("PR 详情的 head.sha 是源分支头，**不进**认领链", () => {
    const { calls, run } = fakeRun();
    const logs: Array<string> = [];
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: (l: string) => logs.push(l),
        number: PR,
      },
      null,
    );
    expect(claim).toBe(MERGE);
    expect(claim).not.toBe(BRANCH_HEAD);
    /* 这一条就是本单的判据：认领链一次都不该问 `get-pull` 要那个错字段。 */
    expect(calls.some((c) => c.includes("get-pull"))).toBe(false);
  });

  it("认领出来以后**真的读得到附件**（不是只比对一个字符串）", () => {
    const { run } = fakeRun();
    const logs: Array<string> = [];
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: (l: string) => logs.push(l),
        number: PR,
      },
      null,
    );
    const relay = resolveRelayLogs({ number: PR, run, sha: claim, slug: SLUG });
    expect(relay.failed).toBe("none");
    expect(relay.text).toContain("R1 组件文件须 PascalCase");
    expect(relay.meta?.sha).toBe(MERGE);
  });

  it("那条 build 取不到 ⇒ 回 null（调用方退回「PR 上最新一笔」），不拿错字段顶上", () => {
    const { run } = fakeRun({ prBuilds: [] });
    const logs: Array<string> = [];
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: (l: string) => logs.push(l),
        number: PR,
      },
      null,
    );
    expect(claim).toBeNull();
    /* 退回「最新一笔」时 `resolveRelayLogs` 照旧读得到 —— 认领链断在 sha 上，
     * 不该连带把日志也弄丢（这是 #6660 现场最贵的那一半）。 */
    const relay = resolveRelayLogs({ number: PR, run, sha: claim, slug: SLUG });
    expect(relay.failed).toBe("none");
    expect(relay.text).toContain("R1 组件文件须 PascalCase");
  });

  /* 现场（一次真实失败）：并发开着两张 PR，列表里最新那条属于**别人**。旧实现只认平台
   * 不返回的 `number` 字段 ⇒ 精确匹配恒不命中 ⇒ 退到「最新一条」，于是把别人的预合并 sha
   * 认领成本单目标，随后去等一枚永远不会出现的 marker，等满 911s 才念「没有结论」。 */
  it("最新一条属于别的 PR 时，仍按 `eventUrl` 挑到自己那一条", () => {
    const { run } = fakeRun({
      prBuilds: [buildRow(6791, "e".repeat(40)), buildRow(PR, MERGE)],
    });
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: () => undefined,
        number: PR,
      },
      null,
    );
    expect(claim).toBe(MERGE);
  });

  it("列表里**没有**这一张 PR 的 build ⇒ null（不再退到「最新一条」）", () => {
    const { run } = fakeRun({ prBuilds: [buildRow(6791, "e".repeat(40))] });
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: () => undefined,
        number: PR,
      },
      null,
    );
    expect(claim).toBeNull();
  });

  it("`number` 字段仍然收（别的调用形状带号时优先按号）", () => {
    const { run } = fakeRun({ prBuilds: [{ event: "pull_request", number: PR, sha: MERGE }] });
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: () => undefined,
        number: PR,
      },
      null,
    );
    expect(claim).toBe(MERGE);
  });

  it("显式 `sha:<sha>` 说了算，一条平台读命令都不发", () => {
    const { calls, run } = fakeRun();
    const logs: Array<string> = [];
    const want = "b".repeat(40);
    const claim = pickPrClaimSha(
      {
        helpers: {},
        io: { cnbIo: { run, slug: SLUG } },
        log: (l: string) => logs.push(l),
        number: PR,
      },
      want,
    );
    expect(claim).toBe(want);
    expect(calls).toHaveLength(0);
  });
});
