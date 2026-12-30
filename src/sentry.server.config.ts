/**
 * Sentry 服务端初始化（Node.js runtime：API routes / tRPC / Server Actions）。
 * 未配置 SENTRY_DSN 时 no-op，不影响本地开发。
 *
 * release 取 git sha：由 `next.config.js` 的 `withSentryConfig` 在构建期注入
 * （= `git rev-parse HEAD`），`@sentry/nextjs` 的 server init 自动读取为默认 release，
 * 与上传的 source map 发布标识逐字一致（不取 package.json 的 version —— 版本号三处
 * 手工重复且无同步守卫，见 launch-and-build §7.3）。
 *
 * 用户上下文（台账 D4）：本机单用户桌面应用，不送身份型 user（id/email/username 都是 PII
 * 且对排障无意义），只带**零 PII 的运行关联上下文** `run_id` —— 它取自 launcher 注入的
 * `COMFYAPP_RUN_ID`（与 `src/lib/shell/dev-server-id.ts` 的 `RUN_ID_ENV` 同源），与本机
 * `log/runs/<日期>-<runId>` 及 `console.error` 日志行前缀同源。拿到一条 Sentry 崩溃后，
 * 可按 run_id 翻回这一次启动的本机完整日志（D3：日志不出用户机器，这条关联不新增外送数据）。
 * 拿不到 runId 时不编值（与 `getServerRunId()` 同口径）。
 */
import * as Sentry from "@sentry/nextjs";
import { env } from "~/env";

const RUN_ID_ENV = "COMFYAPP_RUN_ID";

/** 由运行上下文组装 Sentry 初始 tags（纯函数，导出供单测钉行为）。 */
export function buildServerSentryTags(runId: string | null): Record<string, string> {
  const tags: Record<string, string> = { app: "comfy-app-t3" };
  if (runId) {
    tags["run_id"] = runId;
  }
  return tags;
}

Sentry.init({
  dsn: env.SENTRY_DSN,
  environment: env.NODE_ENV,
  initialScope: { tags: buildServerSentryTags(process.env[RUN_ID_ENV] ?? null) },
  // 生产按 10% 采样，开发/测试不上报
  tracesSampleRate: env.NODE_ENV === "production" ? 0.1 : 0,
  // 敏感字段脱敏：避免 cookie / auth 头落盘
  beforeSend(event) {
    if (event.request?.headers) {
      delete event.request.headers["cookie"];
      delete event.request.headers["authorization"];
    }
    return event;
  },
});
