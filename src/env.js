import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

// ── 缺 .env 时给出一句人话，而不是一屏 zod 校验明细 ────────────
// 仅 Node.js runtime 执行（Edge runtime 无文件系统与 node:* 内置模块，
// 环境变量由平台注入，不存在本地 .env 文件）。
//
// ⚠️ `SKIP_ENV_VALIDATION` 的短路**必须排在路径计算之前**（ISSUE #2599）：这一格的
// 语义是「整段跳过」，而原来写成「先算路径、只在用结果时看旗标」—— 于是被打包后
// 路径那一句自己就抛 `ERR_INVALID_ARG_TYPE`，两个显式设了这枚旗标的执行者
// （`.cnb.yml` 的构建、`standalone-runtime-env.mjs` 的桌包运行期）一个都躲不掉。
if (process.env["NEXT_RUNTIME"] !== "edge" && !process.env["SKIP_ENV_VALIDATION"]) {
  const { existsSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");

  // 本文件位于 <项目根>/src/env.js，据此定位项目根以探测 .env。
  //
  // ⚠️ 形态只能是 `import.meta.url`，**不能是 `import.meta.dirname` /
  // `import.meta.filename`**：那两位是 Node 的 **ESM 运行时**属性，而本文件会被
  // Turbopack 打包重写 —— 产物里只给它合成一个 `url` 取值器
  // （`__turbopack_context__.F("src/env.js")`），`dirname` 是 `undefined`，
  // `join(undefined, …)` 直接死在 collect page data 上（ISSUE #2599）。
  // `scripts/**` 里用 `import.meta.dirname` 是对的（纯 Node 宿主，不进打包图），
  // 这条边界由 `tests/env-import-meta-shape.test.ts` 钉着。
  const envFilePath = join(dirname(fileURLToPath(import.meta.url)), "..", ".env");
  if (!existsSync(envFilePath)) {
    // 提示必须跨平台（ISSUE #489）：这里原本指着「双击 tools/start/run-local.ps1」，
    // 而那是 Windows 专属入口 —— Linux / macOS / CI 上并不存在（规范 §9 的
    // Web-only 模式明确不依赖任何 .ps1）。`pnpm env:init` 三平台同一条命令。
    const err = new Error(
      [
        "缺少 .env 环境配置文件，应用无法启动。",
        // 念出**探测的是哪一个目录**：这句话的语义是「本模块源文件所在 src 的父目录」，
        // 而出厂件里 `SKIP_ENV_VALIDATION` 由装配注入 —— 真报出这一句说明那条注入没生效
        //（规范 §7.6 那一族的现场），路径就是分诊要的第一样东西。
        `（探测的路径：${envFilePath}）`,
        "",
        "生成它（三平台同一条命令，跨平台、无需任何 .ps1）：",
        "  pnpm env:init",
        "",
        "手工方式：把 .env.example 复制为 .env，并至少填上",
        "  BETTER_AUTH_SECRET=<64 位随机 hex>",
        "  BETTER_AUTH_GITHUB_CLIENT_ID / _SECRET=<非空占位值即可>",
        "（留空等于没给：校验把空串当「未配置」。）",
      ].join("\n"),
    );
    err.name = "MissingEnvFileError";
    throw err;
  }
}

export const env = createEnv({
  /**
   * 在这里声明服务端环境变量的 schema。这样你就能保证应用
   * 不会带着非法的 env 变量被构建。
   */
  server: {
    BETTER_AUTH_SECRET:
      process.env["NODE_ENV"] === "production" ? z.string().min(32) : z.string().min(32).optional(),
    BETTER_AUTH_URL: z.url().optional(),
    /* 分享链接的独立公共基址：空或被显式置空时按可信请求来源生成，
     * 不能复用固定环回的 BETTER_AUTH_URL。 */
    SHARE_PUBLIC_BASE_URL: z.url().optional(),
    /* 分享预览水印的中文字体文件：不设时按平台已知 CJK 字体路径查找。 */
    COMFYAPP_WATERMARK_FONT: z.string().optional(),
    BETTER_AUTH_GITHUB_CLIENT_ID: z.string(),
    BETTER_AUTH_GITHUB_CLIENT_SECRET: z.string(),
    DATABASE_URL: z.url(),
    /* 协作活动流的来源标签（ISSUE #5251）：由启动器从既有 handle 取值链算出后注入，
     * `COMFYAPP_DEV_HANDLE` 本身仍不进本文件、运行期不读。 */
    COMFYAPP_ACTIVITY_SOURCE: z.string().optional(),
    /* 运行时性能采集的服务端接收开关（ISSUE #5195）：默认关，生产置 "1" 才接收
     * 客户端批次；与客户端那枚 `NEXT_PUBLIC_PERF_COLLECT` 必须成对打开。 */
    COMFYAPP_PERF_COLLECT: z.enum(["0", "1"]).optional(),
    /* 入口 Host 白名单（逗号分隔）：显式非回环监听时由启动链写入（`scripts/dev.mjs` /
     * `scripts/start.mjs` 的 `allowedHostsEnvValue`），也可由使用者在 `.env` 里自己列。
     * 回环一族永远放行，不必写在这里；不在名单里的 `Host` 一律 403
     * （判据 `src/lib/network/request-host-allowlist.ts`）。 */
    COMFYAPP_ALLOWED_HOSTS: z.string().optional(),
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    // 可观测性：日志级别（pino）；SENTRY_DSN 仅生产接入错误追踪时配置
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "fatal"]).default("info"),
    SENTRY_DSN: z.url().optional(),
  },

  /**
   * 在这里声明客户端环境变量的 schema。这样你就能保证应用
   * 不会带着非法的 env 变量被构建。要暴露给客户端，
   * 给它们加 `NEXT_PUBLIC_` 前缀。
   */
  client: {
    // 客户端变量这样声明：NEXT_PUBLIC_CLIENTVAR: z.string(),
    /* 运行时性能采集的客户端开关（ISSUE #5195）：dev 默认开、生产默认关。
     * `NEXT_PUBLIC_*` 由 Next 在构建期内联，拼错只会恒 undefined —— 所以它必须
     * 在这里声明（`check-env-contract.cjs` 判读取点 ⇄ schema 成对）。 */
    NEXT_PUBLIC_PERF_COLLECT: z.enum(["0", "1"]).optional(),
    /* 「测试模型」左栏的截图预习开关（ISSUE #6361）：置 "1" 时给这一屏挂一份
     * 示例候选，只为核对分组 / 页签 / 计数的形态 —— 开发机上通常一个候选都
     * 没有，形态改动没法截图。默认不设 ⇒ 行为与今天完全一致。 */
    NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES: z.enum(["1"]).optional(),
    /* 客户端崩溃上报的 Sentry DSN（台账 P0-3）：客户端读不到服务端
     * 的 SENTRY_DSN，必须走 NEXT_PUBLIC_ 前缀（硬规则 17）。留空 ⇒ 客户端入口
     * no-op；填入项目 DSN 即启用浏览器侧上报（与服务端 no-op 口径对称）。 */
    NEXT_PUBLIC_SENTRY_DSN: z.url().optional(),
  },

  /**
   * 在 Next.js 的 edge 运行时（例如中间件）或客户端里，
   * 你不能把 `process.env` 当普通对象解构，所以要手动解构。
   */
  runtimeEnv: {
    BETTER_AUTH_SECRET: process.env["BETTER_AUTH_SECRET"],
    BETTER_AUTH_URL: process.env["BETTER_AUTH_URL"],
    SHARE_PUBLIC_BASE_URL: process.env["SHARE_PUBLIC_BASE_URL"],
    COMFYAPP_WATERMARK_FONT: process.env["COMFYAPP_WATERMARK_FONT"],
    BETTER_AUTH_GITHUB_CLIENT_ID: process.env["BETTER_AUTH_GITHUB_CLIENT_ID"],
    BETTER_AUTH_GITHUB_CLIENT_SECRET: process.env["BETTER_AUTH_GITHUB_CLIENT_SECRET"],
    DATABASE_URL: process.env["DATABASE_URL"],
    COMFYAPP_ACTIVITY_SOURCE: process.env["COMFYAPP_ACTIVITY_SOURCE"],
    COMFYAPP_PERF_COLLECT: process.env["COMFYAPP_PERF_COLLECT"],
    COMFYAPP_ALLOWED_HOSTS: process.env["COMFYAPP_ALLOWED_HOSTS"],
    NEXT_PUBLIC_PERF_COLLECT: process.env["NEXT_PUBLIC_PERF_COLLECT"],
    NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES:
      process.env["NEXT_PUBLIC_COMFYAPP_UI_PREVIEW_CANDIDATES"],
    NEXT_PUBLIC_SENTRY_DSN: process.env["NEXT_PUBLIC_SENTRY_DSN"],
    NODE_ENV: process.env["NODE_ENV"],
    LOG_LEVEL: process.env["LOG_LEVEL"],
    SENTRY_DSN: process.env["SENTRY_DSN"],
  },
  /**
   * 带 `SKIP_ENV_VALIDATION` 跑 `build` 或 `dev` 可跳过 env 校验。
   * Docker 构建时尤其有用。
   */
  skipValidation: !!process.env["SKIP_ENV_VALIDATION"],
  /**
   * 让空字符串被当成 undefined。`SOME_VAR: z.string()` 与
   * `SOME_VAR=''` 都会抛错。
   */
  emptyStringAsUndefined: true,
});
