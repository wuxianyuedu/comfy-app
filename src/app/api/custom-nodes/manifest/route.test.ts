/**
 * `/api/custom-nodes/manifest` 的闸门与三相出口 —— 浏览器侧注册表唯一灌入源。事故形状：handler 曾
 * 被删而客户端 `fetch` 留着，404 让注册表恒空、界面无一处说「清单没拿到」（台账 E9）。
 * mock 边界：`request-user` 与 `custom-nodes-manifest.server` 只判「相 → HTTP」这一跳（桩件给的是相本身）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";

const { userMock, readMock, pathMock } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  readMock: vi.fn(),
  pathMock: vi.fn(() => String.raw`C:\repo\src\generated\customNodes.manifest.json`),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);
vi.mock("~/lib/comfyui/custom-nodes-manifest.server", () => ({
  readCustomNodesManifest: readMock,
  customNodesManifestPath: pathMock,
}));

import { GET } from "./route";

/** 只有 `{ error: { code, message } }` 这一种形状才继续；否则直接让用例失败。 */
function errorOf(body: unknown): { code: string; message: string } {
  if (!isRecord(body) || !isRecord(body["error"])) {
    throw new Error("响应体缺少 error 对象");
  }
  const { code, message } = body["error"];
  if (typeof code !== "string" || typeof message !== "string") {
    throw new Error("error.code / error.message 不是字符串");
  }
  return { code, message };
}

beforeEach(() => {
  userMock.mockReset();
  userMock.mockResolvedValue({ id: "user-a" });
  readMock.mockReset();
});

describe("会话闸 —— 拒绝必须发生在读盘之前", () => {
  it("未登录 → 401，且一次磁盘都没碰", async () => {
    userMock.mockResolvedValueOnce(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: { code: "auth.required" },
    });
    expect(readMock).not.toHaveBeenCalled();
  });

  /* 清单里带 `packages[*].path` 与 `sources`：本机绝对路径 + 装了哪些包，
   * 那就是一份机器画像。口径同产物读取口（台账 A13 那一族）——
   * 响应取决于「你是谁」就不许公开，`public` 等于让共享缓存代读。 */
  it("成功响应是 private：共享缓存不能替别人留一份画像", async () => {
    readMock.mockReturnValue({ kind: "ok", text: "{}", stamp: "2:1" });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("private");
  });
});

describe("三相比两相：404 与 500 是两件事", () => {
  it("missing → 404 + 稳定码 custom_nodes.manifest_missing", async () => {
    readMock.mockReturnValue({ kind: "missing" });
    const res = await GET();
    expect(res.status).toBe(404);
    const raw: unknown = await res.json();
    const body = errorOf(raw);
    expect(body.code).toBe("custom_nodes.manifest_missing");
    // 话里要能行动：告诉用户去哪儿生成，而不是只说「不存在」
    expect(body.message).toContain("解析");
  });

  it("unreadable → 500 + custom_nodes.manifest_unreadable，并带上 errno", async () => {
    readMock.mockReturnValue({ kind: "unreadable", detail: "EISDIR" });
    const res = await GET();
    expect(res.status).toBe(500);
    const raw: unknown = await res.json();
    const body = errorOf(raw);
    expect(body.code).toBe("custom_nodes.manifest_unreadable");
    expect(body.message).toContain("EISDIR");
  });

  it("两相的码互不相同：客户端按码分档说话，混了就等于没分", async () => {
    readMock.mockReturnValue({ kind: "missing" });
    const missingRaw: unknown = await (await GET()).json();
    const missing = errorOf(missingRaw);
    readMock.mockReturnValue({ kind: "unreadable", detail: "EACCES" });
    const unreadableRaw: unknown = await (await GET()).json();
    const unreadable = errorOf(unreadableRaw);
    expect(missing.code).not.toBe(unreadable.code);
  });

  it("缺清单时不回 200 + 空对象 —— 那是把 0 冒充成「解析出 0 个」", async () => {
    readMock.mockReturnValue({ kind: "missing" });
    const res = await GET();
    expect(res.status).not.toBe(200);
  });
});

describe("成功路径：原文直出，不经第二轮解析", () => {
  it("200 + 原文逐字 + application/json", async () => {
    const text = '{"nodes":{"KSampler":{"displayName":"K 采样器"}}}';
    readMock.mockReturnValue({ kind: "ok", text, stamp: "123:456" });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(text);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });

  /* `no-store` 是这条链正确性的一部分：解析器写完文件后客户端立刻重取，
   * 任何一条中间缓存把旧清单当成新答案，复现的就是本次事故的形状（恒空 / 恒旧）。
   * 摘要端点用 (size, mtime) 指纹做服务端短路缓存是安全的，那份思路搬到这里不安全。 */
  it("Cache-Control 精确是 `private, no-store`，不许退化成 max-age", async () => {
    readMock.mockReturnValue({ kind: "ok", text: "{}", stamp: null });
    const res = await GET();
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Cache-Control")).not.toMatch(/max-age/);
  });

  it("指纹为 null 的一次读取照样回原文：能不能进缓存是调用方的事", async () => {
    // 反证：handler 若拿 stamp 当「读到没读到」的判据，这一格会被误判成故障。
    readMock.mockReturnValue({ kind: "ok", text: '{"nodes":{}}', stamp: null });
    const res = await GET();
    expect(res.status).toBe(200);
  });

  it("空清单（解析器一个节点都没找到）回的是原文，不是 404", async () => {
    // 「解析出 0 个」是合法结果；把它回成 404 就把它并回了「还没解析过」。
    readMock.mockReturnValue({
      kind: "ok",
      text: '{"nodes":{}}',
      stamp: "11:1",
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"nodes":{}}');
  });
});

describe("构建期取数口径", () => {
  it("不再导出旧 route segment config（Cache Components）", async () => {
    const mod = await import("./route");
    expect("dynamic" in mod).toBe(false);
    expect("runtime" in mod).toBe(false);
  });

  it("两次请求各读一次盘（没有隐藏的模块级缓存）", async () => {
    readMock.mockReturnValue({ kind: "ok", text: "{}", stamp: "2:1" });
    await GET();
    await GET();
    expect(readMock).toHaveBeenCalledTimes(2);
  });
});
