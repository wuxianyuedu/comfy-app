#!/usr/bin/env node
// 视觉回归（VRT）—— 稳定性复验与基线采集（#5843 评估 / 实施单）
/**
 * 为什么要有这一件：十二条 UI 判据读的都是**源码**（类名、挡位、数值），拦得住「写了离档值」，
 * 拦不住「改了 token 值」—— 把 `--color-surface` 挪两个色阶、圆角从 12 改 14，判据照绿而外观已变。
 * 像素级回归补的正是这一格；评估结论与决策门见
 * `docs/audits/2026-12-03-visual-regression-evaluation.md`。
 *
 * ## 三个动作（都读 `scripts/devtools/.vrt-stories.json` 里显式列出的 story id）
 *
 *   --stability               跑两轮，**只比两轮之间**是否逐字节一致。不需要基线，
 *                             用途是回答「这台 runner 上截图稳不稳」——决策门的第一条。
 *   --capture --out <dir>     跑一轮并按 `<storyId>.png` 落盘（采基线用；基线只能由
 *                             跑它的那台 runner 生成，本机生成的不算，见评估文档「风险 1」）。
 *   --compare --baseline <dir> 跑一轮并与基线目录逐字节比对；缺基线算「未验证」不算失败。
 *
 * 缺省动作是 `--stability`。
 *
 * ## 边界
 *
 *   - **没有容差**：全等或不等。带容差的近似比对在 token 微调时全绿、在真回归时也绿，
 *     等于没有（评估文档「决策门」末段）。
 *   - **不构建 Storybook**：读的是现成的 `storybook-static`。构建留给调用方
 *     （`pnpm storybook:build` 或 CI 的一格），本件只负责截与比。
 *   - **story 是白名单**：清单里的 id 在 `index.json` 里找不到 ⇒ 退 1（上游改名要人改清单，
 *     不允许静默跳过一个 story —— 那会让对比少一张而账面全绿）。
 *   - 只跑 light：dark 需要先把 `.dark` 下的 token 在契约用例里守住（评估文档「风险 2」）。
 *   - **触发面**：`.github/workflows/vrt-stability.yml` 在自己的 PR 上不会跑 —— GitHub 的
 *     `pull_request` 事件不认 base 分支上还不存在的 workflow 文件。复验发生在两处：
 *     合并后那一跳 `master` push，或下一次改到 VRT 本体的 PR。这是刻意设计，不是漏配。
 */
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium } from "playwright-core";

const ROOT = "storybook-static";
const STORY_LIST = path.join("scripts", "devtools", ".vrt-stories.json");

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/**
 * 解析命令行：只认下面几个开关，其余一律报错（拼错一个开关不该静默跑成缺省动作）。
 *
 * @param {string[]} argv `process.argv.slice(2)`
 * @returns {{ action: "stability" | "capture" | "compare" | "help", baselineDir: string, outDir: string }}
 */
function parseArgs(argv) {
  /** @type {{ action: "stability" | "capture" | "compare" | "help", baselineDir: string, outDir: string }} */
  const opts = { action: "stability", baselineDir: "", outDir: "" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--stability") opts.action = "stability";
    else if (arg === "--capture") opts.action = "capture";
    else if (arg === "--compare") opts.action = "compare";
    else if (arg === "--baseline") opts.baselineDir = argv[++i] ?? "";
    else if (arg === "--out") opts.outDir = argv[++i] ?? "";
    else if (arg === "--help" || arg === "-h") opts.action = "help";
    else throw new Error(`未知参数：${arg}`);
  }
  return opts;
}

/**
 * 起一个只读静态服务器（随机端口），把 `storybook-static` 原样吐出去。
 *
 * @param {string} rootDir 静态站根目录
 * @returns {Promise<{ port: number, server: import("node:http").Server }>} 端口与句柄（调用方负责 close）
 */
