/**
 * `ci-ga-daily-failure-issue` 测试族的共享夹具：假 fetch、最小应答形状、环境变量与日志收集器。
 * 从 `tests/ci-ga-daily-failure-issue.test.ts` 拆出，供该测试与每日红单首格简报测试复用，避免行数棘轮撞限。
 */
/** 请求的 init 只用到 `method` / `body`（其余头由实现自己加，用例不判它们）。 */
export type Init = { body?: string; method?: string };

/** 假 fetch —— 与 `FetchLike` 同形：给 URL 与 init，回一个「够用的应答」。 */
export type FetchLike = (url: string, init?: Init) => Promise<ResponseLike>;

/** 应答只给实现真会读的四个面：`ok` / `status` / `headers.get` / `text()`。 */
export type ResponseLike = {
  headers: { get: (name: string) => string | null };
  json: () => Promise<unknown>;
  ok: boolean;
  status: number;
  text: () => Promise<string>;
};

/**
 * 一次应答的最小形状。`cnbCall` / `ghGet` 读的是 `res.text()` 再自行 `JSON.parse`
 * （它们要据正文判断失败类别），所以三种读法都要给：少一种就会落进「读不到」分支，
 * 用例会以为实现没写。
 */
export function res(
  status: number,
  json: unknown,
  headers: Record<string, string> = {},
): ResponseLike {
  const text = json === null ? "" : JSON.stringify(json);
  return {
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: () => Promise.resolve(json),
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
  };
}

/**
 * 读一份 JSON 正文里本文件关心的字符串字段（`title` / `priority` / `body`）。
 * 刻意不做类型断言：`JSON.parse` 给的是 any，逐字段按 `typeof` 收窄就没有 any 往外流。
 */
export function readFields(
  raw: string | undefined,
  keys: Array<string>,
): Record<string, string | undefined> {
  const parsed: unknown = JSON.parse(raw ?? "{}");
  const out: Record<string, string | undefined> = {};
  if (typeof parsed !== "object" || parsed === null) {
    return out;
  }
  for (const key of keys) {
    const value: unknown = Reflect.get(parsed, key);
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return out;
}

export const RUN_ID = "1234567890";
export const SHA = "abcdef0123456789";
export const GH_REPO = "wuxianyuedu/comfy-app";
export const SLUG = "moon-read/comfy-app-t3";

/** jobs API 的应答：只给结论，不给日志（脚本也不读日志）。 */
export function jobsJson(steps: Array<{ conclusion: string; name: string; status?: string }>) {
  return { jobs: [{ steps }] };
}

/**
 * 一路假 fetch：`gh` 是 GitHub 侧的全部应答，`cnb` 是 CNB 侧的。
 * 记下每一次调用，用例据此判「零写入」。
 */
export function fakeFetch(opts: {
  cnb?: (method: string, path: string, init: Init) => ResponseLike;
  gh?: (path: string) => ResponseLike;
}) {
  const calls: Array<string> = [];
  const ghFetch: FetchLike = (url) => {
    const path = new URL(url).pathname;
    calls.push(`GH ${path}`);
    const answer = opts.gh;
    return Promise.resolve(answer ? answer(path) : res(500, { message: "no gh handler" }));
  };
  const cnbFetch: FetchLike = (url, init) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const parsed = new URL(url);
    const path = parsed.pathname + parsed.search;
    calls.push(`CNB ${method} ${path}`);
    const answer = opts.cnb;
    return Promise.resolve(
      answer ? answer(method, path, init ?? {}) : res(500, { message: "no cnb handler" }),
    );
  };
  return { calls, ghFetch, cnbFetch };
}

/** 正常 CNB 侧：标签已在、无旧单、建单号从 3435 起、贴标签与回读都通。 */
export function cnbHappy() {
  let created = 0;
  return (method: string, path: string): ResponseLike => {
    if (method === "GET" && path.startsWith(`/${SLUG}/-/labels`)) {
      return res(200, [{ name: "提单人:ci-ga-daily" }]);
    }
    if (method === "GET" && path.startsWith(`/${SLUG}/-/issues`)) {
      return res(200, []);
    }
    if (method === "POST" && path === `/${SLUG}/-/issues`) {
      created += 1;
      return res(201, { number: 3435 + created });
    }
    if (method === "POST" && path.endsWith("/labels")) {
      return res(200, { ok: true });
    }
    if (method === "POST" && path.endsWith("/comments")) {
      return res(200, { id: 1 });
    }
    return res(404, { message: `unexpected ${method} ${path}` });
  };
}

