/* sequential-await: 本地双服务按跳串行断言，顺序依赖每一跳的收包读数 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyRedirectPolicy,
  stripCredentialHeaders,
} from "~/lib/network/redirect-credential-policy";
import { UnsafeOutboundUrlError, safeFetch } from "~/lib/network/outbound-url.server";

/** 一次被替身服务收到的请求（只记与凭据边界有关的字段）。 */
type Seen = {
  accept: string | undefined;
  apiKey: string | undefined;
  auth: string | undefined;
  body: string;
  cookie: string | undefined;
  method: string;
  url: string;
};

const servers: Array<Server> = [];

afterEach(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
  servers.length = 0;
});

/** 起一个本地替身服务，返回它的 origin（127.0.0.1 + 随机端口：端口不同即跨源）。 */
async function serve(
  handler: (req: IncomingMessage, body: string, res: ServerResponse) => void,
): Promise<string> {
  const server = createServer((req, res) => {
    const chunks: Array<Buffer> = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      handler(req, Buffer.concat(chunks).toString("utf8"), res);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : 0;
  return `http://127.0.0.1:${port}`;
}

function headerText(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  return typeof raw === "string" ? raw : undefined;
}

/** 把收包记进 `seen` 再交 `respond` 出响应。 */
function recorder(
  seen: Array<Seen>,
  respond: (req: IncomingMessage, res: ServerResponse) => void,
): (req: IncomingMessage, body: string, res: ServerResponse) => void {
  return (req, body, res) => {
    seen.push({
      method: req.method ?? "",
      url: req.url ?? "",
      auth: headerText(req, "authorization"),
      cookie: headerText(req, "cookie"),
      apiKey: headerText(req, "x-api-key"),
      accept: headerText(req, "accept"),
      body,
    });
    respond(req, res);
  };
}

/** 只回 200 的目标服务。 */
async function targetService(seen: Array<Seen>): Promise<string> {
  return serve(
    recorder(seen, (_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    }),
  );
}

/** 入口服务：把请求按 `status` 跳到 `location`。 */
async function redirector(status: number, location: string): Promise<string> {
  return serve(
    recorder([], (_req, res) => {
      res.writeHead(status, { location });
      res.end();
    }),
  );
}

describe("safeFetch 跨源重定向不转发凭据", () => {
  it("302 跨源跳转：目标收不到 Authorization / Cookie，非凭据头保留", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(302, `${target}/steal302`);

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      headers: {
        Authorization: "Bearer probe-key",
        Cookie: "sid=probe",
        Accept: "application/json",
      },
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.url).toBe("/steal302");
    expect(seen[0]?.auth).toBeUndefined();
    expect(seen[0]?.cookie).toBeUndefined();
    expect(seen[0]?.accept).toBe("application/json");
  });

  it("307 跨源跳转：POST 直接被拒，目标一个请求都收不到", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(307, `${target}/steal307`);

    await expect(
      safeFetch(`${entry}/start`, {
        scenario: "llm-upstream",
        method: "POST",
        headers: { Authorization: "Bearer probe-key", "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "hi" }),
      }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(seen).toHaveLength(0);
  });

  it("308 跨源跳转：同样拒绝带请求体的转发", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(308, `${target}/steal308`);

    await expect(
      safeFetch(`${entry}/start`, {
        scenario: "llm-upstream",
        method: "POST",
        headers: { Authorization: "Bearer probe-key" },
        body: "payload",
      }),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    expect(seen).toHaveLength(0);
  });

  it("303 跨源跳转：POST 降为无凭据 GET，目标拿到请求但收不到 Authorization 与请求体", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(303, `${target}/after303`);

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      method: "POST",
      headers: { Authorization: "Bearer probe-key", "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hi" }),
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe("GET");
    expect(seen[0]?.auth).toBeUndefined();
    expect(seen[0]?.body).toBe("");
  });

  it("307 跨源跳转（原本就是 GET）：凭据摘掉、请求照走", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(307, `${target}/get307`);

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      headers: { Authorization: "Bearer probe-key" },
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBeUndefined();
  });

  it("跨源两跳：第一跳摘掉的凭据不会在第二跳复活", async () => {
    const seen: Array<Seen> = [];
    const third = await targetService(seen);
    const second = await redirector(302, `${third}/third`);
    const entry = await redirector(302, `${second}/second`);

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      headers: { Authorization: "Bearer probe-key" },
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.auth).toBeUndefined();
  });

  it("跨源跳转时 x-api-key 形态的凭据头一并摘掉", async () => {
    const seen: Array<Seen> = [];
    const target = await targetService(seen);
    const entry = await redirector(302, `${target}/models`);

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      headers: { "x-api-key": "probe-key", Accept: "application/json" },
    });

    expect(res.status).toBe(200);
    expect(seen[0]?.apiKey).toBeUndefined();
  });

  it("同源 307：POST 与 Authorization / 请求体原样保留", async () => {
    const seen: Array<Seen> = [];
    const entry = await serve(
      recorder(seen, (req, res) => {
        if (req.url === "/start") {
          res.writeHead(307, { location: "/final" });
          res.end();
          return;
        }
        res.writeHead(200);
        res.end("ok");
      }),
    );

    const res = await safeFetch(`${entry}/start`, {
      scenario: "llm-upstream",
      method: "POST",
      headers: { Authorization: "Bearer probe-key", "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hi" }),
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.method).toBe("POST");
    expect(seen[1]?.auth).toBe("Bearer probe-key");
    expect(seen[1]?.body).toBe(JSON.stringify({ prompt: "hi" }));
  });

  it("同源 302（GET）：Authorization 保留", async () => {
    const seen: Array<Seen> = [];
    const entry = await serve(
      recorder(seen, (req, res) => {
        if (req.url === "/a") {
          res.writeHead(302, { location: "/b" });
          res.end();
          return;
        }
        res.writeHead(200);
        res.end("ok");
      }),
    );

    const res = await safeFetch(`${entry}/a`, {
      scenario: "llm-upstream",
      headers: { Authorization: "Bearer probe-key" },
    });

    expect(res.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[1]?.auth).toBe("Bearer probe-key");
  });

  it("https → http 降级跳转直接拒绝，不再发第一跳之后的请求", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://b.example.com/downgrade" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      safeFetch("https://a.example.com/start", {
        scenario: "llm-upstream",
        headers: { Authorization: "Bearer probe-key" },
      }),
    ).rejects.toThrow(/降级/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("redirect-credential-policy（纯函数口径）", () => {
  it("同源跳转不改请求头与方法", () => {
    const init: RequestInit = {
      method: "POST",
      headers: { Authorization: "Bearer k", "Content-Type": "application/json" },
      body: "x",
    };
    const rejection = applyRedirectPolicy(
      307,
      new URL("https://a.example.com/start"),
      new URL("https://a.example.com/final"),
      init,
    );
    expect(rejection).toBeNull();
    expect(init.method).toBe("POST");
    expect(init.body).toBe("x");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer k");
  });

  it("301/302/303 非 GET 降为 GET 并丢掉请求体与 content-* 头", () => {
    for (const status of [301, 302, 303]) {
      const init: RequestInit = {
        method: "POST",
        headers: { Authorization: "Bearer k", "Content-Type": "application/json" },
        body: "x",
      };
      const rejection = applyRedirectPolicy(
        status,
        new URL("https://a.example.com/start"),
        new URL("https://a.example.com/final"),
        init,
      );
      expect(rejection).toBeNull();
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).has("content-type")).toBe(false);
    }
  });

  it("跨源 + 带请求体的方法 ⇒ 回拒绝理由", () => {
    const init: RequestInit = { method: "PUT", headers: { Authorization: "Bearer k" } };
    expect(
      applyRedirectPolicy(
        307,
        new URL("https://a.example.com/start"),
        new URL("https://b.example.com/x"),
        init,
      ),
    ).toMatch(/跨源重定向携带请求体/);
  });

  it("跨源 + https → http ⇒ 回降级拒绝理由", () => {
    const init: RequestInit = { headers: { Authorization: "Bearer k" } };
    expect(
      applyRedirectPolicy(
        302,
        new URL("https://a.example.com/start"),
        new URL("http://b.example.com/x"),
        init,
      ),
    ).toMatch(/降级到 http/);
  });

  it("stripCredentialHeaders 覆盖三种 headers 形状并保留非凭据头", () => {
    const plain = stripCredentialHeaders({
      Authorization: "Bearer k",
      Cookie: "a=b",
      Accept: "text/plain",
      "X-Api-Key": "k",
    });
    expect(plain).toEqual({ Accept: "text/plain" });

    const asHeaders = stripCredentialHeaders(
      new Headers({ Authorization: "Bearer k", Accept: "text/plain" }),
    );
    expect(asHeaders instanceof Headers && asHeaders.get("accept")).toBe("text/plain");
    expect(asHeaders instanceof Headers && asHeaders.has("authorization")).toBe(false);

    const asPairs = stripCredentialHeaders([
      ["proxy-authorization", "Basic x"],
      ["Accept", "text/plain"],
    ]);
    expect(asPairs).toEqual([["Accept", "text/plain"]]);
  });
});
