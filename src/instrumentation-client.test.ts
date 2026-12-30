/**
 * 客户端 Sentry 崩溃上报的脱敏判据（台账 P0-3）。
 *
 * 钉住 `redactClientSentryEvent`（07 §7.18.2.1 值形状守卫 + 认证头剥离）：
 * 崩溃上下文里夹带的 cookie / authorization / PEM / JWT / 高熵串必须就地擦掉，
 * 同时保留 Sentry event 的文本结构与可读文案。
 */
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

import { redactClientSentryEvent } from "./instrumentation-client";

/** 高熵串：≥ 24 位、自带数字、Shannon 熵 ≥ 3.5（与 redact-secret 同口径）。 */
const HIGH_ENTROPY = "aB3dE6gH9jK2mN5pQ8rS1tU4vW7xY0z";

describe("redactClientSentryEvent：客户端崩溃事件脱敏", () => {
  it("删认证头，就地擦 message / exception / extra / request.data / breadcrumbs 里的密钥形状", () => {
    const event: {
      breadcrumbs: Array<{ message: string }>;
      exception: { values: Array<{ value: string }> };
      extra: Record<string, unknown>;
      message: string;
      request: { data: Record<string, unknown>; headers: Record<string, string> };
    } = {
      message: `崩溃：token=${HIGH_ENTROPY}`,
      exception: {
        values: [
          /* 占位 JWT：命中 redact-secret 的脱敏正则，但不是凭据判据的严格三段式真形状。 */
          { value: "bad jwt eyJhbGciOiJIUzI1NiJ9.payload-not-for-production.signature_abc123" },
        ],
      },
      extra: {
        prompt: "正常的提示词原文",
        secret: HIGH_ENTROPY,
        nested: { pem: "-----BEGIN RSA PRIVATE KEY-----" },
      },
      request: {
        headers: { cookie: "session=xyz", authorization: "Bearer abc", "x-request-id": "req-1" },
        data: { apiKey: HIGH_ENTROPY, keep: "ok" },
      },
      breadcrumbs: [{ message: `step failed with ${HIGH_ENTROPY}` }, { message: "用户点了重试" }],
    };
    const out = redactClientSentryEvent(event);
    expect(out).toBe(event);
    expect(out.message).toBe("崩溃：token=[Redacted]");
    expect(out.exception?.values?.[0]?.value).toContain("[Redacted]");
    expect(out.extra?.["prompt"]).toBe("正常的提示词原文");
    expect(out.extra?.["secret"]).toBe("[Redacted]");
    const nested = out.extra?.["nested"];
    expect(isRecord(nested) && nested["pem"]).toContain("[Redacted]");
    expect(out.request?.headers).toEqual({ "x-request-id": "req-1" });
    expect(out.request?.data).toEqual({ apiKey: "[Redacted]", keep: "ok" });
    expect(out.breadcrumbs?.[0]?.message).toBe("step failed with [Redacted]");
    expect(out.breadcrumbs?.[1]?.message).toBe("用户点了重试");
  });

  it("空事件与缺字段不报错", () => {
    expect(redactClientSentryEvent({})).toEqual({});
    expect(redactClientSentryEvent({ request: {} })).toEqual({ request: {} });
  });
});