export function env(extra: Record<string, string> = {}) {
  return {
    GITHUB_TOKEN: "ghs_fake",
    CNB_ISSUE_TOKEN: "cnb_fake",
    GITHUB_REPOSITORY: GH_REPO,
    GITHUB_RUN_ID: RUN_ID,
    GITHUB_SHA: SHA,
    CNB_REPO_SLUG: SLUG,
    ...extra,
  };
}

export function logs() {
  const lines: Array<string> = [];
  return { lines, log: (s: string) => lines.push(s) };
}

/** Playwright 失败现场样本：噪声在前（git 分支、drizzle DDL 列名）、断言块在尾。 */
export const GA_7402_LOG = [
  "2026-12-24T22:09:57.1640701Z  * [new branch]          fix/2588-quality-gate-fail -> origin/fix/2588-quality-gate-fail",
  "2026-12-24T22:10:11.9424615Z \t`error` text,",
  "2026-12-24T22:12:01.4843733Z ##[group]Run node scripts/e2e/e2e-run.mjs",
  "2026-12-24T22:12:01.4844047Z node scripts/e2e/e2e-run.mjs",
  "2026-12-24T22:12:01.4872557Z env:",
  "2026-12-24T22:12:01.4872737Z   SKIP_ENV_VALIDATION: 1",
  "2026-12-24T22:12:01.4875412Z ##[endgroup]",
  ...Array.from(
    { length: 30 },
    (_, i) => `2026-12-24T22:12:30.0000000Z [e2e-run] 准备输出 ${String(i)}`,
  ),
  "2026-12-24T22:13:41.8422320Z   1) [chromium] › e2e/console-preset-layout.spec.ts:27:3 › 控制台 · 常用命令分组头排布 @critical › 组头不被挤成竖线：宽度接近侧栏、高度在两行以内 ",
  "2026-12-24T22:13:41.8423029Z     Error: 第 1 个组头高 84.5px —— 文字多半在按字竖排",
  "2026-12-24T22:13:41.8423349Z     expect(received).toBeLessThan(expected)",
  "2026-12-24T22:13:41.8423785Z     Expected: < 80",
  "2026-12-24T22:13:41.8424036Z     Received:   84.5",
  "2026-12-24T22:13:41.8426711Z         at /home/runner/work/comfy-app/comfy-app/e2e/console-preset-layout.spec.ts:49:74",
  "2026-12-24T22:13:41.8442369Z   1 failed",
  "2026-12-24T22:13:41.8531988Z [e2e-run] ✗ 全量 e2e 未通过（退出码 1）—— **不记账**：",
  "2026-12-24T22:13:41.8618204Z ##[error]Process completed with exit code 1.",
  '2026-12-24T22:13:41.8662613Z ##[group]Run echo "== dmesg 的 OOM / killed 行 =="',
  "2026-12-24T22:13:41.8694841Z ##[endgroup]",
].join("\n");

/**
 * 超时现场样本：前序构建 step 带裸文件清单 / chunk gzip 噪声；失败 step 只留下
 * Playwright 的 ✘ 失败结果行（带重试）与最后一条超时 `##[error]`，没有断言明细块。
 */
