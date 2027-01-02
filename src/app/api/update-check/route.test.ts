// `/api/update-check` 的契约：响应形状稳定（前端 `use-update-check` 据此弹
// 「重启/重编壳生效」的安静提示），首轮只建档、不当作检测到更新。
// 实现注：扫描是 fs.promises 异步版（ISSUE #4203，不再阻塞事件循环）。

/* sequential-await: 逐次打满窗口预算，顺序等待是判据本身（并发会一次挤满计数） */
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { isRecord } from "~/lib/is-record";

import { GET } from "./route";

/** 本机界面同源形态的请求（`Host` 必须是回环：闸按它判「是不是本机调用」）。 */
function localRequest(): NextRequest {
  return new NextRequest("http://127.0.0.1:3100/api/update-check", {
    headers: { host: "127.0.0.1:3100" },
  });
}

async function get(): Promise<Record<string, unknown>> {
  const res = await GET(localRequest());
  expect(res.status).toBe(200);
  const raw: unknown = await res.json();
  if (!isRecord(raw)) {
    throw new Error("响应体不是对象");
  }
  return raw;
}

describe("GET /api/update-check", () => {
  it("首轮建档：armed=false、dirty=false，两组各带 key/label/hint 与 files 数组", async () => {
    const body = await get();
    expect(body["ok"]).toBe(true);
    expect(body["armed"]).toBe(false);
    expect(body["dirty"]).toBe(false);
    const groupsRaw = body["groups"];
    if (!Array.isArray(groupsRaw)) {
      throw new Error("groups 不是数组");
    }
    const groups = groupsRaw.filter((g): g is Record<string, unknown> => isRecord(g));
    expect(groups.map((g) => g["key"])).toEqual(["restart", "recompile"]);
    for (const g of groups) {
      expect(typeof g["label"]).toBe("string");
      expect(typeof g["hint"]).toBe("string");
      expect(g["dirty"]).toBe(false);
      expect(Array.isArray(g["files"])).toBe(true);
    }
  });

  it("第二轮起基线已建立（armed=true），不误报更新", async () => {
    const body = await get();
    expect(body["armed"]).toBe(true);
    expect(body["dirty"]).toBe(false);
  });
});

/* ── 重副作用 GET 的两道闸（跨站 / 非回环 → 限流）──────────────
 * 这条 GET 每次要对 RESTART_ROOTS / RECOMPILE_ROOTS 做文件指纹扫描，成本随仓库
 * 规模增长；跨站页面用 `<img>` / 导航（无 Origin）也能反复触发它。 */

/** 带自定义头的同源请求（造跨站 / 非回环那一形）。 */
function requestWith(headers: Record<string, string>): NextRequest {
  return new NextRequest("http://127.0.0.1:3100/api/update-check", {
    headers: { host: "127.0.0.1:3100", ...headers },
  });
}

describe("GET /api/update-check —— 跨站与限流", () => {
  it("带 Origin 的跨站请求 → 403", async () => {
    const res = await GET(requestWith({ origin: "https://evil.example" }));
    expect(res.status).toBe(403);
  });

  it("没有 Origin 但 Sec-Fetch-Site: cross-site → 403", async () => {
    const res = await GET(requestWith({ "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
  });

  it("Host 不是回环（同网段直连压测）→ 403", async () => {
    const res = await GET(requestWith({ host: "192.168.1.20:3100" }));
    expect(res.status).toBe(403);
  });

  it("窗口内超过 30 次 → 429", async () => {
    resetRateLimitBuckets();
    for (let i = 0; i < 30; i += 1) {
      expect((await GET(localRequest())).status).toBe(200);
    }
    expect((await GET(localRequest())).status).toBe(429);
  });
});
