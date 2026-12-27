/**
 * 补齐 `playwright-core` 包根的 `browsers.json` 到 standalone 产物。
 *
 * Next/Turbopack 的外部包追踪只收进 `lib/**`，包根被运行时动态读取的
 * `browsers.json` 不在追踪图里；一旦服务端模块加载 `playwright-core`，
 * Node 会报 `Cannot find module .../browsers.json`，并把整条 API 路由拖成 500。
 * 这里在产物层从仓库已安装的同版本包复制这一份根元数据，覆盖顶层包与
 * `.next/node_modules/playwright-core-*` 两种落点。
 */
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

/**
 * 从仓库依赖解析 `playwright-core/browsers.json` 的绝对路径。
 * @param {string} root 仓库根
 * @returns {string}
 */
export function resolvePlaywrightBrowsersJson(root) {
  const requireFromRoot = createRequire(join(root, "package.json"));
  const packageJson = requireFromRoot.resolve("playwright-core/package.json");
  return join(dirname(packageJson), "browsers.json");
}

/**
 * 列出产物内所有需要 `browsers.json` 的 playwright-core 目录。
 * @param {string} artifactDir 产物根（`.next/standalone` 或 `src-tauri/static`）
 * @returns {string[]}
 */
export function playwrightCoreDirs(artifactDir) {
  const out = [];
  const top = join(artifactDir, "node_modules", "playwright-core");
  if (existsSync(top)) {
    out.push(top);
  }
  const syntheticRoot = join(artifactDir, ".next", "node_modules");
  if (existsSync(syntheticRoot)) {
    for (const entry of readdirSync(syntheticRoot)) {
      if (entry === "playwright-core" || entry.startsWith("playwright-core-")) {
        const dir = join(syntheticRoot, entry);
        if (existsSync(dir)) {
          out.push(dir);
        }
      }
    }
  }
  const pnpmRoot = join(artifactDir, "node_modules", ".pnpm");
  if (existsSync(pnpmRoot)) {
    for (const entry of readdirSync(pnpmRoot)) {
      if (!entry.startsWith("playwright-core@")) {
        continue;
      }
      const dir = join(pnpmRoot, entry, "node_modules", "playwright-core");
      if (existsSync(dir)) {
        out.push(dir);
      }
    }
  }
  return out;
}

/**
 * 复制 `browsers.json` 到产物内命中的 playwright-core 目录。
 * @param {{ artifactDir: string, sourceBrowsersJson: string }} options
 * @returns {{ copied: string[] }}
 */
export function restorePlaywrightBrowsersJson({ artifactDir, sourceBrowsersJson }) {
  /** @type {string[]} */
  const copied = [];
  if (!existsSync(artifactDir) || !existsSync(sourceBrowsersJson)) {
    return { copied };
  }
  for (const dir of playwrightCoreDirs(artifactDir)) {
    const dest = join(dir, "browsers.json");
    copyFileSync(sourceBrowsersJson, dest);
    copied.push(dest);
  }
  return { copied };
}

/**
 * 判定产物里是否有一份可达的 `playwright-core/browsers.json`。
 * @param {string} dir 产物目录
 * @returns {boolean}
 */
export function hasPlaywrightBrowsersJson(dir) {
  return playwrightCoreDirs(dir).some((coreDir) => existsSync(join(coreDir, "browsers.json")));
}

/**
 * 产物检查缺件时的可读报错。
 * @param {string} label 产物层标签
 * @returns {string}
 */
export function playwrightBrowsersMissingMessage(label) {
  const tail =
    label === "standalone"
      ? "确认 `scripts/build/standalone-link-repair.mjs` 的元数据补齐步骤仍在。"
      : "确认 `scripts/build-desktop.mjs` 的 playwright-core 元数据补齐步骤仍在。";
  return `[${label}] 缺 playwright-core/browsers.json —— 服务端加载该包会报 \`Cannot find module .../browsers.json\`，所有 tRPC 接口 500。${tail}`;
}

/**
 * 缺件时打印可读报错并返回 true，供 `checkDir` 直接并入 `failed`。
 * @param {string} dir 产物目录
 * @param {string} label 产物层标签
 * @returns {boolean}
 */
export function reportPlaywrightBrowsersMissing(dir, label) {
  if (hasPlaywrightBrowsersJson(dir)) {
    return false;
  }
  console.error(playwrightBrowsersMissingMessage(label));
  return true;
}

/**
 * 装配 / 构建入口的补齐步骤：0 命中即调用 `fail`（缺件时宁可停构建）。
 * @param {string} artifactDir 产物目录
 * @param {string} root 仓库根
 * @param {(message: string) => void} fail 失败出口
 * @returns {number}
 */
export function ensurePlaywrightBrowsersJson(artifactDir, root, fail) {
  const { copied } = restorePlaywrightBrowsersJson({
    artifactDir,
    sourceBrowsersJson: resolvePlaywrightBrowsersJson(root),
  });
  if (copied.length === 0) {
    fail(
      "桌包载荷里找不到 playwright-core 目录，无法补齐 browsers.json——" +
        "服务端加载该包会让所有 tRPC 接口 500。先确认 standalone 产物包含 playwright-core。",
    );
    return 0;
  }
  console.log(`[build-desktop]   §playwright-core 元数据补齐：browsers.json → ${copied.length} 处`);
  return copied.length;
}
