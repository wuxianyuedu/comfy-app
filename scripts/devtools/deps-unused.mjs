#!/usr/bin/env node
/**
 * `pnpm deps:unused` 的跨平台入口（ISSUE #6311）。
 *
 * 为什么需要一层 .mjs：knip 把 `next.config.js` 当配置入口加载，而它第一行就是
 * `import "./src/env.js"` —— knip 不加载 `.env`，后者于是把三个变量报成 undefined
 * 并打一屏 zod 校验错，污染这份只读清单的读数。仓库既有口径是注入
 * `SKIP_ENV_VALIDATION=1`（`scripts/devtools/storybook.mjs`、`playwright.config.ts`、
 * CI 的 `pnpm build` 都这么做），而 `VAR=value cmd` 在 Windows 的 npm 脚本里不是
 * 环境变量语法（规范 §9.5），所以沿用 storybook 那份 Node 外壳，不另造机制。
 *
 * 参数原样透传（便于 `pnpm check:all --mode depsUnused` 等档位复用同一份入口）；
 * 判红与自动删除一律不在这里做 —— 这一档是只读盘点。
 */
import process from "node:process";

import { resolveRepoRoot } from "../app-port.mjs";
import { resolveBinEntryByName } from "../lib/package-bin-entry.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { runCommand } from "../lib/proc.mjs";

const root = resolveRepoRoot();
/* 问垫片而不是按包名正推：knip 6 的 `exports` 不暴露 `package.json`，
 * `resolvePackageBinEntry("knip")` 会解析失败（同一族的分岔见该 helper 头注）。 */
const entry = resolveBinEntryByName("knip", { root });

// 解析不到 = 依赖没装：给一句能照做的出口，别让 spawn 变成 ENOENT。
if (!entry) {
  process.stderr.write("[ERROR] cannot resolve local knip entry; run pnpm install first\n");
  process.exit(1);
}

const result = runCommand(process.execPath, [entry, ...scriptArgs()], {
  cwd: root,
  stdio: "inherit",
  timeoutMs: 0,
  echo: false,
  env: {
    ...process.env,
    SKIP_ENV_VALIDATION: process.env["SKIP_ENV_VALIDATION"] ?? "1",
  },
});

if (result.error) {
  process.stderr.write(`[ERROR] failed to spawn knip: ${result.error.message}\n`);
  process.exit(1);
}

process.exit(result.status ?? 1);
