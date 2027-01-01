/**
 * `POST /api/console/run` 的准入判据（监听地址那道）。
 *
 * 钉的是**非回环监听下的伪造 Host**：远程客户端带 `Host: 127.0.0.1:<port>` 且不带
 * `Origin` 时，请求头判据（`isLoopbackRequest`）必然放行 —— 它是客户端自报的。
 * 只有「本服务是不是只绑在回环上」答得出来，所以那一道必须排在最前、且缺失即拒。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireRequestUser } = vi.hoisted(() => ({
  requireRequestUser: vi.fn<() => Promise<{ id: string } | null>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory18(
    requireRequestUser,
  ),
);

import { LISTEN_HOST_ENV_KEY } from "~/lib/console/console-guard";

import { POST } from "./route";

/** 远程客户端能构造出的最有利形状：回环 Host、不带 Origin（`isLoopbackRequest` 会放行）。 */
const forgedLocalRequest = (): NextRequest =>
  new NextRequest("http://127.0.0.1:3100/api/console/run", {
    method: "POST",
    headers: { host: "127.0.0.1:3100", "content-type": "application/json" },
    body: JSON.stringify({ command: "node -e 0" }),
  });

/** 本用例只改这一个键：每次自己收尾，别让残留值串到别的用例。 */
const originalListenHost = process.env["COMFYAPP_LISTEN_HOST"];

/** 「读不到监听地址」= 键不在环境里（不是空串：空串走另一条判据）。 */
function clearListenHost(): void {
  Reflect.deleteProperty(process.env, LISTEN_HOST_ENV_KEY);
}

beforeEach(() => {
  requireRequestUser.mockReset();
  requireRequestUser.mockResolvedValue({ id: "u-1" });
  clearListenHost();
});

afterEach(() => {
  if (originalListenHost === undefined) {
    clearListenHost();
    return;
  }
  process.env[LISTEN_HOST_ENV_KEY] = originalListenHost;
});

describe("POST /api/console/run 的监听地址闸", () => {
  it("非回环监听下，带伪造回环 Host 且无 Origin 的请求也被拒（403 non-loopback-listen）", async () => {
    process.env[LISTEN_HOST_ENV_KEY] = "0.0.0.0";
    const res = await POST(forgedLocalRequest());
    expect(res.status).toBe(403);
    const body: unknown = await res.json();
    expect(JSON.stringify(body)).toContain("non-loopback-listen");
    expect(JSON.stringify(body)).toContain("0.0.0.0");
    // 拒绝发生在任何后续闸之前：没有进会话查询，也没有起进程。
    expect(requireRequestUser).not.toHaveBeenCalled();
  });

  it("读不到监听地址（未注入）同样 403，不判放行", async () => {
    const res = await POST(forgedLocalRequest());
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain(LISTEN_HOST_ENV_KEY);
    expect(requireRequestUser).not.toHaveBeenCalled();
  });

  it("回环监听下本机请求照常往后走（不被监听地址闸拦）", async () => {
    process.env[LISTEN_HOST_ENV_KEY] = "127.0.0.1";
    requireRequestUser.mockResolvedValue(null);
    const res = await POST(forgedLocalRequest());
    // 落到会话闸（401）而不是 403 → 说明两道本机判定都没挡它。
    expect(res.status).toBe(401);
    expect(requireRequestUser).toHaveBeenCalledTimes(1);
  });

  it("回环监听但 Host 不是回环（DNS rebinding 那一族）仍 403 remote-request", async () => {
    process.env[LISTEN_HOST_ENV_KEY] = "127.0.0.1";
    const res = await POST(
      new NextRequest("http://evil.example/api/console/run", {
        method: "POST",
        headers: { host: "evil.example", "content-type": "application/json" },
        body: JSON.stringify({ command: "node -e 0" }),
      }),
    );
    expect(res.status).toBe(403);
    expect(JSON.stringify(await res.json())).toContain("remote-request");
    expect(requireRequestUser).not.toHaveBeenCalled();
  });
});
