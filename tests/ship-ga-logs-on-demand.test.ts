/**
 * `scripts/ship/ship-ga-logs-on-demand.mjs` 的判据（§12.20：把「手工 start-build → 再读回」
 * 收进一条 `pnpm ship --gh-logs pr:<号>`）。
 *
 * 钉住最容易静默失效的几件：
 *   ① 触发命令形状与 `.cnb.yml` 的 `api_trigger_ga_logs` 同源，且 `--sync false` 在场；
 *   ② 「发出去没有」只认 `sn` 回读 —— 退出码 0 不算，403 原文要转述（含 stderr）；
 *   ③ 等回读只认**新写出来的** `scope=all` marker，旧 `failed` 评论不冒充结果；
 *   ④ 等不到只给「没结论」，不改三态、不假装日志为空；
 *   ⑤ `--dry-run` 一条写动作都不发；
 *   ⑥ 命中判据带**这一跑的身份**（ISSUE #6091）：`sha=` 空串的 relay 一律不认，
 *      别人那条 `scope=all` 不许冒充「派发后已落地」。
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RELAY_MARKER } from "../scripts/ci/ci-ga-logs-relay.mjs";
import type { ExecResult } from "../scripts/ship/ship-exec.mjs";
import {
  awaitOnDemandRelay,
  ensureOnDemandLogs,
  findInFlightOnDemand,
  isOnDemandHit,
  matchesOnDemandRun,
  ON_DEMAND_EVENT,
  ON_DEMAND_LIST_PAGE_SIZE,
  onDemandTriggerArgs,
  pickOnDemandTargetSha,
  readOnDemandRunTitle,
  readPullMergeBuildSha,
  resolveOnDemandTargetSha,
  reuseReadoutLines,
  triggerOnDemandLogs,
} from "../scripts/ship/ship-ga-logs-on-demand.mjs";

const SLUG = "moon-read/comfy-app-t3";
const PR = 3684;
const ROOT = path.resolve(__dirname, "..");
/** 造一条 cnb -v 的 JSON 信封输出。 */
function envelope(data: unknown): string {
  return `status: 200\n${JSON.stringify({ status: 200, data })}`;
}
/** 造 relay 评论正文：`scope` 不给 = #3437 旧评论（按 failed 读）。 */
function markerBody(asset: string, scope?: string, sha: string = "c".repeat(40)): string {
  const s = scope === undefined ? "" : ` scope=${scope}`;
  return (
    `<!-- ${RELAY_MARKER} run=4242 sha=${sha} pr=${String(PR)} jobs=2 bytes=99${s} -->\n` +
    `[f.b64](/-/files/${asset})`
  );
}

/** 把一条正文压成 relay 附件的 base64（与 GA 侧脚本同形）。 */
function relayB64(text: string): string {
  return Buffer.from(gzipSync(Buffer.from(text, "utf8"))).toString("base64");
}

/** PR 的**预合并 sha**：GA 侧 marker 里那个 `sha=` 就是它（`CNB_PULL_REQUEST_MERGE_SHA`）。 */
const PR_MERGE_SHA = "a".repeat(40);

/** 每次调用时由 `nextComments` 决定「这一眼 CNB 上有没有评论」，模拟 relay 晚到。 */
function fakeRun(opts: {
  attachment: string;
  /** `get-build-logs --event api_trigger_ga_logs` 的回话（去重那一读，ISSUE #6520）。 */
  builds?: Array<unknown>;
  comments: () => Array<unknown>;
  /** `get-build-logs --event pull_request` 的回话（缺省给本 PR 那一条，sha = 预合并 sha）。 */
  prBuilds?: Array<unknown>;
  /** `get-pull` 的回话（缺省给一份带 `data.head.sha` 的详情）。 */
  pull?: unknown;
  startBuild?: ExecResult;
}) {
  const calls: Array<string> = [];
  const run = (_cmd: string, args: Array<string>): ExecResult => {
    const key = args.join(" ");
    calls.push(key);
    if (key.includes("get-build-logs")) {
      /* 两条读共用一个命令名，靠 `--event` 分开（ISSUE #6660）：派发/认领的取数只认
       * `--event pull_request` 那一笔预合并 build；去重那一读认 `api_trigger_ga_logs`。 */
      if (key.includes("--event pull_request")) {
        return {
          error: null,
          stderr: "",
          stdout: envelope(
            opts.prBuilds ?? [{ event: "pull_request", number: PR, sha: PR_MERGE_SHA }],
          ),
          status: 0,
        };
      }
      /* 缺省给一份空列表：老用例（去重那一读之前写的）里这一条命令从来没被发过，
       * 「没有在跑的」是它们隐含的前提 —— 保持它，不悄悄改那些用例的语义。 */
      return { error: null, stderr: "", stdout: envelope(opts.builds ?? []), status: 0 };
    }
    if (key.includes("start-build")) {
      return (
        opts.startBuild ?? {
          error: null,
          stderr: "",
          stdout: envelope({ sn: "cnb-test-1k79abc" }),
          status: 0,
        }
      );
    }
    if (key.includes("get-pull")) {
      return {
        error: null,
        stderr: "",
        stdout: envelope(opts.pull ?? { head: { sha: PR_MERGE_SHA }, number: PR }),
        status: 0,
      };
    }
    if (key.includes("list-comments")) {
      return { error: null, stderr: "", stdout: envelope(opts.comments()), status: 0 };
    }
    if (key.includes("get-files")) {
      return { error: null, stderr: "", stdout: envelope(relayB64(opts.attachment)), status: 0 };
    }
    return { error: null, stderr: "", stdout: "{}", status: 0 };
  };
  return { calls, run };
}

