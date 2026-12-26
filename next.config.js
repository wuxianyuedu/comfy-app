/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
// `withSentryConfig` 由 `@sentry/nextjs/config` 子路径导出（ESM 命名导出）；
// 主入口 `@sentry/nextjs` 是 CJS 且不含它，ESM next.config.js 须从这里导入。
import { withSentryConfig } from "@sentry/nextjs/config";

// ── 生产级安全响应头（OWASP 2025 A05/A08）────────────────────
// 全站生效，同时覆盖 /api/*（tRPC、better-auth、文件流等）。
// 本地开发保留 'unsafe-inline'：Next.js dev 模式需要内联脚本；
// 严格 nonce 方案可在此基础上按需收紧（见 t3-fullstack 技能 security-hardening）。
//
// CSP 在这里**算一次**：它的输入只有 `NODE_ENV`（只两种取值：dev / prod），
// 而 `next dev` 与 `next build` 都会在加载本配置之前把该变量定好 —— 模块级求值
// 与原先「每次请求各求一次」的结果完全一致；省掉的是每个响应都重新拼一遍字符串
//（`isDev` 那一行当初也确实只取一次环境变量，结果只有两种）。
const IS_DEV = process.env.NODE_ENV !== "production";

/** dev 模式（Next 16 + Turbopack）依赖 eval() 做调试堆栈重构，需放行 'unsafe-eval'；
生产环境保持严格策略不变。 */
const SCRIPT_SRC = IS_DEV
  ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
  : "script-src 'self' 'unsafe-inline'";

/**
 * 依赖缓存槽的根目录（与 `scripts/ci/ci-cache-slot.mjs` 的 `resolveCacheRoot` 同源）：
 * `<store 卷>/ci-cache/<包名小写>`。Turbopack 需要它作为附加根，是因为接槽后作业的
 * `node_modules` 是**指向该根之下某个指纹键目录的 junction**（出项目根），不登记
 * Turbopack 会硬拒 `next build`（见 changelog.d/2081-* 与 issue #2521）。
 *
 * 这里**内联**一份最小推导、不 import 槽脚本：next.config 在每次构建/开发都被加载，
 * 把会 spawn `pnpm` 的槽脚本拖进配置加载面不划算，且会让非 CI 场景也跑那段逻辑。
 * 仅当 `COMFY_CI_SLOT === "1"`（CI 接槽）时调用；任意失败都返回 `null`，由调用方
 * 配 `ignoreIfMissing` 兜底（路径存疑时只告警忽略，不阻断构建）。
 *
 * ⚠️ 与 `resolveCacheRoot` 漂移的责任同 §12.12：改这里必须同步改那里。
 *
 * @returns {string | null}
 */
function resolveCiSlotCacheRoot() {
  try {
    const res = spawnSync("pnpm", ["store", "path"], {
      cwd: process.cwd(),
      encoding: "utf8",
    });
    /* spawnSync 出参：起不来 / 无输出时 stdout 实测为 null，@types/node 按非空标，保留空串兜底。 */
    const store = typeof res.stdout === "string" ? res.stdout.trim() : "";
    if (res.status !== 0 || !store) {
      return null;
    }
    const volumeRoot = path.parse(store).root;
    let name = "repo";
    try {
      name = String(
        JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")).name ??
          "repo",
      ).toLowerCase();
    } catch {
      /* 读不到包名用中性目录名，与 resolveCacheRoot 同口径 */
    }
    return path.join(volumeRoot, "ci-cache", name);
  } catch {
    return null;
  }
}

