#!/usr/bin/env node
// 视觉回归（VRT）—— runner 稳定性复验（#5843 评估 / #5856 实施 / #5875 收窄为单动作）
/**
 * 为什么要有这一件：十二条 UI 判据读的都是**源码**（类名、挡位、数值），拦得住「写了离档值」，
 * 拦不住「改了 token 值」—— 把 `--color-surface` 挪两个色阶、圆角从 12 改 14，判据照绿而外观已变。
 * 像素级回归本该补这一格，但基线不接（#5875：二进制 diff 不可评审、`--update` 的权限纪律、
 * 基线只能由跑它的 runner 生成 —— 三处代价换不来相应收益）。于是本件只回答一个更窄的问题：
 * **同一台 runner 上连截两轮，像素稳不稳**。不稳则任何基线都不可信，这是接 VRT 的前置条件；
 * 稳了也只说明「具备条件」，不等于「该接」。
 *
 * ## 一个动作（读 `scripts/devtools/.vrt-stories.json` 里显式列出的 story id）
 *
 *   --stability   跑两轮，只比两轮之间是否逐字节一致。不需要基线，
 *                 用途是回答「这台 runner 上截图稳不稳」——决策门的第一条。
 *
 * 基线采集与比对（原 `--capture` / `--compare`）已按 #5875 移除。原因不是「基线麻烦」，
 * 而是那半条链路本身不闭合：`--capture` 只落 PNG、从不写 `.hashes.json`，`--compare` 又只读
 * `.hashes.json`。留着等于挂一个「看起来能用、其实差一环」的入口。将来若真要接，
 * 从「写清单」这一步重新设计，别把半条捡回来。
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
import { readFile } from "node:fs/promises";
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
 * @returns {{ action: "stability" | "help" }} 解析结果
 */
function parseArgs(argv) {
  /** @type {{ action: "stability" | "help" }} */
  const opts = { action: "stability" };
  for (const arg of argv) {
    if (arg === "--stability") {
      opts.action = "stability";
    } else if (arg === "--help" || arg === "-h") {
      opts.action = "help";
    } else {
      throw new Error(`未知参数：${arg}`);
    }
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
  if (address === null || typeof address === "string") {
    throw new Error("静态服务器没能拿到端口");
  }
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
 * @returns {Promise<{bytes: number, hash: string, id: string, ms: number}>} 一张的读数
 */
async function captureOne(page, baseUrl, id) {
  const startedAt = Date.now();
  await page.goto(`${baseUrl}?id=${id}&viewMode=story`, { waitUntil: "networkidle" });
  await page.waitForSelector("#storybook-root", { timeout: 20_000 });
  /* 动效关掉：`animations: "disabled"` 会把 CSS 动画与过渡快进到终态，
   * 免得两次截图撞在动画中间帧上（那是波动，不是回归）。 */
  const root = await page.$("#storybook-root");
  const buf = await (root ?? page).screenshot({ animations: "disabled" });
  const hash = createHash("sha1").update(buf).digest("hex");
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
 * @returns {Promise<Array<{bytes: number, hash: string, id: string, ms: number}>>} 这一轮的读数
 */
async function captureRound(page, baseUrl, ids) {
  const shots = [];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- 截图必须串行：共用一个 page，并发会互相导航
    shots.push(await captureOne(page, baseUrl, id));
  }
  return shots;
}

/**
 * 两轮逐张比：只报不一致与缺件（两轮用同一份清单，故不存在「多出来的」）。
 *
 * @param {Array<{id: string, hash: string}>} first 第一轮
 * @param {Array<{id: string, hash: string}>} second 第二轮
 * @returns {{ differed: Array<{first: string, id: string, second: string}>, missing: string[] }} 比对结果
 */
function diffRounds(first, second) {
  const byId = new Map(second.map((shot) => [shot.id, shot]));
  const differed = [];
  const missing = [];
  for (const want of first) {
    const got = byId.get(want.id);
    if (got === undefined) {
      missing.push(want.id);
      continue;
    }
    if (got.hash !== want.hash) {
      differed.push({ id: want.id, first: want.hash, second: got.hash });
    }
  }
  return { differed, missing };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.action === "help") {
    process.stdout.write("用法：node scripts/devtools/vrt.mjs [--stability]\n");
    return 0;
  }

  const config = JSON.parse(await readFile(STORY_LIST, "utf8"));
  const index = JSON.parse(await readFile(path.join(ROOT, "index.json"), "utf8"));
  const ids = resolveStories(index, config.stories);
  const viewport = config.viewport ?? { width: 900, height: 640 };
  process.stdout.write(`[vrt] stability · ${ids.length} 个 story · ${ROOT}\n`);

  const { server, port } = await startStaticServer(ROOT);
  const baseUrl = `http://127.0.0.1:${port}/iframe.html`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  let code = 0;
  try {
    const first = await captureRound(page, baseUrl, ids);
    const second = await captureRound(page, baseUrl, ids);
    const { differed, missing } = diffRounds(first, second);
    const stable = differed.length === 0 && missing.length === 0;
    process.stdout.write(
      `\n[vrt] 两轮一致 ${ids.length - differed.length - missing.length}/${ids.length}\n`,
    );
    for (const row of differed) {
      process.stdout.write(
        `  FLAKY ${row.id}  ${row.first.slice(0, 12)} vs ${row.second.slice(0, 12)}\n`,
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
  /** @param {unknown} error */ (error) => {
    process.stderr.write(`[vrt] 失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
