// CSP 违规上报端点的行为判据（形状判据在 `tests/app-metadata-and-csp-shape.test.ts`，
// 这里钉的是「两种上报形状都能读出来」与「坏输入不炸」）。
import { describe, expect, it } from "vitest";

import { extractViolation, POST } from "./route";

const CLASSIC = {
  "csp-report": {
    "document-uri": "http://127.0.0.1:3100/workspace",
    "violated-directive": "script-src",
    "blocked-uri": "inline",
    "source-file": "http://127.0.0.1:3100/_next/static/chunk.js",
    "line-number": 12,
  },
};

describe("extractViolation", () => {
  it("report-uri 的经典形状（csp-report 包裹）", () => {
    const violation = extractViolation(CLASSIC);
    expect(violation).not.toBeNull();
    expect(violation?.["violated-directive"]).toBe("script-src");
  });

  it("Reporting API 的批量形状（数组 + body）", () => {
    const violation = extractViolation([
      { type: "csp-violation", body: { "effective-directive": "img-src" } },
    ]);
    expect(violation?.["effective-directive"]).toBe("img-src");
  });

  it("非对象 / 空数组 / 缺 body 一律回 null（不猜）", () => {
    expect(extractViolation(null)).toBeNull();
    expect(extractViolation("text")).toBeNull();
    expect(extractViolation([])).toBeNull();
    expect(extractViolation([{ type: "csp-violation" }])).toBeNull();
    expect(extractViolation({})).toBeNull();
  });
});

describe("POST", () => {
  it("坏 JSON 只回 204（上报是旁路，不把错误丢回页面）", async () => {
    const res = await POST(
      new Request("http://127.0.0.1:3100/api/csp-report", {
        method: "POST",
        headers: { host: "127.0.0.1:3100" },
        body: "not-json",
      }),
    );
    expect(res.status).toBe(204);
  });

  it("跨站 Origin 被同源闸挡下（不吞成 204）", async () => {
    const res = await POST(
      new Request("http://127.0.0.1:3100/api/csp-report", {
        method: "POST",
        headers: { host: "127.0.0.1:3100", origin: "https://evil.example" },
        body: JSON.stringify(CLASSIC),
      }),
    );
    expect(res.status).toBe(403);
  });
});