const CSP = [
  "default-src 'self'",
  SCRIPT_SRC,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  // ComfyUI 本地服务 / SSE 流 / WebSocket（ws://127.0.0.1:8188）
  //
  // `ipc:` / `http://ipc.localhost` 是 **Tauri 事件系统（listen / emit）的
  // IPC 通道**，不是业务网络请求：缺了它，`@tauri-apps/api/event` 的每一次
  // `listen` 都会被这条 CSP 挡掉（控制台报 "violates ... connect-src"），
  // 壳转发的日志进不了前端日志面板（LogProvider 的 log:emit）。
  // `invoke` 不受影响 —— 它走 postMessage 通道、不经 fetch，**只有事件监听
  // 受这条约束**，所以「命令能调通但监听静默失效」正是本条漏掉时的症状。
  // 与 tauri.conf.json 的 connect-src 同口径（两处都要，形态不同各管一半：
  // dev/prebuilt 走本条，standalone 走 tauri.conf.json 那条）。
  "connect-src 'self' ipc: http://ipc.localhost http://127.0.0.1:* ws://127.0.0.1:* https:",
  // 应用级「ComfyUI 页签」以 iframe 内嵌本地 ComfyUI（跨端口即跨源）：
  // frame-src 不写就回退到 default-src 'self'，页签里只剩
  // Edge 的「已阻止此内容」（WebView2 的 --disable-web-security 不豁免
  // 嵌入方页面自己的 CSP）。与 tauri.conf.json 的 frame-src 同口径。
  "frame-src 'self' http://127.0.0.1:* http://localhost:*",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // 本应用没有任何 <object> / <embed> 合法用例：一律关掉（CSP 硬化项，零风险）。
  "object-src 'none'",
  // 生产档把 a priori insecure 的子资源请求升级为 https。本机回环（`127.0.0.1` /
  // `localhost`）是 potentially trustworthy origin，浏览器**不会**升级它们 ——
  // ComfyUI 页签（`http://127.0.0.1:8188`）与事件通道（`ws://127.0.0.1:*`）不受影响；
  // dev 档刻意不加：Turbopack HMR 的 ws 通道与调试堆栈重构都跑在明文回环上，
  // 这一条对 dev 没有收益、只有多一个变量。
  ...(IS_DEV ? [] : ["upgrade-insecure-requests"]),
  // CSP 违规上报：浏览器把违规 POST 到本地端点（`src/app/api/csp-report/route.ts`，
  // 与其它写端点一样挂同源闸 + 限流），结构化写应用日志。相对地址按**页面源**解析，
  // 所以壳内主窗（`http://127.0.0.1:<port>`）与开发浏览器都指向同一个 Next 服务。
  "report-uri /api/csp-report",
].join("; ");

