/**
 * Sentry 客户端初始化（Next 自己加载的那一份，台账 P0-3）。
 *
 * 与服务端 `src/sentry.server.config.ts` 对称：**未配置 DSN 时 no-op**，不影响本地开发
 * 与未接监控的检出/容器；配置 `NEXT_PUBLIC_SENTRY_DSN` 后即启用浏览器侧崩溃上报。
 *
 * 为什么是这个文件（而不是 `sentry.client.config.ts` / `register()`）：
 *   · Next 16 自动加载 `src/instrumentation-client.ts`（经
 *     `next/dist/lib/require-instrumentation-client.js` 的 `private-next-instrumentation-client`
 *     别名），**不**经 `src/instrumentation.ts` 的 `register()` —— 后者只按
 *     `NEXT_RUNTIME` 分 nodejs / edge，不覆盖浏览器。
 *   · 已装的 `@sentry/nextjs` 11.x 认这一份入口；旧的 `sentry.client.config.ts`
 *     只剩「检测到旧文件 + 客户端重复 init」告警的兼容面，不再使用。
 *
 * DSN 走 `NEXT_PUBLIC_` 前缀（客户端读不到服务端 env，硬规则 17；env 契约由
 * `src/env.js` 的 client schema + `.env.example` 声明，`check-env-contract.cjs` 守）。
 * 这里直接读 `process.env.NEXT_PUBLIC_SENTRY_DSN` 而非 `~/env`：`src/env.js` 顶层带
 * Node-only 的 `.env` 探测（`node:fs` / `node:path` / `node:url`），进客户端包会被
 * 静态分析拒；`NEXT_PUBLIC_*` 由 Next 构建期内联，无需运行期 env 对象。
 *
 * 脱敏按 07 §7.18.2.1（值形状守卫 + 认证头剥离）与 launch-and-build §7.3（产物卫生：
 * 只上报崩溃事件、不落明文密钥、DSN 不硬编码进源码）审过：
 *   · `beforeSend` 先删 `cookie` / `authorization`，再对整条 event 递归擦 PEM / JWT /
 *     高熵串（复用 `redactSecretShaped` 唯一实现，§12.18）；
 *   · 只送崩溃事件，不开 `sendDefaultPii`、不采 `sessionReplay`、不发日志流
 *     （日志不出用户机器，07 §7.33 的唯一对外通道就是这一条 Sentry）。
 */
import * as Sentry from "@sentry/nextjs";

import { redactSecretShaped } from "~/lib/core/redact-secret";
import { isRecord } from "~/lib/is-record";

/** 脱敏涉及的 Sentry event 文本承载字段（结构子集，避免引入 `@sentry/core` 直接依赖）。 */
type RedactableEvent = {
  breadcrumbs?: Array<{ message?: string }>;
  exception?: { values?: Array<{ value?: string }> };
  extra?: Record<string, unknown>;
  message?: string;
  request?: { data?: unknown; headers?: Record<string, string> };
};

/**
 * 客户端崩溃事件的脱敏（07 §7.18.2.1 / launch-and-build §7.3）。
 *
 * 先删认证头，再对文本承载字段就地擦掉 PEM / JWT / 高熵串（复用
 * `redactSecretShaped` 唯一实现，不靠枚举字段名）。只脱敏文本字段、不整体重建
 * event，保住 Sentry 的栈帧与 Error 结构。导出供单测直接钉行为。
 *
 * @param {RedactableEvent} event 待上报事件（就地修改并返回）
 * @returns {RedactableEvent} 脱敏后的事件
 */
export function redactClientSentryEvent(event: RedactableEvent): RedactableEvent {
  if (event.request?.headers) {
    delete event.request.headers["cookie"];
    delete event.request.headers["authorization"];
  }
  /** 对已知字符串就地脱敏：`redactSecretShaped` 返回 unknown，用 typeof 守卫收窄回 string。 */
  const redactText = (text: string): string => {
    const out = redactSecretShaped(text);
    return typeof out === "string" ? out : text;
  };
  /** 对已知对象就地脱敏：用 isRecord 守卫收窄回 Record。 */
  const redactObject = (obj: Record<string, unknown>): Record<string, unknown> => {
    const out = redactSecretShaped(obj);
    return isRecord(out) ? out : obj;
  };
  if (event.message !== undefined) {
    event.message = redactText(event.message);
  }
  for (const value of event.exception?.values ?? []) {
    if (value.value !== undefined) {
      value.value = redactText(value.value);
    }
  }
  if (event.extra) {
    event.extra = redactObject(event.extra);
  }
  if (event.request?.data !== undefined) {
    event.request.data = redactSecretShaped(event.request.data);
  }
  for (const crumb of event.breadcrumbs ?? []) {
    if (crumb.message !== undefined) {
      crumb.message = redactText(crumb.message);
    }
  }
  return event;
}

const dsn = process.env["NEXT_PUBLIC_SENTRY_DSN"];

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,
    /* release 由 withSentryConfig 构建期注入为 git sha，SDK 自动读取，与上传的 source map
     * 发布标识一致（不取 package.json 的 version，见 launch-and-build §7.3）。 */
    initialScope: { tags: { app: "comfy-app-t3" } },
    /* 与服务端同口径：生产按 10% 采样，开发/测试不上报。 */
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 0,
    beforeSend(event) {
      redactClientSentryEvent(event);
      return event;
    },
  });
}