describe("① 触发命令形状：与 .cnb.yml 的触发口同源", () => {
  it("argv 带事件 / PR 号 / --sync false，不带 --branch", () => {
    const args = onDemandTriggerArgs(SLUG, PR);
    expect(args.slice(0, 2)).toEqual(["build", "start-build"]);
    expect(args).toContain("--repo");
    expect(args).toContain(SLUG);
    expect(args).toContain(ON_DEMAND_EVENT);
    expect(args).toContain(`GA_LOG_PR_NUMBER=${String(PR)}`);
    expect(args).toContain("false");
    expect(args).not.toContain("--branch");
    /* 形状回归（#6790 现场）：每枚 env 值必须紧跟自己的 `--env`。旧形状只写一枚
     * `--env`、其余值全是裸位置参数 ⇒ 平台只认到第一枚，`merge_sha` / 标题两段 /
     * `head_sha` 全被丢掉 —— 而只断言「值在场」的用例对此全绿。 */
    const envValues = args.filter((a) => /^[A-Z][A-Z0-9_]*=/.test(a));
    expect(envValues.length).toBeGreaterThan(0);
    for (const value of envValues) {
      expect(args[args.indexOf(value) - 1], `裸值「${value}」缺自己的 --env`).toBe("--env");
    }
  });

  /* ISSUE #6497：run 列表上的可读性 —— 按需档过去恒是 `PR #manual · <sha>`，
   * 一堆同形条目只有 sha，认不出「在修什么」。 */
  it("argv 带上 run 标题那两段（GA_LOG_PR_LABEL / GA_LOG_PR_TITLE），空串不带", () => {
    const want = "a".repeat(40);
    const args = onDemandTriggerArgs(SLUG, PR, want, {
      label: "PR #6513",
      title: "fix(ci): 标题",
    });
    expect(args).toContain("GA_LOG_PR_LABEL=PR #6513");
    expect(args).toContain("GA_LOG_PR_TITLE=fix(ci): 标题");
    /* 取不到就不带（不是带一枚空值：那会让人以为派发侧填过它）。 */
    const bare = onDemandTriggerArgs(SLUG, PR, want, { label: "", title: "" });
    expect(bare.some((a) => a.startsWith("GA_LOG_PR_LABEL="))).toBe(false);
    expect(bare.some((a) => a.startsWith("GA_LOG_PR_TITLE="))).toBe(false);
  });

  it("ship 侧从平台 PR 详情读 run 标题两段；标题归一成单行，取不到回空串", () => {
    const { run } = fakeRun({
      attachment: "",
      comments: () => [],
      pull: { head: { sha: PR_MERGE_SHA }, number: PR, title: "fix(ci): 标题\n第二行" },
    });
    expect(readOnDemandRunTitle({ pr: PR, run, slug: SLUG })).toEqual({
      label: `PR #${String(PR)} · 按需日志`,
      title: "fix(ci): 标题 第二行",
    });
    /* 回读没跑起来 / 没有标题 ⇒ 两段都空串（不编标题）。 */
    const empty = fakeRun({
      attachment: "",
      comments: () => [],
      pull: { head: { sha: PR_MERGE_SHA }, number: PR },
    });
    expect(readOnDemandRunTitle({ pr: PR, run: empty.run, slug: SLUG })).toEqual({
      label: `PR #${String(PR)} · 按需日志`,
      title: "",
    });
  });

  it("readPullMergeBuildSha：跳过仍在跑的 build，认领最近一条已落终态的（不误发按需重跑）", () => {
    const rows = [
      {
        eventUrl: `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`,
        sha: "b".repeat(40),
        status: "running",
      },
      {
        eventUrl: `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`,
        sha: "a".repeat(40),
        status: "error",
      },
    ];
    const run = () => ({
      error: null,
      stderr: "",
      status: 0,
      stdout: envelope(rows),
    });
    expect(readPullMergeBuildSha({ pr: PR, run, slug: SLUG })).toBe("a".repeat(40));
  });

  it("真触发那一跳把两段带出去，dry-run 也念得出来（只读）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({
      attachment: "",
      comments: () => [],
      pull: { head: { sha: PR_MERGE_SHA }, number: PR, title: "fix(ci): 标题" },
    });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    const start = calls.find((c) => c.includes("start-build")) ?? "";
    expect(start).toContain("GA_LOG_PR_LABEL=PR #");
    expect(start).toContain("GA_LOG_PR_TITLE=fix(ci): 标题");
    /* ISSUE #6358：镜像仓 checkout 哪一笔也要送进去 —— 平台池那一边读的是
     * `GA_LOG_HEAD_SHA || CNB_COMMIT || merge_sha`，缺这一枚就落到默认分支 HEAD。 */
    expect(start).toContain(`GA_LOG_HEAD_SHA=${PR_MERGE_SHA}`);
  });

  /* ISSUE #6358：这一跳是「船侧只写、`scripts/ci/` 只读」的两半结构 —— 单独看任何一半
   * 都是对的，合起来才可能「写了没人认」。判据：`--env` 里出现的每一枚 `GA_LOG_*` 都必须
   * 在 `ci-ga-logs-on-demand.mjs` 里有一个 `env.<名>` 读取点。 */
  it("契约：送出去的每一枚 GA_LOG_* 都有读取点（写 ⇄ 读不脱钩）", () => {
    const shipSrc = readFileSync(
      path.join(ROOT, "scripts/ship/ship-ga-logs-on-demand.mjs"),
      "utf8",
    );
    const ciSrc = readFileSync(path.join(ROOT, "scripts/ci/ci-ga-logs-on-demand.mjs"), "utf8");
    const sent = [...shipSrc.matchAll(/env\.push\(`(?<name>GA_LOG_[A-Z_]+)=/gu)].map(
      (m) => m.groups?.["name"],
    );
    expect(sent.length).toBeGreaterThan(0);
    const orphans = sent.filter((name) => {
      const dot = `env.${name}`;
      const bracket = `env["${name}"]`;
      return !ciSrc.includes(dot) && !ciSrc.includes(bracket);
    });
    expect(orphans).toEqual([]);
  });

  it("契约：事件名在 .cnb.yml 里真有一条同名的顶层流水线（不是凭空造的事件）", () => {
    const cnb = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8");
    expect(cnb).toMatch(new RegExp(`^  ${ON_DEMAND_EVENT}:\\s*$`, "m"));
  });
});

describe("② 触发这一跳：只认 sn 回读，效应完整转述", () => {
  it("读到 sn ⇒ 算发出去，并念出 build 链接", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    expect(r.sn).toBe("cnb-test-1k79abc");
    expect(calls.some((c) => c.includes("start-build"))).toBe(true);
    expect(lines.join("\n")).toContain("按需触发已派发：build cnb-test-1k79abc");
  });

  it("退出码 0 但没 sn ⇒ 「没结论」，且 stderr 的 403 原文照念", () => {
    const lines: Array<string> = [];
    const { run } = fakeRun({
      attachment: "",
      comments: () => [],
      startBuild: {
        error: null,
        stderr: "403 Missing required scopes: repo-cnb-trigger:rw",
        stdout: 'status: 403\n{"errcode":10023}',
        status: 0,
      },
    });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(false);
    expect(r.sn).toBeNull();
    expect(lines.join("\n")).toContain("403 Missing required scopes");
    expect(lines.join("\n")).toContain("没有结论");
  });

  it("--dry-run 只念计划，一条 cnb 都不发", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const r = triggerOnDemandLogs({
      dryRun: true,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    /* ISSUE #6138：计划里要念出**真会发出去**的那一枚目标 sha，所以 dry-run 允许
     * 一次 `get-pull`（只读）；ISSUE #6520 起再加一次去重只读（`get-build-logs`）——
     * 计划里念出来的才是真会走的那条路（去重命中时**连计划里都没有** `start-build`）。
     * 写动作一个都不许有 —— 判的是这一条。 */
    expect(calls.filter((c) => c.includes("start-build"))).toHaveLength(0);
    /* 只读那两条：`get-pull`（取目标 sha）与 `get-build-logs`（去重，ISSUE #6520）。 */
    const unexpected = calls.filter(
      (c) => !c.startsWith("pulls get-pull") && !c.startsWith("build get-build-logs"),
    );
    expect(unexpected).toEqual([]);
    expect(lines.join("\n")).toContain("--dry-run 计划");
  });
});

describe("③ 等回读：只认新写出来的 scope=all 评论", () => {
  it("旧的 failed 评论不冒充按需结果，新 scope=all 到了才返回正文", async () => {
    const OLD = "u/key/old.b64";
    const NEW = "u/key/new.b64";
    let eyes = 0;
    const { run } = fakeRun({
      attachment: "== run 4242 / job「static-gates」（success）==\nlint ok\n",
      comments: () => {
        eyes += 1;
        if (eyes === 1) {
          return [{ body: markerBody(OLD), id: "1" }];
        }
        return [
          { body: markerBody(OLD), id: "1" },
          { body: markerBody(NEW, "all"), id: "2" },
        ];
      },
    });
    const lines: Array<string> = [];
    const r = await awaitOnDemandRelay({
      baselineAssetPath: OLD,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 10_000,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    expect(r.relay?.meta.scope).toBe("all");
    expect(r.relay?.text).toContain("lint ok");
    expect(r.tries).toBe(2);
    expect(lines.join("\n")).toContain("站内回读命中");
  });

  it("一直没等到 ⇒ 「没有结论」，不是「日志为空」", async () => {
    const OLD = "u/key/old.b64";
    let t = 0;
    const { run } = fakeRun({
      attachment: "",
      comments: () => [{ body: markerBody(OLD), id: "1" }],
    });
    const lines: Array<string> = [];
    const r = await awaitOnDemandRelay({
      baselineAssetPath: OLD,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 3,
      now: () => {
        t += 2;
        return t;
      },
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
    });
    expect(r.ok).toBe(false);
    expect(r.relay).toBeNull();
    expect(lines.join("\n")).toContain("超预算");
    expect(lines.join("\n")).toContain("没有结论");
  });
});

describe("④ 整链：基线 → 触发 → 等回读", () => {
  it("CNB 侧原本没有评论 ⇒ 一条命令把日志拿回来", async () => {
    const NEW = "u/key/new.b64";
    let eyes = 0;
    const { calls, run } = fakeRun({
      attachment: "== run 4242 / job「lint」（success）==\nall green\n",
      /* relay 的 marker 写的正是派发时带出去的那一枚（预合并 sha）—— 带上它，读者侧
       * 才认得出「这就是这一跑落地的那条」（ISSUE #6138 的整链形态）。 */
      comments: () => {
        eyes += 1;
        return eyes >= 2 ? [{ body: markerBody(NEW, "all", PR_MERGE_SHA), id: "2" }] : [];
      },
    });
    const lines: Array<string> = [];
    const r = await ensureOnDemandLogs({
      dryRun: false,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 10_000,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
    });
    expect(r.source).toBe("on-demand");
    expect(r.relay?.text).toContain("all green");
    expect(calls.filter((c) => c.includes("start-build")).length).toBe(1);
    expect(lines.join("\n")).toContain("按需触发已派发");
  });

  it("触发没送达 ⇒ 不轮询、不读回，如实给没结论", async () => {
    const { calls, run } = fakeRun({
      attachment: "",
      comments: () => [],
      startBuild: { error: null, stderr: "403 no scope", stdout: "{}", status: 0 },
    });
    const lines: Array<string> = [];
    const r = await ensureOnDemandLogs({
      dryRun: false,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 10_000,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
    });
    expect(r.source).toBe("trigger-failed");
    expect(r.relay).toBeNull();
    /* 触发没送达 ⇒ 一次都不进轮询、也不读附件：只念出平台原文就收手。 */
    expect(calls.filter((c) => c.includes("list-comments"))).toHaveLength(0);
    expect(calls.filter((c) => c.includes("get-files"))).toHaveLength(0);
  });

  it("--dry-run 一条写动作都不发", async () => {
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const lines: Array<string> = [];
    const r = await ensureOnDemandLogs({
      dryRun: true,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 10_000,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
    });
    expect(r.source).toBe("dry-run");
    expect(calls.some((c) => c.includes("start-build"))).toBe(false);
    expect(lines.join("\n")).toContain("--dry-run 计划");
  });
});

/**
 * ⑥ 命中判据带「这一跑的身份」（ISSUE #6091）。
 *
 * 现场：触发发出不到 20s 就「站内回读命中」，命中的是**别人 PR** 上那条
 * `scope=all` relay（marker 里 `sha=` 是空串），而这一跑的 GA run 根本没跑完。
 * 根因是命中只比「附件路径与基线不同」—— 换任何一条别的 relay 都会命中。
 */
describe("⑥ 命中判据要认得出「这一跑」（ISSUE #6091）", () => {
  const WANT = "a".repeat(40);

  it("`sha=` 空串的 relay 一律不认（说不出属于哪一笔的日志不能拿来归因当前失败）", () => {
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "all", sha: "" },
        {
          baselineAssetPath: null,
          targetSha: null,
        },
      ),
    ).toBe(false);
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "all", sha: "" },
        {
          baselineAssetPath: null,
          targetSha: WANT,
        },
      ),
    ).toBe(false);
  });

  it("判红档（scope 缺省 / failed）不冒充按需档", () => {
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", sha: WANT },
        {
          baselineAssetPath: null,
          targetSha: WANT,
        },
      ),
    ).toBe(false);
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "failed", sha: WANT },
        {
          baselineAssetPath: null,
          targetSha: WANT,
        },
      ),
    ).toBe(false);
  });

  it("有目标 sha ⇒ 必须与它一致（短 sha 比前缀）；不一致不认", () => {
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "all", sha: WANT },
        {
          baselineAssetPath: null,
          targetSha: WANT.slice(0, 8),
        },
      ),
    ).toBe(true);
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "all", sha: "b".repeat(40) },
        {
          baselineAssetPath: null,
          targetSha: WANT,
        },
      ),
    ).toBe(false);
  });

  it("与基线同一份附件不算新落地（重跑同一眼不许报「已落地」）", () => {
    expect(
      isOnDemandHit(
        { assetPath: "u/k/x.b64", run: "1", scope: "all", sha: WANT },
        {
          baselineAssetPath: "u/k/x.b64",
          targetSha: WANT,
        },
      ),
    ).toBe(false);
  });

  it("整链：派发后落地的仍是别人那条空 sha 的 relay ⇒ 念「没有新 relay 落地」，不读成命中", async () => {
    const OLD = "u/key/old.b64";
    /* 基线 = 别人那条 `scope=all` 空 sha relay；第二眼仍只有它 —— 这正是 #6091 的现场。 */
    const { run } = fakeRun({
      attachment: "== run 47507367101 / job「static-gates」（success）==\nref: 019ce61e\n",
      comments: () => [{ body: markerBody(OLD, "all", ""), id: "2" }],
    });
    const lines: Array<string> = [];
    const r = await awaitOnDemandRelay({
      baselineAssetPath: null,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 3,
      now: () => Date.now() + 10,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
      targetSha: WANT,
    });
    expect(r.ok).toBe(false);
    expect(r.relay).toBeNull();
    const text = lines.join("\n");
    expect(text).not.toContain("站内回读命中");
    expect(text).toContain("sha 是空串");
    expect(text).toContain("派发后没有新 relay 落地");
    /* 只说「没落地」，不许冒出「已落地」那种把没发生的事念成发生的措辞。 */
    expect(text).not.toContain("按需全量日志已落地");
  });

  it("整链：带目标 sha 的那条落地才算命中（这一跑的身份逐字对上）", async () => {
    const NEW = "u/key/new.b64";
    let eyes = 0;
    const { run } = fakeRun({
      attachment: "== run 4242 / job「lint」（success）==\nall green\n",
      comments: () => {
        eyes += 1;
        return eyes >= 2 ? [{ body: markerBody(NEW, "all", WANT), id: "2" }] : [];
      },
    });
    const lines: Array<string> = [];
    const r = await ensureOnDemandLogs({
      dryRun: false,
      intervalMs: 1,
      log: (l) => lines.push(l),
      maxMs: 10_000,
      pr: PR,
      run,
      sleep: () => Promise.resolve(),
      slug: SLUG,
      targetSha: WANT,
    });
    expect(r.source).toBe("on-demand");
    expect(r.relay?.meta.sha).toBe(WANT);
    expect(lines.join("\n")).toContain(`sha ${WANT.slice(0, 8)}`);
  });

  /* ── ISSUE #6138：目标 sha 的**取数**在派发链上，不在调用方手里 ────────────
   * 现场：`--gh-logs pr:6137` 派发时不带 `GA_LOG_MERGE_SHA`（调用方只有本地 HEAD），
   * GA 侧 marker 写成 `sha=` 空串，读者侧（#6091「空 sha 一律不认」）等满预算后失败。
   * 修法：派发链自己按 PR 号取**预合并 sha** —— 取数口是那条 `pull_request` build 绑的
   * sha（ISSUE #6660 起只剩这一跳；`data.head.sha` 是源分支头，已退出）。 */

  it("没有目标 sha 时自己取那条 `pull_request` build 的 sha（预合并 sha）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const got = resolveOnDemandTargetSha({ log: (l) => lines.push(l), pr: PR, run, slug: SLUG });
    expect(got).toBe(PR_MERGE_SHA);
    /* ISSUE #6660：这条链**不再打** `get-pull` —— 那个 `data.head.sha` 是源分支头。 */
    expect(calls.some((c) => c.includes("get-pull"))).toBe(false);
    expect(
      calls.some((c) => c.includes("get-build-logs") && c.includes("--event pull_request")),
    ).toBe(true);
    /* 取到了就不许念「认不出」那一行 —— 那一行只在真取不到时出现。 */
    expect(lines.join("\n")).not.toContain("不会归属任何一笔");
  });

  it("整链：不带 targetSha 也照样把预合并 sha 送进 --env（#6138 的正题）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.targetSha).toBe(PR_MERGE_SHA);
    const build = calls.find((c) => c.includes("start-build")) ?? "";
    expect(build).toContain(`GA_LOG_MERGE_SHA=${PR_MERGE_SHA}`);
    expect(lines.join("\n")).toContain(`带的目标提交：${PR_MERGE_SHA.slice(0, 8)}`);
  });

  it("取不到那条 `pull_request` build ⇒ 照旧发起但念「这条日志不会归属任何一笔」（不许静默）", () => {
    const lines: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): ExecResult => {
      const key = args.join(" ");
      /* 取数口只有一个：那条 build 读不到（平台 500）就是「带不出来」。 */
      if (key.includes("get-build-logs")) {
        return { error: null, stderr: "", stdout: "status: 500\n{}", status: 0 };
      }
      if (key.includes("get-pull")) {
        return { error: null, stderr: "", stdout: "status: 500\n{}", status: 0 };
      }
      if (key.includes("start-build")) {
        return {
          error: null,
          stderr: "",
          stdout: envelope({ sn: "cnb-test-1k79abc" }),
          status: 0,
        };
      }
      return { error: null, stderr: "", stdout: envelope([]), status: 0 };
    };
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    const text = lines.join("\n");
    expect(r.targetSha).toBeNull();
    expect(text).toContain("带不出来");
    expect(text).toContain("不会归属任何一笔");
    /* 照旧发起：缺 sha 不是「不发起」的理由 —— 日志正文照样搬得回来。 */
    expect(text).toContain("按需触发已派发");
  });

  it("PR 详情给什么都不影响：认的只是那条 `pull_request` build 的 sha（#6660）", () => {
    const lines: Array<string> = [];
    const { calls, run: inner } = fakeRun({
      attachment: "",
      comments: () => [],
      /* `get-pull` 给一份**读不出 head.sha** 的详情：过去这一格会因此退到第二跳，
       * 今天它压根不参与 —— 取数只看 build。 */
      pull: { number: PR },
    });
    const MERGE = "d".repeat(40);
    const run = (cmd: string, args: Array<string>): ExecResult => {
      if (args.join(" ").includes("get-build-logs")) {
        calls.push(args.join(" "));
        return {
          error: null,
          stderr: "",
          stdout: envelope([
            { event: "pull_request", number: PR, sha: MERGE },
            { event: "pull_request", number: PR - 1, sha: "e".repeat(40) },
          ]),
          status: 0,
        };
      }
      return inner(cmd, args);
    };
    const got = resolveOnDemandTargetSha({ log: (l) => lines.push(l), pr: PR, run, slug: SLUG });
    expect(got).toBe(MERGE);
    expect(calls.some((c) => c.includes("get-build-logs"))).toBe(true);
    expect(lines.join("\n")).not.toContain("带不出来");
  });

  /* ISSUE #6499 现场：这一跳的两处形状都错了，而两处都不会自己出声。
   *
   *   · 命令名写的是 `list-builds` —— `cnb build --help` 的 12 条里根本没有它
   *     （现名 `get-build-logs`），于是恒回「未知命令」；用例里那份假执行者按同一个
   *     错名字造应答，所以单测一路绿；
   *   · 应答信封是 `{data:{data:[…]}}`（`get-build-logs` 实测就是这个形状），
   *     而这里按 `Array.isArray(got.json.data)` 读 —— 即使命令名改对了也照样 `null`。
   *
   * 两处合起来的后果不是「这一次取不到」，而是**兜底整条不存在**：`get-pull` 的
   * `head.sha` 读出来是源分支头（同树不同 sha）时，认领就再也退不到预合并 sha，
   * `--gh-logs pr:<号>` 恒念「没有目标 sha 那一笔」，日志一条都到不了读者手里。 */
  it("兜底那一跳认的是 `get-build-logs` 与它套一层的信封（#6499 现场）", () => {
    const MERGE = "f".repeat(40);
    const calls: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): ExecResult => {
      calls.push(args.join(" "));
      if (args.includes("get-build-logs")) {
        return {
          error: null,
          status: 0,
          stderr: "",
          /* 实测形状：`data` 不是数组，列表在 `data.data` 里（`asArray()` 收的就是它）。 */
          /* 实测形状：`data` 不是数组，列表在 `data.data` 里（`asArray()` 收的就是它）。
           * 行内带 `eventUrl` 而非 `number`：平台回话里没有 PR 号字段，归属只认这一枚
           * （ISSUE #6790 —— 只认 `number` 会让本跳恒退到「最新一条」，把别人的 sha 认过来）。 */
          stdout: envelope({
            data: [
              {
                event: "pull_request",
                eventUrl: `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`,
                sha: MERGE,
              },
            ],
            hasMore: false,
          }),
        };
      }
      return { error: null, status: 0, stderr: "", stdout: envelope({}) };
    };
    const lines: Array<string> = [];
    expect(resolveOnDemandTargetSha({ log: (l) => lines.push(l), pr: PR, run, slug: SLUG })).toBe(
      MERGE,
    );
    /* 命令名本身也要钉住：写回 `list-builds` 时这一条当场红。 */
    expect(calls.some((c) => c.startsWith("build get-build-logs"))).toBe(true);
    expect(calls.some((c) => c.includes("list-builds"))).toBe(false);
  });

  /* 回归钉（ISSUE #6790 的主案发现场）：列表**不空**、但没有一条属于本 PR。旧实现在这里
   * 退到「取最新一条」，于是并发时把别人的预合并 sha 当成本单目标。 */
  it("列表里只有别人的 build ⇒ 不猜", () => {
    const run = (_cmd: string, args: Array<string>): ExecResult => ({
      error: null,
      status: 0,
      stderr: "",
      stdout: args.includes("get-build-logs")
        ? envelope({
            data: [
              {
                event: "pull_request",
                eventUrl: `https://cnb.cool/${SLUG}/-/pulls/9999`,
                sha: "e".repeat(40),
              },
            ],
            hasMore: false,
          })
        : envelope({}),
    });
    const lines: Array<string> = [];
    expect(
      resolveOnDemandTargetSha({ log: (l) => lines.push(l), pr: PR, run, slug: SLUG }),
    ).toBeNull();
  });

  it("那条 build 里没有本 PR 的 sha（列表空）⇒ 不猜", () => {
    const lines: Array<string> = [];
    const base = fakeRun({ attachment: "", comments: () => [], prBuilds: [] });
    const run = (cmd: string, args: Array<string>): ExecResult =>
      args.join(" ").includes("get-build-logs")
        ? { error: null, stderr: "", stdout: envelope([]), status: 0 }
        : base.run(cmd, args);
    expect(
      resolveOnDemandTargetSha({ log: (l) => lines.push(l), pr: PR, run, slug: SLUG }),
    ).toBeNull();
    expect(lines.join("\n")).toContain("带不出来");
  });

  it("显式点名的 sha 优先于平台取数（`sha:` 形态说了算，也不再打一次 get-pull）", () => {
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const lines: Array<string> = [];
    const got = pickOnDemandTargetSha({
      explicitSha: "b".repeat(40),
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(got).toBe("b".repeat(40));
    expect(calls.some((c) => c.includes("get-pull"))).toBe(false);
  });

  it("dry-run 也读出真会发出去的那一枚（只读，不写）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({ attachment: "", comments: () => [] });
    const r = triggerOnDemandLogs({
      dryRun: true,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.targetSha).toBe(PR_MERGE_SHA);
    expect(lines.join("\n")).toContain(`GA_LOG_MERGE_SHA=${PR_MERGE_SHA}`);
    expect(calls.some((c) => c.includes("start-build"))).toBe(false);
  });

  it("触发这一跳把目标 sha 带进 --env（GA 侧 marker 才写得出生份）", () => {
    const args = onDemandTriggerArgs(SLUG, PR, WANT);
    expect(args).toContain(`GA_LOG_MERGE_SHA=${WANT}`);
    /* 认不出的 sha 不带：带一个认不出的串进 marker，等于给自己造一条恒不命中的日志。 */
    expect(onDemandTriggerArgs(SLUG, PR, "zzz")).not.toContain("GA_LOG_MERGE_SHA=zzz");
    expect(
      onDemandTriggerArgs(SLUG, PR, "zzz").some((a) => a.startsWith("GA_LOG_MERGE_SHA=")),
    ).toBe(false);
    expect(onDemandTriggerArgs(SLUG, PR).some((a) => a.startsWith("GA_LOG_MERGE_SHA="))).toBe(
      false,
    );
  });
});

