/* sequential-await: 顺序依赖：后一步要用前一步的结果（串行路径） */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { describe, expect, it, vi, beforeEach } from "vitest";
import { lookup } from "node:dns/promises";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(),
}));

import {
  UnsafeOutboundUrlError,
  assertSafeOutboundUrl,
  isUnsafeOutboundUrlError,
  safeFetch,
} from "~/lib/network/outbound-url.server";

const lookupMock = vi.mocked(lookup);

/** 设定 `dns.lookup(all: true)` 的 mock 结果：返回类型在 @types/node 里是重载联合，只能按数组形态喂一次断言。 */
function mockLookupAddresses(records: Array<{ address: string; family: number }>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- dns.lookup(all) 的返回类型是重载联合，mock 只能按数组形态喂
  lookupMock.mockResolvedValue(records as unknown as Awaited<ReturnType<typeof lookup>>);
}

beforeEach(() => {
  lookupMock.mockReset();
  mockLookupAddresses([{ address: "93.184.216.34", family: 4 }]);
  vi.unstubAllGlobals();
});

describe("assertSafeOutboundUrl（统一出网约束，#3904/#4052）", () => {
  it("仅允许 http/https", async () => {
    await expect(
      assertSafeOutboundUrl("file:///etc/passwd", "remote-media"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    await expect(assertSafeOutboundUrl("ftp://example.com/a.png", "remote-media")).rejects.toThrow(
      /http\/https/,
    );
    await expect(assertSafeOutboundUrl("gopher://x/1", "llm-upstream")).rejects.toThrow(
      /http\/https/,
    );
  });

  it("格式非法/缺主机名/含内嵌凭据时拒绝", async () => {
    await expect(assertSafeOutboundUrl("not a url", "remote-media")).rejects.toThrow(/格式无效/);
    await expect(
      assertSafeOutboundUrl("https://user:pass@api.example.com/v1", "llm-upstream"),
    ).rejects.toThrow(/内嵌凭据/);
  });

  it("llm-upstream 允许回环与私网（本地/配置化服务），但拦链路本地与元数据", async () => {
    await expect(
      assertSafeOutboundUrl("http://127.0.0.1:11434/v1", "llm-upstream"),
    ).resolves.toContain("127.0.0.1");
    await expect(
      assertSafeOutboundUrl("http://localhost:11434/v1", "llm-upstream"),
    ).resolves.toContain("localhost");
    await expect(
      assertSafeOutboundUrl("http://10.0.0.8:8080/v1", "llm-upstream"),
    ).resolves.toContain("10.0.0.8");
    await expect(assertSafeOutboundUrl("http://192.168.1.9/v1", "llm-upstream")).resolves.toContain(
      "192.168.1.9",
    );
    await expect(assertSafeOutboundUrl("http://172.16.0.2/v1", "llm-upstream")).resolves.toContain(
      "172.16.0.2",
    );

    await expect(
      assertSafeOutboundUrl("http://169.254.169.254/latest/meta-data/", "llm-upstream"),
    ).rejects.toThrow(/链路本地|元数据/);
    await expect(assertSafeOutboundUrl("http://169.254.10.20/x", "llm-upstream")).rejects.toThrow(
      /链路本地|元数据/,
    );
    await expect(
      assertSafeOutboundUrl("http://metadata.google.internal/", "llm-upstream"),
    ).rejects.toThrow(/元数据|内部/);
  });

  it("remote-media 拦截回环、私网、链路本地与元数据目标", async () => {
    const blocked = [
      "http://127.0.0.1/a.png",
      "http://localhost/a.png",
      "http://10.1.2.3/a.png",
      "http://192.168.0.2/a.png",
      "http://172.20.1.1/a.png",
      "http://169.254.169.254/latest/meta-data/",
      "http://100.64.0.1/a.png",
      "http://0.0.0.0/a.png",
      "http://[::1]/a.png",
    ];
    for (const url of blocked) {
      await expect(assertSafeOutboundUrl(url, "remote-media")).rejects.toBeInstanceOf(
        UnsafeOutboundUrlError,
      );
    }
  });

  it("remote-media 允许解析到公网地址的域名", async () => {
    mockLookupAddresses([{ address: "93.184.216.34", family: 4 }]);
    await expect(
      assertSafeOutboundUrl("https://cdn.example.com/img.png", "remote-media"),
    ).resolves.toContain("cdn.example.com");
  });

  it("域名解析到私网/链路本地地址时按场景拒绝", async () => {
    mockLookupAddresses([{ address: "192.168.1.5", family: 4 }]);
    await expect(
      assertSafeOutboundUrl("https://img.example.com/a.png", "remote-media"),
    ).rejects.toThrow(/内网|私有/);

    mockLookupAddresses([{ address: "169.254.169.254", family: 4 }]);
    await expect(
      assertSafeOutboundUrl("https://api.example.com/v1", "llm-upstream"),
    ).rejects.toThrow(/链路本地|元数据/);
  });

  it("DNS 解析失败不按 SSRF 拒绝（交给实际连接报错）", async () => {
    lookupMock.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(
      assertSafeOutboundUrl("https://no-such-host.invalid/v1", "llm-upstream"),
    ).resolves.toContain("no-such-host.invalid");
  });

  it("isUnsafeOutboundUrlError 只认约束错误", () => {
    expect(isUnsafeOutboundUrlError(new UnsafeOutboundUrlError("x"))).toBe(true);
    expect(isUnsafeOutboundUrlError(new Error("x"))).toBe(false);
    expect(isUnsafeOutboundUrlError("x")).toBe(false);
  });
});

describe("safeFetch（逐跳校验重定向，#3904/#4052）", () => {
  it("跟随到合法目标的重定向", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://b.example.com/final" } }),
      )
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await safeFetch("https://a.example.com/start", { scenario: "remote-media" });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("重定向到内网/元数据目标时拦截", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      safeFetch("https://a.example.com/start", { scenario: "remote-media" }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("重定向次数超限时拒绝", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: "https://a.example.com/next" } }),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      safeFetch("https://a.example.com/start", { scenario: "llm-upstream", maxRedirects: 2 }),
    ).rejects.toThrow(/重定向次数/);
  });

  it("未传 signal 时注入兜底超时（ISSUE #4205）", async () => {
    const fetchMock = vi
      .fn<(input: unknown, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await safeFetch("https://a.example.com/start", { scenario: "remote-media" });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("显式传了 signal 时不覆盖（调用方自己的预算优先）", async () => {
    const fetchMock = vi
      .fn<(input: unknown, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await safeFetch("https://a.example.com/start", {
      scenario: "remote-media",
      signal: controller.signal,
    });
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.signal).toBe(controller.signal);
  });
});

/** 取监听端口（`address()` 的联合类型收窄，不做类型断言）。 */
function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("本地服务没有取到端口");
  }
  return address.port;
}