export const GA_TIMEOUT_LOG = [
  "2026-12-26T21:04:11.0707623Z ##[group]Run pnpm build",
  "2026-12-26T21:04:11.0712600Z     ./src/server/film/workshop-compose.ts",
  "2026-12-26T21:04:11.0713000Z     ./src/server/api/workshop-compose-runner.ts",
  "2026-12-26T21:04:18.9352125Z   · 395ejfovnjoaq.js（gzip 225.1 KB）",
  "2026-12-26T21:04:18.9352414Z   · 2rbx1g98hf-sb.js（gzip 118.9 KB）",
  "2026-12-26T21:06:00.0000000Z ##[endgroup]",
  "2026-12-26T21:06:01.0000000Z ##[group]Run node scripts/e2e/e2e-run.mjs",
  "2026-12-26T21:06:01.0001000Z node scripts/e2e/e2e-run.mjs",
  "2026-12-26T21:06:01.0002000Z shell: /usr/bin/bash -e {0}",
  "2026-12-26T21:06:01.0003000Z   SKIP_ENV_VALIDATION: 1",
  "2026-12-26T21:06:01.0004000Z ##[endgroup]",
  "2026-12-26T21:06:34.0000000Z [e2e-run] 全量 e2e（Playwright） → playwright test",
  "2026-12-26T21:06:40.0000000Z   ✘   2 [chromium] › e2e/a11y-pages.spec.ts:53:3 › 页面级 a11y 审计 @a11y-pages › 关键页面 + 弹窗打开态的 serious/critical 违规与台账一致 (8.6s)",
  "2026-12-26T21:06:49.0000000Z   ✘   3 [chromium] › e2e/a11y-pages.spec.ts:53:3 › 页面级 a11y 审计 @a11y-pages › 关键页面 + 弹窗打开态的 serious/critical 违规与台账一致 (retry #1) (9.5s)",
  "2026-12-26T21:06:58.0000000Z   ✘   4 [chromium] › e2e/a11y-pages.spec.ts:53:3 › 页面级 a11y 审计 @a11y-pages › 关键页面 + 弹窗打开态的 serious/critical 违规与台账一致 (retry #2) (8.4s)",
  "2026-12-26T21:07:00.0000000Z   ✓  10 [chromium] › e2e/main-journey.spec.ts:186:3 › 主链路：建项目 → 出图 @critical › @critical 走完建项目、出图，且断言的是链路产物 (811ms)",
  "2026-12-26T21:07:10.0000000Z   ✘   5 [chromium] › e2e/appearance-steps.spec.ts:33:3 › 外观两档 @critical › 圆角改档会真的传导到卡片与按钮，且刷新后仍在 (1.0m)",
  "2026-12-26T21:08:20.0000000Z   ✘   6 [chromium] › e2e/console-preset-layout.spec.ts:27:3 › 控制台 · 常用命令分组头排布 @critical › 组头不被挤成竖线：宽度接近侧栏、高度不失控 (5.2s)",
  "2026-12-26T21:08:30.0000000Z   ✘   7 [chromium] › e2e/critical-flows.spec.ts:53:3 › 工作区链路 @critical › @critical 工作区首页渲染主干入口与最近项目 (5.2s)",
  "2026-12-26T21:50:46.6138735Z ##[error]The action '全量E2E（cnb 同款判据一字不改）' has timed out after 45 minutes.",
  '2026-12-26T21:50:46.6187832Z ##[group]Run echo "== dmesg 的 OOM / killed 行 =="',
  "2026-12-26T21:50:46.6189018Z ##[endgroup]",
].join("\n");

/**
 * 桌包版本步骤现场样本：失败 step 是多行 shell（首行只是 `mkdir -p updater`），输出只有
 * 脚本自己打印的一行诊断 + 通用 `##[error]Process completed with exit code 2.`。
 */
export const GA_VERSION_SET_FAIL_LOG = [
  "2026-12-27T07:29:00.0000000Z ##[group]Run rm -f src-tauri/.cargo/config.toml",
  "2026-12-27T07:29:00.0001000Z rm -f src-tauri/.cargo/config.toml",
  "2026-12-27T07:29:00.0002000Z ##[endgroup]",
  "2026-12-27T07:30:00.0000000Z ##[group]Run mkdir -p updater",
  "2026-12-27T07:30:00.0001000Z mkdir -p updater",
  "2026-12-27T07:30:00.0002000Z rm -f updater/previous-latest.json",
  '2026-12-27T07:30:00.0003000Z version="$(node scripts/build/release-version.mjs)"',
  '2026-12-27T07:30:00.0004000Z node scripts/devtools/version-set.mjs "$version"',
  "2026-12-27T07:30:00.0005000Z shell: C:/Program Files/Git/bin/bash.EXE --noprofile --norc -e -o pipefail {0}",
  "2026-12-27T07:30:00.0006000Z   GH_TOKEN: ***",
  "2026-12-27T07:30:00.0007000Z ##[endgroup]",
  "2026-12-27T07:30:12.0000000Z [version:set] package.json 里找不到版本号字段 ⇒ 三处不写。",
  "2026-12-27T07:30:12.1000000Z ##[error]Process completed with exit code 2.",
  "2026-12-27T07:30:12.2000000Z Post job cleanup.",
  "2026-12-27T07:30:12.3000000Z Cache up-to-date.",
  '2026-12-27T07:30:12.4000000Z ##[group]Run echo "== dmesg =="',
  "2026-12-27T07:30:12.5000000Z ##[endgroup]",
].join("\n");
