/* sequential-await: 逐次打满限流窗口预算，顺序等待是判据本身（并发会一次挤满计数） */
import type * as UpdateCheckScan from "~/lib/shell/update-check-scan.server";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { isRecord } from "~/lib/is-record";

const scanState = vi.hoisted(() => ({ fp: "v1" }));

vi.mock("~/lib/shell/update-check-scan.server", async (importOriginal) => {
  const actual = await importOriginal<typeof UpdateCheckScan>();
  return {
    ...actual,
    RECOMPILE_ROOTS: ["watched.rs"],
    RESTART_ROOTS: [".env"],
    scanGroup: () =>
      Promise.resolve(
        new Map([
          [".env", scanState.fp],
          ["watched.rs", scanState.fp],
        ]),
      ),
  };
});

import { GET } from "./route";

function req(fresh = false): NextRequest {
  const url = fresh
    ? "http://127.0.0.1:3100/api/update-check?fresh=1"
    : "http://127.0.0.1:3100/api/update-check";
  return new NextRequest(url, { headers: { host: "127.0.0.1:3100" } });
}

async function bodyOf(fresh = false): Promise<Record<string, unknown>> {
  const res = await GET(req(fresh));
  expect(res.status).toBe(200);
  const raw: unknown = await res.json();
  if (!isRecord(raw)) {
    throw new Error("响应体不是对象");
  }
  return raw;
}

beforeEach(() => {
  resetRateLimitBuckets();
});

describe("GET /api/update-check?fresh=1", () => {
  it("同一 3s 缓存窗口内普通请求读到旧指纹，显式 fresh 读到当前磁盘新状态", async () => {
    scanState.fp = "v1";
    expect((await bodyOf())["armed"]).toBe(false);
    scanState.fp = "v2";
    const cached = await bodyOf();
    expect(cached["dirty"]).toBe(false);
    const fresh = await bodyOf(true);
    expect(fresh["dirty"]).toBe(true);
  });

  it("fresh 仍受重副作用读限流闸约束（超 30 次 → 429）", async () => {
    scanState.fp = "v1";
    for (let i = 0; i < 30; i += 1) {
      expect((await GET(req(true))).status).toBe(200);
    }
    expect((await GET(req(true))).status).toBe(429);
  });
});
