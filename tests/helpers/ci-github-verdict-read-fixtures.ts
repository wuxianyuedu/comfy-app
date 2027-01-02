/** `ci-github-verdict-read.mjs` 用例的共享夹具：假条目构造、应答体、注入面 collect 器（`harness`）。
 *
 * 从用例文件里搬到 helpers 是因为 `tests/ci-github-verdict-read.test.ts` 的基线已超推荐规模，
 * 行数棘轮不许再涨（规范 §12.6 R5）—— 拆出「假件 + 量具」这一层，用例侧只留断言。
 * 语义一字未改：假 fetch 按 URL 分流两条路径，时钟只被 `sleep` 推进。 */
export const TOKEN = "gh-token-secret-value";
/** 假条目里那笔目标 sha（认领键与 display_title 的锚点）。 */
export const SHA = "26a3c3ed06deb679974200d68005ff583178d63f";
export const REPO = "wuxianyuedu/comfy-app";

/** 假条目标题里的 PR 号（`display_title` 的原形：run-name 里带它）。 */
const PR_IID = "2649";

export const okEnv = {
  GITHUB_MIRROR_TOKEN: TOKEN,
  CNB_PULL_REQUEST_IID: PR_IID,
};

/** 假条目（workflow run / check-run 的判定最小面同构；`display_title` 是主路径
 *  认领本跑的锚点 —— pr-gate.yml 的 run-name 把 payload 的 head_sha 写进标题）。 */
export const run = (name: string, status: string, conclusion: string | null = null) => ({
  conclusion,
  display_title: `PR #${PR_IID} · ${SHA}`,
  name,
  status,
});

/** 主路径假 200 回话体（runs API）。 */
export const runsBodyOf = (runs: Array<unknown>) =>
  JSON.stringify({ total_count: runs.length, workflow_runs: runs });

/** 兜底路径假 200 回话体（check-runs API）。 */
export const checksBodyOf = (runs: Array<unknown>) =>
  JSON.stringify({ check_runs: runs, total_count: runs.length });

export const ALL_GREEN = [
  run("static-gates", "completed", "success"),
  run("heavy-gates", "completed", "neutral"),
  run("affected-tests", "completed", "skipped"),
];

/** `runGit` 假件：`rev-parse` 回目标 sha，其余一律成功空串。 */
export const gitOk = (args: Array<string>) => {
  if (args[0] === "rev-parse") {
    return { code: 0, stdout: `${SHA}\n`, stderr: "" };
  }
  return { code: 0, stdout: "", stderr: "" };
};

/* ── 结构判定的假件：默认给「三件正证据都在」的合形态 ────────────────────
 * 零条 run 的用例都会先走一次结构判定；默认合形态让老用例保持「判不出 ⇒ 短窗口」
 * 那一形，只有显式编排 `chainSteps` 的用例才落进「结构上不会有 run」。 */
export const WORKFLOW_PATH = ".github/workflows/pr-gate.yml";

export const PR_GATE_WORKFLOW = [
  "name: pr-gate",
  "on:",
  "  repository_dispatch:",
  "    types: [pr-gate]",
  "jobs:",
  "  gate:",
  "    runs-on: ubuntu-latest",
].join("\n");

export const repoBodyOf = (defaultBranch = "main") =>
  JSON.stringify({ default_branch: defaultBranch });

export const workflowsBodyOf = (state = "active") =>
  JSON.stringify({
    total_count: 1,
    workflows: [{ id: 1, name: "pr-gate", path: WORKFLOW_PATH, state }],
  });

export const workflowFileBodyOf = (text = PR_GATE_WORKFLOW) =>
  JSON.stringify({
    content: Buffer.from(text, "utf8").toString("base64"),
    encoding: "base64",
    path: WORKFLOW_PATH,
  });