/** 起一个只听 127.0.0.1 的本地 HTTP 服务，把收到的 Host 头记下来。 */
async function startLocalServer(hosts: Array<string>): Promise<{ port: number; server: Server }> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    hosts.push(req.headers.host ?? "");
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return { port: portOf(server), server };
}

async function stopLocalServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

describe("连接层钉住已校验的解析结果（DNS 重绑定 / TOCTOU）", () => {
  it("域名解析出的地址就是连接层用的那份：不再二次解析", async () => {
    const hosts: Array<string> = [];
    const { server, port } = await startLocalServer(hosts);
    mockLookupAddresses([{ address: "127.0.0.1", family: 4 }]);
    try {
      const res = await safeFetch(`http://pinned.invalid:${port}/x`, { scenario: "llm-upstream" });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
      // 只解析一次：校验那一次。若连接层自己又解析，`.invalid` 域名必然失败。
      expect(lookupMock).toHaveBeenCalledTimes(1);
      // URL 主机名保持不变（Host / TLS SNI / 证书校验仍按原域名走）
      expect(hosts).toEqual([`pinned.invalid:${port}`]);
    } finally {
      await stopLocalServer(server);
    }
  });

  it("重定向的每一跳各自重新校验并重新钉住", async () => {
    const hosts: Array<string> = [];
    const { server, port } = await startLocalServer(hosts);
    const redirector = createServer((_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(302, { location: `http://second.invalid:${port}/final` });
      res.end();
    });
    await new Promise<void>((resolve) => {
      redirector.listen(0, "127.0.0.1", resolve);
    });
    const redirectPort = portOf(redirector);
    mockLookupAddresses([{ address: "127.0.0.1", family: 4 }]);
    try {
      const res = await safeFetch(`http://first.invalid:${redirectPort}/start`, {
        scenario: "llm-upstream",
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
      expect(lookupMock).toHaveBeenCalledTimes(2);
      expect(hosts).toEqual([`second.invalid:${port}`]);
    } finally {
      redirector.closeAllConnections();
      await new Promise<void>((resolve) => {
        redirector.close(() => {
          resolve();
        });
      });
      await stopLocalServer(server);
    }
  });

  it("解析失败被钉住：不再放行让 fetch 二次解析（报的是连接错误，不是绕过）", async () => {
    lookupMock.mockRejectedValue(new Error("ENOTFOUND"));
    await expect(
      safeFetch("http://no-such-host.invalid/x", { scenario: "llm-upstream" }),
    ).rejects.not.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(lookupMock).toHaveBeenCalledTimes(1);
  });

  it("localhost 也钉住回环地址，不依赖连接层再解析一次", async () => {
    const hosts: Array<string> = [];
    const { server, port } = await startLocalServer(hosts);
    try {
      const res = await safeFetch(`http://localhost:${port}/x`, { scenario: "llm-upstream" });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
      // localhost 是特例分支（不走 dns.lookup），地址由钉住的那份给出
      expect(lookupMock).not.toHaveBeenCalled();
      expect(hosts).toEqual([`localhost:${port}`]);
    } finally {
      await stopLocalServer(server);
    }
  });
});

describe("内嵌 IPv4 的 IPv6 前缀与解析结果分类", () => {
  it("remote-media 拦截内嵌回环/内网的 IPv6 过渡前缀", async () => {
    const blocked = [
      "http://[::127.0.0.1]/a.png",
      "http://[::7f00:1]/a.png",
      "http://[64:ff9b::7f00:1]/a.png",
      "http://[64:ff9b::a00:1]/a.png",
      "http://[2002:7f00:1::]/a.png",
      "http://[2002:a00:1::1]/a.png",
      "http://[::ffff:169.254.169.254]/a.png",
      "http://[::ffff:0:7f00:1]/a.png",
      "http://[2001:db8::1]/a.png",
      "http://[fec0::1]/a.png",
    ];
    for (const url of blocked) {
      await expect(assertSafeOutboundUrl(url, "remote-media")).rejects.toBeInstanceOf(
        UnsafeOutboundUrlError,
      );
    }
  });

  it("remote-media 放行可路由的 IPv6 全局单播", async () => {
    await expect(
      assertSafeOutboundUrl("http://[2606:2800:220:1:248:1893:25c8:1946]/a.png", "remote-media"),
    ).resolves.toContain("2606:2800");
  });

  it("域名解析到内嵌回环的 IPv6 地址时按场景拒绝", async () => {
    mockLookupAddresses([{ address: "64:ff9b::7f00:1", family: 6 }]);
    await expect(
      assertSafeOutboundUrl("https://img.example.com/a.png", "remote-media"),
    ).rejects.toThrow(/回环/);
  });
});
