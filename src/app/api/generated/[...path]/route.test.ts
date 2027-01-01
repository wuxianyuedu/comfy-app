/* sequential-await: 逐项请求坏 CAS 形状并断言状态，顺序执行便于逐条清空桩计数 */
/**
 * `GET /api/generated/[...path]` —— 产物文件流（任意路径读取入口）的边界契约（ISSUE #3827）：
 * 无登录流程，身份解析始终可用；穿越出根 403（`../` 与兄弟目录前缀碰撞分开验）；
 * `Range` 只读要的那一段；读不到 404（不抛 EISDIR/EACCES 原文）；`Content-Type` 走 `contentTypeForPath`，缓存 `private`+`immutable`；Range 三态 206/416/忽略回 200。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Readable } from "node:stream";
import type * as NodeFs from "node:fs";

const {
  stat,
  open,
  createReadStream,
  createdStreams,
  readCalls,
  disk,
  userMock,
  checkArtifactMock,
  auditDeniedMock,
} = vi.hoisted(() => ({
  stat: vi.fn(),
  open: vi.fn(),
  createReadStream: vi.fn(),
  /* 整档分支创建的 Node 流：断言「未消费 body 时也被释放」用它回读生命周期。 */
  createdStreams: [] as Array<{ destroyed: boolean }>,
  /* SAFETY: type assertion reviewed */
  readCalls: [] as Array<{
    length: number;
    position: number;
  }>,
  disk: { bytes: Buffer.from("") },
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  checkArtifactMock: vi.fn<
    () => {
      allowed: boolean;
      projectId: string | null;
      reason: string;
      role: string | null;
      seriesId: string | null;
    }
  >(),
  auditDeniedMock: vi.fn(),
}));

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return { ...actual, promises: { stat, open }, createReadStream };
});
vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);
vi.mock("~/server/lib/storage-authz", () => ({
  auditPermissionDenied: auditDeniedMock,
  createStorageAuthzContext: () =>
    Promise.resolve({
      checkArtifact: checkArtifactMock,
      checkProject: () => ({
        allowed: true,
        exists: true,
        ownerUserId: "user-a",
        projectId: "p",
        reason: "allowed_owner",
        role: "director",
        seriesId: null,
      }),
      seriesIdForProject: () => null,
    }),
}));

import { generatedRoot as generatedRootOf } from "~/lib/media/output-paths";

const ROOT = process.cwd();
/* 产物根从唯一出处取（不在测试里再抄一遍 `<cwd>/generated` 的形状 —— 抄了就会在
 * 搬迁那天变成一条假红：实现没错、断言先旧）。见 `output-paths.test.ts` 里那条
 * 「根不在 public/ 下」的结构判据。 */
const artifactRoot = normalize(generatedRootOf(ROOT));

/** 把平台分隔符统一成正斜杠再比 —— 断言的是语义，不是 path.sep 的形状。 */
function normalize(p: string): string {
  return p.replaceAll("\\", "/");
}

function paramsOf(path: Array<string> | undefined) {
  return { params: Promise.resolve(path === undefined ? {} : { path }) };
}

/** 最小请求桩只实现 GET 用到的 headers 与 signal；用类型守卫替代不安全断言。 */
function isRequestStub(value: unknown): value is NextRequest {
  return typeof value === "object" && value !== null && "headers" in value && "signal" in value;
}

async function get(path: Array<string> | undefined, range?: string) {
  return import("./route").then(({ GET }) =>
    GET(
      new NextRequest("http://x/api/generated", {
        headers: range === undefined ? {} : { range },
      }),
      paramsOf(path),
    ),
  );
}

/** 种一份「磁盘上的文件」：`stat` 报它的长度，`open` 供 Range 分支按位置与长度读，
 * `createReadStream` 供整档分支按需分块（#5039 起不再自建 FileHandle）。 */
function putFile(bytes: Uint8Array | string) {
  disk.bytes = typeof bytes === "string" ? Buffer.from(bytes) : Buffer.from(bytes);
  stat.mockImplementation(() => ({
    isFile: () => true,
    size: disk.bytes.length,
  }));
  open.mockImplementation(() => ({
    read: (buf: Buffer, offset: number, length: number, position: number) => {
      readCalls.push({ length, position });
      disk.bytes.subarray(position, position + length).copy(buf, offset);
      return {
        bytesRead: Math.min(length, Math.max(disk.bytes.length - position, 0)),
        buffer: buf,
      };
    },
    close: () => undefined,
  }));
  createReadStream.mockImplementation(
    (_abs: string, opts: { highWaterMark?: number; signal?: AbortSignal }) => {
      let pos = 0;
      const stream = new Readable({
        read() {
          if (pos >= disk.bytes.length) {
            this.push(null);
            return;
          }
          const end = Math.min(pos + (opts.highWaterMark ?? 64 * 1024), disk.bytes.length);
          this.push(disk.bytes.subarray(pos, end));
          pos = end;
        },
      });
      createdStreams.push(stream);
      if (opts.signal) {
        const onAbort = () => stream.destroy(new Error("aborted"));
        if (opts.signal.aborted) {
          onAbort();
        } else {
          opts.signal.addEventListener("abort", onAbort, { once: true });
        }
      }
      return stream;
    },
  );
}