/** `harness` 的编排入参：`runsSteps` / `checksSteps` 按各自路径的调用次序出假回话/假异常，耗尽后落各自的 `fallback`。 */
export type HarnessOpts = {
  /** 结构判定三跳的编排次序：仓库身份 → workflow 清单 → workflow 文件。 */
  chainSteps?: Array<Response | Error>;
  checksFallback?: Response | (() => Response);
  checksSteps?: Array<Response | Error>;
  /** 上游派发形状那份落盘：缺省 = 读不到，退回「自己猜」的老行为。 */
  dispatchState?: { dispatched: boolean; reason: string; sha?: string } | null;
  env?: Record<string, string | undefined>;
  nowStep?: number;
  runsFallback?: Response | (() => Response);
  runsSteps?: Array<Response | Error>;
};

/**
 * 收口假件与量具（fetch / git / sleep / now 全是假件，一次真网络、一次真墙钟都不付）。
 *
 * 时钟只被 `sleep` 推进（真实轮次各 30s），`now()` 是**纯读**。`nowStep` 只给「预算耗尽」那几条用 ——
 * 它们一轮就到点，不陪跑 90 轮。⚠️ 缺省**不**给大步长：`now()` 一轮被问两次（算 deadline 一次、
 * 循环尾一次），步长挂在读上就成了「跳一次睡一轮」的错拍，主路径三跳就到点。
 */
export function harness(opts: HarnessOpts = {}) {
  const calls: Array<string> = [];
  const heard: Array<string> = [];
  const sleeps: Array<number> = [];
  const chainSteps = opts.chainSteps ? [...opts.chainSteps] : null;
  const runsSteps = opts.runsSteps ? [...opts.runsSteps] : null;
  const checksSteps = opts.checksSteps ? [...opts.checksSteps] : null;
  const nowStep = opts.nowStep ?? 0;
  let clock = 0;
  const fetchImpl: typeof fetch = (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const isRuns = url.includes("/actions/runs");
    const isChecks = url.includes("/check-runs");
    const isWorkflows = url.includes("/actions/workflows");
    const isContents = url.includes("/contents/");
    const isChain = isWorkflows || isContents || (!isRuns && !isChecks);
    const head = (isChain ? chainSteps : isRuns ? runsSteps : checksSteps)?.shift();
    if (head instanceof Error) {
      return Promise.reject(head);
    }
    if (head) {
      return Promise.resolve(head);
    }
    if (isChain) {
      /* 默认合形态：仓库可查、pr-gate active、默认分支上的文件仍监听 repository_dispatch。 */
      if (isWorkflows) {
        return Promise.resolve(new Response(workflowsBodyOf(), { status: 200 }));
      }
      if (isContents) {
        return Promise.resolve(new Response(workflowFileBodyOf(), { status: 200 }));
      }
      return Promise.resolve(new Response(repoBodyOf(), { status: 200 }));
    }
    /* 缺省形态：两条路径都读通、都读到 0 条（＝ GitHub 侧还没起跑）。**不**把兜底
     * 默认成 200 全绿 —— 那会让每条老用例都被「兜底兜住了」掩盖掉真实的轮询形状。 */
    /* fallback 每次**新造**一份：`Response` 的 body 只能读一次，复用同一个对象
     * 会在第二轮抛「Body has already been read」而被误诊成 egress 故障 ——
     * 「读到 0 条 ⇒ 继续轮询」这条语义恰恰要靠第二轮及以后才测得出。 */
    const fresh = () =>
      isRuns
        ? new Response(runsBodyOf([]), { status: 200 })
        : new Response(checksBodyOf([]), { status: 200 });
    const pick = (fallback: Response | (() => Response) | undefined) =>
      fallback === undefined ? null : typeof fallback === "function" ? fallback() : fallback;
    return Promise.resolve(pick(isRuns ? opts.runsFallback : opts.checksFallback) ?? fresh());
  };
  const io = {
    env: opts.env ?? okEnv,
    fetchImpl,
    log: (line: string) => heard.push(line),
    readFile: (file: string, encoding: "utf8") => {
      if (file.includes("mirror-dispatch.json") && opts.dispatchState) {
        return JSON.stringify(opts.dispatchState);
      }
      throw new Error(`ENOENT: ${file}（${encoding}）`);
    },
    root: "/repo",
    now: () => {
      const t = clock;
      clock += nowStep;
      return t;
    },
    runGit: gitOk,
    sleep: (ms: number) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
  };
  return { calls, heard, io, sleeps };
}