async function startStaticServer(rootDir) {
  /** @type {Record<string, string>} */
  const mime = MIME;
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const rel = decodeURIComponent(url.pathname);
      const file = path.join(rootDir, rel === "/" ? "index.html" : rel);
      if (!path.resolve(file).startsWith(path.resolve(rootDir))) {
        res.writeHead(403).end("403");
        return;
      }
      const buf = await readFile(file);
      res.writeHead(200, {
        "content-type": mime[path.extname(file)] ?? "application/octet-stream",
      });
      res.end(buf);
    } catch {
      res.writeHead(404).end("404");
    }
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(undefined);
    });
  });
  const address = server.address();
  /* 端口是 0 让系统挑，回调回来时必定是 AddressInfo —— null / 字符串只可能出现在 close 之后。 */
  if (address === null || typeof address === "string") throw new Error("静态服务器没能拿到端口");
  return { server, port: address.port };
}

/**
 * 清单里的 story id 必须在 `index.json` 里逐个找得到（缺一个就是退 1，不静默跳）。
 *
 * @param {{ entries: Record<string, { id: string, type: string }> }} index Storybook 的 index.json
 * @param {string[]} ids 清单里的 story id
 * @returns {string[]} 原样返回的 id 清单（找不到就抛）
 */
function resolveStories(index, ids) {
  const known = new Set(
    Object.values(index.entries)
      .filter((entry) => entry.type === "story")
      .map((entry) => entry.id),
  );
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length > 0) {
    throw new Error(
      `清单里有 ${missing.length} 个 story 在 index.json 里找不到：\n  ${missing.join("\n  ")}\n` +
        "上游改名时请改 scripts/devtools/.vrt-stories.json（不许靠前缀通配续命）。",
    );
  }
  return ids;
}

/**
 * 截一张：`#storybook-root`（没有就退整页）。抽成函数是为了让循环里只剩一处 `await`。
 *
 * @param {import("playwright-core").Page} page 复用的那一个页面（串行导航）
 * @param {string} baseUrl 静态服务器的 `iframe.html` 地址
 * @param {string} id story id
 * @param {string} dir 非空时把 png 落到这个目录
 * @returns {Promise<{bytes: number, hash: string, id: string, ms: number}>} 一张的读数
 */
async function captureOne(page, baseUrl, id, dir) {
  const startedAt = Date.now();
  await page.goto(`${baseUrl}?id=${id}&viewMode=story`, { waitUntil: "networkidle" });
  await page.waitForSelector("#storybook-root", { timeout: 20_000 });
  /* 动效关掉：`animations: "disabled"` 会把 CSS 动画与过渡快进到终态，
   * 免得两次截图撞在动画中间帧上（那是波动，不是回归）。 */
  const root = await page.$("#storybook-root");
  const buf = await (root ?? page).screenshot({ animations: "disabled" });
  const hash = createHash("sha1").update(buf).digest("hex");
  if (dir !== "") await writeFile(path.join(dir, `${id}.png`), buf);
  const shot = { id, hash, ms: Date.now() - startedAt, bytes: buf.length };
  process.stdout.write(`  ${id}  ${hash.slice(0, 12)}  ${shot.ms}ms  ${shot.bytes}B\n`);
  return shot;
}

/**
 * 截一轮：按清单顺序逐张截。
 *
 * @param {import("playwright-core").Page} page 复用的那一个页面
 * @param {string} baseUrl 静态服务器的 `iframe.html` 地址
 * @param {string[]} ids story id 清单
 * @param {{ dir?: string }} [options] `dir` 非空时落盘
 * @returns {Promise<Array<{bytes: number, hash: string, id: string, ms: number}>>} 这一轮的读数
 */
async function captureRound(page, baseUrl, ids, { dir = "" } = {}) {
  const shots = [];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- 截图必须串行：共用一个 page，并发会互相导航
    shots.push(await captureOne(page, baseUrl, id, dir));
  }
  return shots;
}

/**
 * 两个 hash 表逐张比：只报不一致与缺件，缺基线按「未验证」单列。
 *
 * @param {Array<{id: string, hash: string}>} expected 参考那一轮（或基线）
 * @param {Array<{id: string, hash: string}>} actual 当前这一轮
 * @param {string} expectedLabel 参考侧的标签（`r1` / `baseline`）
 * @returns {{
 *   differed: Array<{actual: string, expected: string, id: string}>,
 *   expectedLabel: string,
 *   extra: string[],
 *   missing: string[],
 * }} 比对结果
 */
