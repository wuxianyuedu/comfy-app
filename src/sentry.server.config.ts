/**
 * Sentry 服务端初始化（Node.js runtime：API routes / tRPC / Server Actions）。
 * 未配置 SENTRY_DSN 时 no-op，不影响本地开发。
 *
 * release 取 git sha：由 `next.config.js` 的 `withSentryConfig` 在构建期注入
 * （= `git rev-parse HEAD`），`@sentry/nextjs` 的 server init 自动读取为默认 release，
 * 与上传的 source map 发布标识逐字一致（不取 package.json 的 version —— 版本号三处
 * 手工重复且无同步守卫，见 launch-and-build §7.3）。
 */
import * as Sentry from "@sentry/nextjs";
import { env } from "~/env";

Sentry.init({
  dsn: env.SENTRY_DSN,
  environment: env.NODE_ENV,
  initialScope: { tags: { app: "comfy-app-t3" } },
  // 生产按 10% 采样，开发/测试不上报
  tracesSampleRate: env.NODE_ENV === "production" ? 0.1 : 0,
  // 敏感字段脱敏：避免 cookie / auth 头落盘
  beforeSend(event) {
    if (event.request?.headers) {
      delete event.request.headers.cookie;
      delete event.request.headers.authorization;
    }
    return event;
  },
});