beforeEach(() => {
  stat.mockReset();
  open.mockReset();
  createReadStream.mockReset();
  createdStreams.length = 0;
  readCalls.length = 0;
  disk.bytes = Buffer.from("");
  userMock.mockReset();
  userMock.mockResolvedValue({ id: "user-a" });
  checkArtifactMock.mockReset();
  checkArtifactMock.mockReturnValue({
    allowed: true,
    projectId: null,
    reason: "unattributed",
    role: null,
    seriesId: null,
  });
  auditDeniedMock.mockReset();
  putFile("0123456789");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("闸门顺序：每一种拒绝都发生在碰磁盘之前", () => {
  it("没有路径段时 404，不去读根目录", async () => {
    const res = await get(undefined);
    expect(res.status).toBe(404);
    expect(stat).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("无会话也可读取产物（无需登录，#3827）", async () => {
    userMock.mockResolvedValueOnce(null);
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(200);
  });

  it("跨系列产物无查看权限 → 403 + 写 permission_denied 审计且不碰磁盘", async () => {
    checkArtifactMock.mockReturnValueOnce({
      allowed: false,
      projectId: "proj_other",
      reason: "cross_series",
      role: "observer",
      seriesId: "series-other",
    });
    const res = await get(["objects", "sha256", "aa", "a".repeat(64)]);
    expect(res.status).toBe(403);
    expect(stat).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(auditDeniedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "view",
        objectType: "artifact",
        path: "/api/generated",
        projectId: "proj_other",
        reason: "cross_series",
        userId: "user-a",
      }),
    );
  });

  it("穿越出产物根 → 403 且不碰磁盘", async () => {
    const res = await get(["..", "..", "..", "etc", "passwd"]);
    expect(res.status).toBe(403);
    expect(stat).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("兄弟目录前缀碰撞（generated-evil）也必须 403", async () => {
    // 只写 `startsWith(root)` 的实现在这条上会放行 —— 它挡住了 `../`，
    // 却把 `<root>-evil/…` 当成「还在根里」。
    const res = await get(["..", "generated-evil", "secret.png"]);
    expect(res.status).toBe(403);
    expect(open).not.toHaveBeenCalled();
  });

  it("路径段解析回根目录本身时不去 open 目录（404，不是 500）", async () => {
    stat.mockImplementation(() => ({ isFile: () => false, size: 0 }));
    const res = await get(["."]);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
    // 目录不该被打开 —— 这一条把「拿 open 去试目录」的写法挡掉
    expect(open).not.toHaveBeenCalled();
  });

  it("fs 的错误原文不许漏进响应", async () => {
    stat.mockRejectedValueOnce(
      Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }),
    );
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("EACCES");
  });
});

describe("整份读（没有 Range）", () => {
  it("命中时回字节流 + 唯一出口决定的 Content-Type + private 长缓存", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    putFile(bytes);
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    const cache = res.headers.get("Cache-Control") ?? "";
    expect(cache).toContain("immutable");
    // 有归属判定之后还标 public，等于让共享缓存把 A 的产物回给 B
    expect(cache).toMatch(/^private\b/);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    // 读的是根目录内的那个文件，不是别处。
    const statArg: unknown = stat.mock.calls[0]?.[0];
    if (typeof statArg !== "string") {
      throw new Error("stat 的首个调用参数不是路径字符串");
    }
    expect(normalize(statArg)).toBe(`${artifactRoot}/t1/a.png`);
    const streamArg: unknown = createReadStream.mock.calls[0]?.[0];
    if (typeof streamArg !== "string") {
      throw new Error("createReadStream 的首个调用参数不是路径字符串");
    }
    expect(normalize(streamArg)).toBe(`${artifactRoot}/t1/a.png`);
  });

  it("Accept-Ranges 在场，客户端才知道可以分段要", async () => {
    const res = await get(["t1", "a.png"]);
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res.headers.get("Content-Range")).toBeNull();
  });

  it("未知扩展名不裸奔：Content-Type 走兜底而不是留空", async () => {
    const res = await get(["t1", "blob.weird"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBeTruthy();
  });

  it("0 字节的产物回 200 空体，而不是被「窗口算不出来」撑成 500", async () => {
    putFile("");
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("短读（文件被裁短）也照常收尾：读到多少发多少，底层流正常结束并释放", async () => {
    // 分块流改写（ISSUE #4252）后，「短读」的契约是：把读到的字节发出去，
    // 读不到更多（EOF）就收尾，不许无限空转。
    createReadStream.mockImplementationOnce(() => {
      const stream = new Readable({
        read() {
          this.push(Buffer.from("01"));
          this.push(null);
        },
      });
      createdStreams.push(stream);
      return stream;
    });
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("01");
    expect(res.headers.get("Content-Range")).toBeNull();
    expect(createdStreams[0]?.destroyed).toBe(true);
  });

  it("整档分支不再 open FileHandle：读完底层流释放，产物不再被自己锁住", async () => {
    const res = await get(["t1", "a.png"]);
    expect(await res.text()).toBe("0123456789");
    /* 没有 FileHandle 对象，Node 26 的 GC finalizer 就没有可报 ERR_INVALID_STATE 的目标。 */
    expect(open).not.toHaveBeenCalled();
    expect(createReadStream).toHaveBeenCalledTimes(1);
    const opts: unknown = createReadStream.mock.calls[0]?.[1];
    expect(opts).toMatchObject({ autoClose: true, highWaterMark: 1024 * 1024 });
    expect(createdStreams[0]?.destroyed).toBe(true);
  });

  it("底层流报错时顺着 Web 流抛给消费方，并确定性释放", async () => {
    createReadStream.mockImplementationOnce(() => {
      const stream = new Readable({
        read() {
          this.destroy(new Error("EIO"));
        },
      });
      createdStreams.push(stream);
      return stream;
    });
    const res = await get(["t1", "a.png"]);
    expect(res.status).toBe(200);
    await expect(res.text()).rejects.toThrow("EIO");
    expect(createdStreams[0]?.destroyed).toBe(true);
  });

  it("响应体从未被消费也不留未关闭句柄：客户端断开时 fd 随流释放（#5039）", async () => {
    const ac = new AbortController();
    // GET 只用到 headers.signal 两处；NextRequest 会另造 signal，这里用最小
    // 请求桩把外部 signal 原样送进去，才能验「断开信号传到干活的流」。
    const stub: unknown = { headers: new Headers(), signal: ac.signal };
    if (!isRequestStub(stub)) {
      throw new Error("最小请求桩缺少 headers / signal");
    }
    const { GET } = await import("./route");
    const res = await GET(stub, paramsOf(["t1", "a.png"]));
    expect(res.status).toBe(200);
    // 整档分支不构造 FileHandle —— 这是旧实现「响应体被丢弃 → GC 抛
    // ERR_INVALID_STATE uncaughtException」的复现点。
    expect(open).not.toHaveBeenCalled();
    expect(createReadStream).toHaveBeenCalledTimes(1);
    const opts: unknown = createReadStream.mock.calls[0]?.[1];
    expect(opts).toMatchObject({ autoClose: true, signal: ac.signal });
    ac.abort();
    // 断开信号传到真正干活的流：未读的 body 也被释放，不靠 GC 兜底。
    expect(createdStreams[0]?.destroyed).toBe(true);
  });

  it("SVG/HTML 等主动内容强制下载并带 CSP sandbox（防同源脚本执行）", async () => {
    putFile("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    const res = await get(["materials", "s1", "images", "x.svg"]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("Content-Disposition")).toBe("attachment");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
  });
});

describe("CAS 逻辑地址 objects/sha256/<前两位>/<完整 sha256>", () => {
  const hash = "ab".repeat(32);

  it("合法 CAS 地址只按规范路径读盘，并按文件头给 Content-Type（对象无扩展名）", async () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    putFile(pngHeader);
    readCalls.length = 0;
    const res = await get(["objects", "sha256", "ab", hash]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngHeader);
    const streamArg: unknown = createReadStream.mock.calls[0]?.[0];
    if (typeof streamArg !== "string") {
      throw new Error("createReadStream 的首个调用参数不是路径字符串");
    }
    expect(normalize(streamArg)).toBe(`${artifactRoot}/objects/sha256/ab/${hash}`);
  });

  it("非规范 CAS 形状（大写 / 前两位不符 / 段数不对）→ 404 且不碰磁盘", async () => {
    for (const bad of [
      ["objects", "sha256", "ab", hash.toUpperCase()],
      ["objects", "sha256", "cd", hash],
      ["objects", "sha256", "ab", "short"],
      ["objects", "sha256", "ab"],
    ]) {
      stat.mockClear();
      open.mockClear();
      const res = await get(bad);
      expect(res.status).toBe(404);
      expect(stat).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    }
  });

  it("CAS 头读取失败时仍按安全默认返回（不抛 500）", async () => {
    putFile(new Uint8Array([1, 2, 3]));
    open.mockImplementationOnce(() => {
      throw new Error("read fail");
    });
    const res = await get(["objects", "sha256", "ab", hash]);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
  });
});

describe("Range：三种结论翻成三个状态码", () => {
  it("合法窗口 → 206 + Content-Range，且**只读那一段**", async () => {
    putFile("0123456789");
    const res = await get(["t1", "a.png"], "bytes=2-5");
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 2-5/10");
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(await res.text()).toBe("2345");
    // 这条是整个支持的目的：读的位置与长度都必须是窗口，不是整份
    expect(readCalls).toEqual([{ length: 4, position: 2 }]);
  });

  it("开放终点读到文件末尾", async () => {
    const res = await get(["t1", "a.png"], "bytes=8-");
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 8-9/10");
    expect(await res.text()).toBe("89");
    expect(readCalls).toEqual([{ length: 2, position: 8 }]);
  });

  it("后缀形式取末尾若干字节", async () => {
    const res = await get(["t1", "a.png"], "bytes=-2");
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 8-9/10");
    expect(await res.text()).toBe("89");
  });

  it("终点超出文件长度时裁到末尾，不回一段不存在的字节", async () => {
    const res = await get(["t1", "a.png"], "bytes=9-99999");
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 9-9/10");
    expect(await res.text()).toBe("9");
    expect(readCalls).toEqual([{ length: 1, position: 9 }]);
  });

  it("起点在末尾之后 → 416 只写总长，且一次都不打开文件", async () => {
    const res = await get(["t1", "a.png"], "bytes=9999-");
    expect(res.status).toBe(416);
    expect(res.headers.get("Content-Range")).toBe("bytes */10");
    expect(open).not.toHaveBeenCalled();
  });

  it("一个字节都没读到（文件被裁到起点之前）→ 404，而不是回一个空体的 206", async () => {
    open.mockImplementationOnce(() => ({
      read: (buf: Buffer) => ({ bytesRead: 0, buffer: buf }),
      close: () => undefined,
    }));
    expect((await get(["t1", "a.png"], "bytes=2-5")).status).toBe(404);
  });

  it("0 字节产物配上 Range → 416（满足不了），不是 206 空体", async () => {
    putFile("");
    const res = await get(["t1", "a.png"], "bytes=0-10");
    expect(res.status).toBe(416);
    expect(res.headers.get("Content-Range")).toBe("bytes */0");
  });

  it.for(["bytes=0-1,2-3", "seconds=1-2", "bytes=abc", "bytes=500-100"])(
    "不认识的形状（%s）→ 忽略并回整份 200，绝不判成 416",
    async (range) => {
      const res = await get(["t1", "a.png"], range);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("0123456789");
      expect(res.headers.get("Content-Range")).toBeNull();
      // 忽略 = 走整档流一次，不是走 Range 分支读一段
      expect(createReadStream).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
    },
  );

  it("416 也带 Cache-Control 与 Accept-Ranges（分段能力与这一次满不满足无关）", async () => {
    const res = await get(["t1", "a.png"], "bytes=9999-");
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res.headers.get("Cache-Control")).toMatch(/^private\b/);
  });

  it("文件在一次请求内被换短：按实际读到的字节回，别让长度比正文长", async () => {
    open.mockImplementationOnce(() => ({
      read: (buf: Buffer, offset: number) => {
        // 只给得出 2 个字节，尽管要 6 个（同名产物被重新生成的那一刻）
        Buffer.from("ab").copy(buf, offset);
        return { bytesRead: 2, buffer: buf };
      },
      close: () => undefined,
    }));
    const res = await get(["t1", "a.png"], "bytes=0-5");
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("ab");
    // 关键不是长度数字，而是**承诺与实际必须一致**：窗口按实际读到的字节一起收窄，
    // 不许出现「Content-Range 说 6 个字节、body 只有 2 个」。
    expect(res.headers.get("Content-Range")).toBe("bytes 0-1/10");
  });
});