/**
 * ISSUE #6520：一轮里连发四条同 sha 的 `#manual` run。
 *
 * #6497 只修了展示面（run 标题带上 `PR #<号>` 与标题），而「一组同形 run 彼此无关」这件事
 * 还在：派发跳从来没问过「这一轮是不是已经有人在搬」。这一组钉的是**派发那一跳**的去重判据
 * （不是 workflow 内的 `concurrency` —— 那是硬砍，会把另一条真该跑的一起砍掉）。
 */
describe("⑤ 派发去重：同一轮已经有人在搬就不另起一条（ISSUE #6520）", () => {
  /** 平台 `get-build-logs --event api_trigger_ga_logs` 一行（只给判据要的那三枚）。 */
  const row = (sn: string, status: string, eventUrl: string) => ({ eventUrl, sn, status });

  it("eventUrl 逐字认号：PR 号 / issue 号共用一套编号，不许按子串命中", () => {
    expect(
      matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}#pipeline-1`, PR, null),
    ).toBe(true);
    expect(matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}?a=1`, PR, null)).toBe(true);
    expect(matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}0`, PR, null)).toBe(false);
    expect(matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}1`, PR, null)).toBe(false);
    /* 空地址认不出任何东西（「地址缺席」不是「命中本 PR」）。 */
    expect(matchesOnDemandRun("", PR, null)).toBe(false);
    /* 给了目标 sha 就要它在地址里；地址里没有 sha 时**不因此否掉**（老形态 entry）。 */
    const want = PR_MERGE_SHA;
    expect(
      matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}?merge_sha=${want}`, PR, want),
    ).toBe(true);
    /* 「地址里没有 sha」那一支**不因此否掉**：平台的 entry 不一定带 `merge_sha`，
     * 否掉的话正在跑的那一条永远认不出来。与「地址里带着**别的** sha」（下面那条）
     * 是两件事 —— 后者才是明确的「不是这一笔」。 */
    expect(matchesOnDemandRun(`https://cnb.cool/x/-/pulls/${String(PR)}`, PR, want)).toBe(true);
    expect(
      matchesOnDemandRun(
        `https://cnb.cool/x/-/pulls/${String(PR)}?merge_sha=${"b".repeat(40)}`,
        PR,
        want,
      ),
    ).toBe(false);
  });

  it("有没落终态的同类跑 ⇒ 复用，不再 start-build（并念出凭什么复用）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({
      attachment: "",
      comments: () => [],
      builds: [
        row("cnb-live-1", "pending", `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`),
        row("cnb-done-1", "success", `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`),
      ],
    });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    expect(r.reused).toBe(true);
    expect(r.sn).toBe("cnb-live-1");
    /* **一次写动作都没发** —— 这是本单的正题。 */
    expect(calls.some((c) => c.includes("start-build"))).toBe(false);
    const text = lines.join("\n");
    expect(text).toContain("按需派发去重");
    expect(text).toContain("cnb-live-1");
    expect(text).toContain("不另起一条");
    /* 已落终态的那一条不算「有人在搬」（否则一次搬运完就再也派不出去了）。 */
    expect(text).not.toContain("cnb-done-1");
  });

  it("在跑的是**别的 PR** ⇒ 照旧派发（去重只认本 PR 本 sha）", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({
      attachment: "",
      comments: () => [],
      builds: [row("cnb-other-1", "pending", `https://cnb.cool/${SLUG}/-/pulls/${String(PR + 1)}`)],
    });
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.ok).toBe(true);
    expect(r.reused).toBe(false);
    expect(r.sn).toBe("cnb-test-1k79abc");
    expect(calls.some((c) => c.includes("start-build"))).toBe(true);
    expect(lines.join("\n")).not.toContain("按需派发去重");
  });

  it("读不到构建列表 ⇒ 照旧派发，并明说「读不到 ≠ 没有在跑的」", () => {
    const lines: Array<string> = [];
    const run = (_cmd: string, args: Array<string>): ExecResult => {
      const key = args.join(" ");
      if (key.includes("get-build-logs")) {
        return { error: null, status: 1, stderr: "403 Forbidden", stdout: "" };
      }
      if (key.includes("start-build")) {
        return { error: null, stderr: "", stdout: envelope({ sn: "cnb-test-1k79abc" }), status: 0 };
      }
      return {
        error: null,
        stderr: "",
        stdout: envelope({ head: { sha: PR_MERGE_SHA }, number: PR }),
        status: 0,
      };
    };
    const r = triggerOnDemandLogs({
      dryRun: false,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.reused).toBe(false);
    expect(r.sn).toBe("cnb-test-1k79abc");
    expect(lines.join("\n")).toContain("读不到 ≠ 没有在跑的");
  });

  it("findInFlightOnDemand：只有「没落终态 + 本 PR」同时成立才算复用", () => {
    const ok = (builds: Array<unknown>) => {
      const { run } = fakeRun({ attachment: "", builds, comments: () => [] });
      return findInFlightOnDemand({
        log: () => undefined,
        pr: PR,
        run,
        slug: SLUG,
        targetSha: null,
      });
    };
    expect(ok([])).toEqual({ reuse: false, sn: null, status: "" });
    expect(
      ok([row("cnb-live-1", "pending", `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`)]),
    ).toEqual({ reuse: true, sn: "cnb-live-1", status: "pending" });
    /* 终态词表里的都不算「有人在搬」。 */
    for (const status of ["success", "error", "cancel", "skipped"]) {
      expect(
        ok([row("cnb-x-1", status, `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`)]).reuse,
      ).toBe(false);
    }
    /* `status` 是空 ⇒ 判不出它还在不在跑，按「不确定」处理（不拿它当「有人在搬」拦下一次派发）。 */
    expect(ok([row("cnb-x-1", "", `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`)]).reuse).toBe(
      false,
    );
    /* 翻不满也就是翻不满：有界扫，行数就是这一读的面。 */
    expect(ON_DEMAND_LIST_PAGE_SIZE).toBeGreaterThan(0);
  });

  it("复用那一段必念出「凭什么复用」与「要重发怎么走」（静默复用与静默重复一样坏）", () => {
    const lines = reuseReadoutLines({
      pr: PR,
      sn: null,
      status: "pending",
      targetSha: PR_MERGE_SHA,
    });
    expect(lines.join("\n")).toContain("(平台没给 sn)");
    expect(lines.join("\n")).toContain("本跳一次写动作都没发");
    expect(lines.join("\n")).toContain("--gh-logs sha:");
  });

  it("dry-run 也走同一条判据：去重命中的计划里不许出现 start-build", () => {
    const lines: Array<string> = [];
    const { calls, run } = fakeRun({
      attachment: "",
      comments: () => [],
      builds: [row("cnb-live-1", "pending", `https://cnb.cool/${SLUG}/-/pulls/${String(PR)}`)],
    });
    const r = triggerOnDemandLogs({
      dryRun: true,
      log: (l) => lines.push(l),
      pr: PR,
      run,
      slug: SLUG,
    });
    expect(r.reused).toBe(true);
    expect(lines.join("\n")).not.toContain("--dry-run 计划：cnb build start-build");
    expect(calls.some((c) => c.includes("start-build"))).toBe(false);
  });
});