function compareRounds(expected, actual, expectedLabel) {
  const byId = new Map(actual.map((shot) => [shot.id, shot]));
  const differed = [];
  const missing = [];
  for (const want of expected) {
    const got = byId.get(want.id);
    if (got === undefined) {
      missing.push(want.id);
      continue;
    }
    if (got.hash !== want.hash)
      differed.push({ id: want.id, expected: want.hash, actual: got.hash });
  }
  const extra = actual
    .filter((shot) => !expected.some((want) => want.id === shot.id))
    .map((s) => s.id);
  return { differed, missing, extra, expectedLabel };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.action === "help") {
    process.stdout.write(
      "用法：node scripts/devtools/vrt.mjs [--stability | --capture --out <dir> | --compare --baseline <dir>]\n",
    );
    return 0;
  }
  if (opts.action === "capture" && opts.outDir === "")
    throw new Error("--capture 需要 --out <dir>");
  if (opts.action === "compare" && opts.baselineDir === "")
    throw new Error("--compare 需要 --baseline <dir>");

  const config = JSON.parse(await readFile(STORY_LIST, "utf8"));
  const index = JSON.parse(await readFile(path.join(ROOT, "index.json"), "utf8"));
  const ids = resolveStories(index, config.stories);
  const viewport = config.viewport ?? { width: 900, height: 640 };
  process.stdout.write(`[vrt] ${opts.action} · ${ids.length} 个 story · ${ROOT}\n`);

  const { server, port } = await startStaticServer(ROOT);
  const baseUrl = `http://127.0.0.1:${port}/iframe.html`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  let code = 0;
  try {
    if (opts.action === "stability") {
      const first = await captureRound(page, baseUrl, ids);
      const second = await captureRound(page, baseUrl, ids);
      const result = compareRounds(first, second, "r1");
      const stable = result.differed.length === 0 && result.missing.length === 0;
      process.stdout.write(
        `\n[vrt] 两轮一致 ${ids.length - result.differed.length - result.missing.length}/${ids.length}\n`,
      );
      for (const row of result.differed) {
        process.stdout.write(
          `  FLAKY ${row.id}  ${row.expected.slice(0, 12)} vs ${row.actual.slice(0, 12)}\n`,
        );
      }
      if (stable) {
        process.stdout.write("[vrt] 判定：两轮逐字节一致 ⇒ 该 runner 可作基线来源。\n");
      } else {
        process.stdout.write(
          "[vrt] 判定：这台 runner 上两轮不一致 ⇒ 视觉回归不能接（决策门第一条），先查字体/动画/异步数据。\n",
        );
        code = 1;
      }
    } else if (opts.action === "capture") {
      await mkdir(opts.outDir, { recursive: true });
      await captureRound(page, baseUrl, ids, { dir: opts.outDir });
      process.stdout.write(`\n[vrt] 已落盘 ${ids.length} 张 → ${path.resolve(opts.outDir)}\n`);
    } else {
      const baselineText = await readFile(
        path.join(opts.baselineDir, ".hashes.json"),
        "utf8",
      ).catch(() => "");
      if (baselineText === "") {
        process.stdout.write(`[vrt] 基线目录没有 .hashes.json ⇒ 未验证（不算失败）\n`);
      } else {
        const baseline = JSON.parse(baselineText);
        const current = await captureRound(page, baseUrl, ids);
        const result = compareRounds(baseline.shots, current, "baseline");
        process.stdout.write(
          `\n[vrt] 与基线比：差异 ${result.differed.length} 张、缺件 ${result.missing.length} 张\n`,
        );
        for (const row of result.differed) process.stdout.write(`  CHANGED ${row.id}\n`);
        for (const id of result.missing) process.stdout.write(`  MISSING ${id}\n`);
        if (result.differed.length > 0 || result.missing.length > 0) code = 1;
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return code;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`[vrt] 失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
