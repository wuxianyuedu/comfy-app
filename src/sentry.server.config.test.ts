/**
 * 服务端 Sentry 用户上下文（台账 D4）判据：
 *   ① `buildServerSentryTags` 只带零 PII 的 app + 可选 run_id，拿不到 runId 不编值；
 *   ② 模块加载时 `Sentry.init` 的 `initialScope.tags` 接上这份上下文，且不带身份型 user 字段。
 *
 * 隔离 `~/env` 与 `@sentry/nextjs` 两处边界，不触发真实 env 校验与 Sentry 上报。
 */
import { describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

const captured = vi.hoisted(() => ({ opts: null as unknown }));
vi.mock("@sentry/nextjs", () => ({
  init: (opts: unknown) => {
    captured.opts = opts;
  },
}));
vi.mock("~/env", () => ({
  env: { SENTRY_DSN: "https://public@example.invalid/1", NODE_ENV: "test" },
}));

import { buildServerSentryTags } from "./sentry.server.config";

describe("服务端 Sentry 运行关联上下文（D4）", () => {
  it("有 runId 时带 run_id，没有时不编值；任何情况下都不带身份型 user", () => {
    expect(buildServerSentryTags("a1b2c3")).toEqual({ app: "comfy-app-t3", run_id: "a1b2c3" });
    expect(buildServerSentryTags(null)).toEqual({ app: "comfy-app-t3" });
    expect(buildServerSentryTags("")).toEqual({ app: "comfy-app-t3" });
  });

  it("Sentry.init 的 initialScope.tags 接上这份上下文，且无 user / sendDefaultPii", () => {
    expect(isRecord(captured.opts)).toBe(true);
    if (!isRecord(captured.opts)) {
      return;
    }
    expect(isRecord(captured.opts["initialScope"])).toBe(true);
    if (!isRecord(captured.opts["initialScope"])) {
      return;
    }
    expect(captured.opts["initialScope"]["tags"]).toMatchObject({ app: "comfy-app-t3" });
    expect(captured.opts["initialScope"]["user"]).toBeUndefined();
    expect(captured.opts["sendDefaultPii"]).toBeUndefined();
  });
});