/** @type {import("next").NextConfig} */
const config = {
  // Next 16 默认在 `next dev` 时往仓库根的 AGENTS.md 追加 `nextjs-agent-rules` 块
  //（「给 AI 代理看的 Next 版本提示」）。本仓的 AGENTS.md 是协作规范本体且已入库，
  // 这段追加只会制造一处与工作无关的稳定脏改动（每次 dev 都重写一遍，删了又回来，
  // ISSUE #3669）⇒ 明确关闭，不让 Next 碰本仓的规范文件。
  agentRules: false,
  // 不回 `X-Powered-By: Next.js`：这行只在响应头里报框架与版本，对本应用（本地桌面壳 +
  // 自用 dev server）没有任何用处，却是一处白送的指纹。零风险配置，形状断言见
  // `tests/next-config-security-headers.test.ts`。
  poweredByHeader: false,
  // Tauri 桌面壳生产链路：输出 standalone（server.js + 裁剪版 node_modules），
  // 由 scripts/build-desktop.mjs 组装进 src-tauri/static，并以 Node sidecar 运行
  output: "standalone",
  // Next 16 稳定键（#6324）：Link / router.push 的内部路由按生成的路由表做编译期校验。
  // 路由类型由 `next typegen` 生成到 .next/types（pnpm typecheck 前置，干净检出也有）。
  typedRoutes: true,
  // Cache Components（#6334）：Next 16 官方推荐档。`cacheComponents` 统一接管 PPR /
  // `use cache` / `dynamicIO`；`partialPrefetching` 必须显式打开（官方文档要求），
  // 否则构建会警告。开启后路由段 `runtime` 配置不可再用，动态数据必须落在
  // `<Suspense>` 边界内或 `use cache` 函数里 —— 迁移口径见 docs/standards/launch-and-build.md。
  cacheComponents: true,
  partialPrefetching: true,
  /* esbuild（codefilm 的 three 场景渲染用它做 bundle）是**服务端外部包**：
   * 它带原生可执行件（@esbuild/win32-x64/esbuild.exe 与 README.md 等非代码文件），
   * Turbopack 把它拉进模块图会报 "Unknown module type"（esbuild.exe / README.md），
   * 整条路由 500（ISSUE #5370）。外部化后运行期走 Node require，不进打包图。 */
  serverExternalPackages: ["esbuild"],
  // 双版本并存（typescript=TS6 alias / @typescript/native=TS7）下，Next 内置
  // TypeScript 检测无法识别 alias 包（误报 missing typescript）。
  // 类型正确性由独立 `tsc --noEmit`（CI 门禁）保证，此处跳过内嵌检查。
  typescript: {
    ignoreBuildErrors: true,
  },
  // Next 16.3.2 起 experimental.useTypeScriptCli 默认 true。这里显式写 true（与默认
  // 同值）而不删键，是把「本仓已适配 CLI 模式」写在配置里：16.3.x 时代 CLI 入口只认
  // typescript 包的 bin/tsc，本仓 typescript 别名到 @typescript/typescript6（bin 只有
  // tsc6），曾误报「typescript 未安装」并使 dev server 所有请求挂死，当时钉死为 false
  //（changelog.d/4905-*.md）。16.4.6 起 getTypeScriptPackageInfo 改按 bin 元数据解析
  // CLI 入口并对 tsc<N> 键名兜底，bin/tsc6 在场 ⇒ CLI 模式可用（实测 dev Ready 3.1s、
  // / 与 /api/* 全 200）。若降级回 Next 16.3.x，这里要重新改回 false。
  // 类型正确性仍由独立 `tsc --noEmit`（TS7 native）门禁保证（见 typescript.ignoreBuildErrors）。
  experimental: {
    useTypeScriptCli: true,
    /* 升级提醒（Next 16.5，ISSUE #6247）：取默认档 `'security'` —— dev 启动时向
     * registry 查安全公告，命中当前版本才拦下 dev 并给代理一段升级指令（错误正文带
     * `next upgrade --agent=security`）；CI / 生产启动不查（router-server 里 `isCI`
     * 直接跳过），不拖构建。
     * 三档差别：`'security'` 只在有安全公告时提醒；`'latest'` 每有新版本就打断 dev；
     * `'experimental-future'` 提醒未来默认项。要静音改回 `false` —— Next 会同时删掉
     * AGENTS.md 的 `nextjs-agent-upgrade` 块。
     * 代价：`next dev` 会维护 AGENTS.md 的那一块托管内容（`agentRules: false` 管的是
     * 另一块「This is NOT the Next.js you know」，那块仍关闭）。回归判据见
     * `tests/next-config-agent-files.test.ts`。 */
    agentUpgrade: "security",
    /* Next 16.5 的 Request Insights（新诊断工具，ISSUE #6305）：只在 dev 开，
     * 生产构建关。用法：dev 跑起来后
     * `pnpm exec next experimental-request-insights list` / `get <id>`。
     * 它记录 App Router 请求在开发期的分段耗时（编译 / RSC / 数据），
     * 不改变生产产物；关掉即回到 16.4 行为。 */
    requestInsights: IS_DEV,
    /* Turbopack dev 持久缓存：**观察期默认开启**（ISSUE #6309）。
     *
     * 背景（#3559 / 上游 vercel/next.js #100267）：16.4 起持久缓存跨会话存活 +
     * turbopack-subscribe 的 hmrVersion 校验（上游 #97966）组合出「整页 reload 死循环」——
     * 每次页面加载主 client 入口的 chunk list 首条是 restart，clientHmrVersion 被推高；
     * 页面随后发出的 turbopack-subscribe 携带构建时刻的旧版本，服务端判 mismatch 直接回
     * RELOAD_PAGE，客户端静默 window.location.reload()。现场：整页每 ~2.3s 重载一次
     * （dev server 每 cycle 打一条 GET /workspace 200 + ✓ Compiled）、console 零报错。
     *
     * 为什么现在默认开：16.5 的自动磁盘缓存清理（GC）只在持久缓存开启时才有意义；本仓
     * 此前默认关、等于这项新能力完全没用上。上游 #100267 仍未关闭，所以这不是「已修」的
     * 结论，而是**带一键回退的观察期**：
     *   · 关：`COMFY_TURBOPACK_DEV_CACHE=0 pnpm dev`（只认 `"0"` 关，其余默认开）；
     *   · 遇整页反复重载：`pnpm dev:cache:report --post` 把版本 / 分支 / HEAD / 最近
     *     nextjs 日志尾部评论到 ISSUE #6309，作为频率账；
     *   · 若多个开发者 / 多次检出稳定复现（一周 ≥3 个独立报告），再回退默认值并恢复
     *     #3559 的原处置；没有报告前不预先判死。
     * 启动器 `scripts/dev.mjs` 会念一行观察期提示（含回退与上报入口）。 */
    turbopackFileSystemCacheForDev: process.env.COMFY_TURBOPACK_DEV_CACHE !== "0",
    // #2542 第一格（历史结论，**本仓不设这个键**）：Turbopack 插件运行时曾评估从
    // 默认的 childProcesses 换成 workerThreads（Next 16.4.3 config-shared.d.ts：
    // 'workerThreads' | 'childProcesses' | 'forceWorkerThreads'），当时记录的冷/暖
    // build 收益只在 Node <24.13.1 成立。当前 engines 下限是 26.12.1，Next 16.5 会按
    // nodejs/node#65100 的 worker teardown bug 在 Node ≥24.13.1 自动降级回
    // childProcesses（见 next/dist/server/config.js 的 affectedNodeRange 分支）——
    // 所以这里**刻意不写 turbopackPluginRuntimeStrategy**：写了只会多一条降级告警，
    // 拿不到那组读数。不要用 `forceWorkerThreads` 绕过（Node 26 有进程 abort 风险）。
    // 历史读数与当时的验收口径见 changelog.d/2542-turbopack-plugin-runtime.md。
    // #2081 后续（issue #2521）：依赖缓存槽把作业 node_modules 接成指向项目根外的
    // junction，Turbopack 对 next build 硬拒（Symlink ... is invalid, it points out of
    // the filesystem root）。Next 16.4.3 起提供 experimental.turbopackAdditionalRoots，
    // 把「symlinked dependencies 可能解析进的那份槽根」登记为附加根，Turbopack 即顺着
    // 链解析而不再拒。仅当 CI 接槽（COMFY_CI_SLOT=1）时登记；其余场景无出根 junction，
    // 配 ignoreIfMissing 仅告警忽略。槽根推导与 ci-cache-slot.mjs 同源（不在此另抄事实）。
    ...(process.env.COMFY_CI_SLOT === "1"
      ? (() => {
          const root = resolveCiSlotCacheRoot();
          return root
            ? {
                turbopackAdditionalRoots: {
                  "ci-cache": { path: root, ignoreIfMissing: true },
                },
              }
            : {};
        })()
      : {}),
  },
  // 整治 standalone file tracing 把非 Next 运行时的根级目录纳入 .next/standalone
  // （此前实验键位写错导致完全不生效；Next 16 已把 outputFileTracingExcludes 移为顶层键）。
  // 排除 src-tauri / python-venv / 仓库工具与缓存目录，避免整仓库根被复制进
  // static 进而嵌入 exe。
  // 注意：`generated/**` 不能排除——generated/prisma 是 Prisma 运行时必需。
  // ⚠️ 这份清单是**意图声明**，不是减法：实测它对「全项目 tracing」带进来的文件
  // 一条都没减掉（`./changelog.d/**`、`./src/**/*.test.ts`、`./src-tauri/**` 都写在
  // 下面，产物里对应的那些真文件一个没少）。把文件真正拿掉的是产物层显式删除
  // （`scripts/standalone-private-inputs.mjs`），判据是数产物的
  // `scripts/gates/check-standalone-contents.cjs` —— 别在这里补一条就当修好了，
  // 下面 `.env` 那条注释记的是同一个坑。规范 §7.2。
  outputFileTracingExcludes: {
    "/**": [
      "./src-tauri/**",
      "./python-venv/**",
      // 开发机私有输入不得进产物：`db.sqlite` 是运行期数据库（动态路径 tracing
      // 会把它带进来），`.env` 是密钥文件。两者随 static 被编译期内嵌进 exe ——
      // 密钥明文随包分发，开发库还会成为应用首次启动时读写的那个库
      // （壳以 current_dir(res_dir) 起 sidecar，db 路径按 process.cwd() 解析）。
      // 注意 `.env` 这一项只是尽力而为：Next standalone 的环境加载是**无条件
      // 复制**的（实测写 `./.env` / `./**/.env` 都删不掉），所以真正的兜底是
      // `scripts/build-desktop.mjs` 的「分发卫生」显式删除 +
      // `scripts/gates/check-standalone-contents.cjs` 的产物层检查。
      "./db.sqlite",
      "./db.sqlite-wal",
      "./db.sqlite-shm",
      "./.env",
      "./.env.local",
      "./.env.production",
      "./node_modules/.cache/**",
      "./.git/**",
      "./.workbuddy/**",
      "./coverage/**",
      "./changelog.d/**",
      "./src/**/*.test.ts",
      "./src/**/*.test.tsx",
      "./src/**/__tests__/**",
      "./src/**/*.spec.ts",
      "./docs/**",
      "./tests/**",
      "./test-results/**",
      "./e2e/**",
      "./tools/**",
      "./log/**",
      "./temp/**",
      "./run/**",
      "./dist/**",
      "./build-launcher*/**",
      "./start-tauri*/**",
    ],
  },
  // standalone 产物里的 Next 自带运行时脚本：**这份条目是意图声明，不是防线**。
  //
  // 症状（ISSUE #489）：缺那份运行时脚本时，页面（RSC 走 `app-page-turbo`）与
  // middleware 全正常，而每个 `route.ts` 都要的
  // `app-route-turbo.runtime.prod.js` 加载不到 → **所有 API 路由 500**
  // （`Failed to load external module`），看起来像业务 bug，实际是产物缺口。
  //
  // 为什么这份条目今天不承重（A/B 复测，同机同依赖、只有 `distDir` 隔离）：把它整段
  // 注释掉再构建，两份产物**逐字节同构** ——
  // `standalone/node_modules/next/dist/compiled/next-server/` 两次都是 74 个文件
  //（= 源目录整份复制），四份 `*-turbo.runtime.prod.js` 都在位。
  // ⚠️ 原因**不是**「Turbopack 不读这份键」（那句是错的）：这两个键在 Rust 侧按**路由**
  // 实现（`crates/next-api/src/nft.rs` 用 route glob 匹配 `page_name`，结果由
  // `nft_json.rs` 写进每路由的 `.nft.json`），JS 那边被跳过的只是 webpack 用的
  // `collect-build-traces`。真实原因是**重叠**：每路由清单已经自带整份目录（连这颗
  // glob 给不出的 `*.runtime.prod.js.map` 都在），所以它要补的东西原生追踪都补过了。
  //
  // ⇒ 承重的是**产物层那两处**：`scripts/gates/check-standalone-contents.cjs` 的
  // `REQUIRED_RUNTIME_FILES` 反向数产物，与 `tests/standalone-runtime-completeness.test.ts`
  // 的产物探针。别把「往这里补一条」当成修好了缺件，也别因为「摘掉它产物没变」就判
  // 那份数产物的检查失效 —— 承重的从来是数产物。定位手法见规范 launch-and-build.md §7.4。
  outputFileTracingIncludes: {
    "/**": [
      "./node_modules/next/dist/compiled/next-server/*runtime.prod.js",
      // pnpm 12 + Next 16.4.3 在 Windows runner 上做 standalone 产物追踪时漏收 styled-jsx
      // 实体：`.pnpm/node_modules/styled-jsx` 这条 symlink 被复制进了产物，但其真实目录
      // `styled-jsx@5.1.7_@babel+cor…/node_modules/styled-jsx` 没被追进去，导致
      // standalone-link-repair 在 Windows 上报断链、每日生产构建挂掉（连带所有 PR 的
      // check-daily-attendance 一起红）。显式把该变体目录（含其私有 node_modules）收进产物。
      // 见仓库独立 issue（standalone 构建回归）。
      "./node_modules/.pnpm/styled-jsx@*/node_modules/**",
      // 这两份是 RUNTIME_SCRIPTS 白名单里的运行期脚本，但住在 `scripts/devtools/` 下。
      // Linux runner（路径用正斜杠）上，上面 outputFileTracingExcludes 的
      // `./tools/**` / `./tests/**` 等条目按 contains（子串）语义匹配整条路径：
      // "devtools/" 含子串 "tools/"、"affected-tests/" 含 "tests/" ⇒ 整棵子树被
      // 排除出全项目追踪，白名单「保留在场文件」的前提落空，产物里静默缺件
      // （ISSUE #4167：执行器宿主冒烟报 ERR_MODULE_NOT_FOUND）。Windows 路径用
      // 反斜杠，子串匹配打不中，所以本地构建一直是绿的、测不出这一类缺件。
      // 补法即本键的职责（§7.5.1：excludes 只做减法，缺件只能由 includes 加回）；
      // 白名单里再有多少件搬进被误伤的子树，由冒烟那一步的逐件在场检查兜底。
      "./scripts/devtools/env-preflight.mjs",
      "./scripts/devtools/install-comfyapp-helper.ps1",
      // 执行器宿主运行期按路径加载 `server-timings.mjs`（#4367），不在 Next 的静态
      // 追踪图里 ⇒ 不带这一条时产物缺件，带产物的检出在 executor-host 冒烟里真红
      // （#4643）。`RUNTIME_SCRIPTS` / `check-standalone-contents.cjs` 的清单早已有它，
      // 这里补的是追踪期的那一半；补完仍由产物层那两处数件兜底（§7.4 / §7.5）。
      "./scripts/launcher-core/server-timings.mjs",
    ],
  },
  // ── dev 期回环两种拼法都要放行（Next 16 的 dev 资源跨源闸门）────────
  // 撞车点：本仓把回环主机统一收成 `127.0.0.1`（硬规则 20 / §12.14，Node fetch
  // 会把 `localhost` 先解析成 `::1`），而 `pnpm dev` 这条裸链路起的是
  // `next dev --turbopack -p <port>`（**不带 `-H`**）—— 此时 Next 认定的规范 dev 源是
  // `localhost:<port>`，于是从 `http://127.0.0.1:<port>` 打开页面时，它的
  // `/_next/hmr` WebSocket 被判成跨源并直接掐断（实测：该请求拿到的是「连接被
  // 撕掉」而不是 101，Chrome 侧表现为 `ERR_INVALID_HTTP_RESPONSE`）。HMR 客户端
  // 连不上就反复整页重载 —— 症状是「页面自己一直刷、侧栏点了没反应」，而不是
  // 一条能读出的错误。
  // 启动器那条链（`scripts/dev-launcher.mjs` → `next dev … -H 127.0.0.1`）不会
  // 撞上：`-H 127.0.0.1` 时两种拼法实测都回 101。所以这里补的是**裸链路**那一格。
  // 只放两个回环名，不放局域网地址：这颗键是 dev-only 的安全默认，收紧的方向不是
  // 靠扩大豁免面去修另一个入口。
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  // tsconfig paths 在无 baseUrl（TS6/7 已移除）时 Next 不自动生成 alias，手动补齐
  turbopack: {
    resolveAlias: {
      "~/*": "./src/*",
      "@/*": "./src/*",
    },
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.alias = {
      ...webpackConfig.resolve.alias,
      "~": path.join(process.cwd(), "src"),
      "@": path.join(process.cwd(), "src"),
    };
    return webpackConfig;
  },
  headers() {
    return [
      {
        // 静态字体：Next 对 `/_next/static/**` 自带长缓存，但 `public/` 下的资源
        // 不在此列（默认走 `max-age=0`）—— 而 public 下躺着**三份内嵌字面**
        //（正文 / 标题 / 等宽，合计约 25 MB），每次进界面都重新协商一遍。
        //
        // 敢标 `immutable` 的前提是**文件名即内容标识**：这三档都是压缩产物，
        // 换字面就是换文件名（`tests/embedded-title-font.test.ts` 把「CSS 指向的文件
        // 必须真在磁盘上」钉住了，它同时也是「不许原地换内容」的间接约束）。
        // ⚠️ 这条前提对**新增字面**同样成立，别把服务端渲染出来的字体文件放进这个前缀；
        // 换字面时文件名要变（这也是判据把文件名与 `@font-face` 逐条对齐的原因）。
        source: "/fonts/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          // HSTS：仅 HTTPS 部署时生效（本地 http 下浏览器会忽略，无副作用）
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
    ];
  },
};

// 体积分析走 Next 16 内置的 Turbopack 分析器：`pnpm analyze`（= `next analyze`），
// 与默认构建链同链（#2538）。老的 @next/bundle-analyzer 挂在 webpack 上、产物形状
// 与 Turbopack 不可比，已随本改动删除。快照与 JSONL 导出见 `next analyze --help`
// （`--snapshot` 命名快照 / `analyze export` 流式导出给脚本或 AI）。

// ── Sentry release / source map 上传（P0-4 / 台账 7162）────────────────────
// 与 DSN / 客户端入口同口径的 no-op 纪律：**没有 SENTRY_AUTH_TOKEN 时整条上传链
// 静默关闭**，本地开发与未配 secret 的检出照常构建、不生成也不上传 .map、不报错。
// 有 token 时：
//   · release 恒取 git sha（`getGitRevision()` = `git rev-parse HEAD`），**不取
//     package.json 的 version** —— 版本号三处手工重复、无同步守卫（D7），拿它当
//     release 会在第一次忘记升版本时把两次发布并成一条（launch-and-build §7.3）。
//   · org / project 走 secret 环境变量（默认本仓项目），authToken 只从 env 读、不入库
//     （硬规则 17）；带 `project:releases` 权限的 org:ci token 由 `sentry token create` 生成。
//   · 上传后删 .map（deleteSourcemapsAfterUpload），且 standalone 产物层另有兜底删除
//     （scripts/standalone-private-inputs.mjs），确保 .map 不随分发包出厂（§7.3）。
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
const sentryUploadEnabled = Boolean(sentryAuthToken);

export default withSentryConfig(config, {
  org: process.env.SENTRY_ORG || "readimpact",
  project: process.env.SENTRY_PROJECT || "comfy-app-t3",
  authToken: sentryAuthToken,
  /* release 取 git sha（SDK 默认 getGitRevision()）；关闭自动 create release 以免
   * 无 token 时发请求，有 token 时才创建。 */
  release: { create: sentryUploadEnabled },
  /* 无 token 时不生成、不上传 .map；有 token 时上传后即删。 */
  sourcemaps: {
    disable: !sentryUploadEnabled,
    deleteSourcemapsAfterUpload: true,
  },
  silent: true,
  telemetry: false,
});
