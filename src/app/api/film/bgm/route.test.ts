/**
 * `/api/film/bgm` 上传口的闸门用例（此前零执行者）：唯一「把用户给的文件直接写进产物根」的 REST 口，落点收在 `filmBgmRoot()`。
 * 断言把 `process.cwd()` 顶到临时目录 —— 谁再手写一份落点就会写到临时目录之外，当场看得见（台账 A8 第二段）。
 * mock 边界：`fs`（内存假象，写与 mkdir 调用都记下 ——「拒绝发生在落盘之前」是要断言的事）、`request-user`（鉴权两态）。
 */
import { NextRequest } from "next/server";
import type * as NodeFs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import { isRecord } from "~/lib/is-record";

const { userMock, writes } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  writes: {
    /* SAFETY: 类型断言已复核 */
    mkdir: [] as Array<string>,
    /* SAFETY: 类型断言已复核 */
    writeFile: [] as Array<string>,
  },
}));

vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return {
    ...actual,
    promises: {
      mkdir: (dir: string) => {
        writes.mkdir.push(dir);
      },
      writeFile: (file: string) => {
        writes.writeFile.push(file);
      },
    },
  };
});
vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);

import { GET, POST } from "./route";
import { filmBgmRoot, generatedRoot } from "~/lib/media/output-paths";

const TMP = path.resolve(`${path.sep}bgm-test-root`);
const cwdSpy = vi.spyOn(process, "cwd");

beforeEach(() => {
  writes.mkdir.length = 0;
  writes.writeFile.length = 0;
  userMock.mockResolvedValue({ id: "user-a" });
  cwdSpy.mockReturnValue(TMP);
});

afterEach(() => {
  cwdSpy.mockClear();
});

/** handler 只要 `formData()`，用真 NextRequest 顶替。 */
function reqWith(form: FormData): NextRequest {
  return new NextRequest("http://localhost/api/film/bgm", {
    method: "POST",
    headers: { host: "localhost" },
    body: form,
  });
}

function audioForm(name: string, type: string, bytes = "ID3"): FormData {
  const form = new FormData();
  form.set("file", new File([bytes], name, { type }));
  return form;
}

describe("POST /api/film/bgm", () => {
  it("成功的落点由 filmBgmRoot() 派生：文件名带 bgm- 前缀，后缀不重复", async () => {
    const res = await POST(reqWith(audioForm("主题曲.mp3", "audio/mpeg")));
    expect(res.status).toBe(200);
    const raw: unknown = await res.json();
    if (!isRecord(raw) || typeof raw["name"] !== "string") {
      throw new Error("响应体缺少 name");
    }
    const { name } = raw;
    expect(writes.mkdir).toEqual([filmBgmRoot(generatedRoot(TMP))]);
    expect(writes.writeFile).toEqual([path.join(filmBgmRoot(), name)]);
    expect(name).toMatch(/^bgm-[0-9a-z-]+_主题曲\.mp3$/);
  });

  it("无会话 → 401，且一次都不碰磁盘", async () => {
    userMock.mockResolvedValue(null);
    const res = await POST(reqWith(audioForm("a.mp3", "audio/mpeg")));
    expect(res.status).toBe(401);
    expect(writes.writeFile).toEqual([]);
  });

  it("白名单外的类型 → 400，且不落盘", async () => {
    const res = await POST(reqWith(audioForm("evil.exe", "application/x-msdownload")));
    expect(res.status).toBe(400);
    expect(writes.writeFile).toEqual([]);
  });

  it("伪装后缀 / 内容与声明类型不一致 → 400，且不落盘", async () => {
    const evilExt = await POST(reqWith(audioForm("evil.svg", "audio/mpeg")));
    expect(evilExt.status).toBe(400);
    const disguised = await POST(reqWith(audioForm("song.mp3", "audio/mpeg", "<svg></svg>")));
    expect(disguised.status).toBe(400);
    expect(writes.mkdir).toEqual([]);
    expect(writes.writeFile).toEqual([]);
  });

  it("file 字段缺失或不是文件 → 400", async () => {
    const empty = new FormData();
    empty.set("note", "hello");
    expect((await POST(reqWith(empty))).status).toBe(400);
  });

  it("请求体不是 multipart → 400「表单解析失败」", async () => {
    const req = new NextRequest("http://localhost/api/film/bgm", {
      method: "POST",
      headers: { "content-type": "text/plain", host: "localhost" },
      body: "not-a-form",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body: unknown = await res.json();
    expect(body).toEqual({
      error: "表单解析失败",
    });
  });
});

describe("GET /api/film/bgm", () => {
  it("返回曲库（至少含内置程序化预设与循环点）", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    if (!isRecord(body) || !Array.isArray(body["tracks"])) {
      throw new Error("响应体缺少 tracks");
    }
    const refs = body["tracks"].map((item) => (isRecord(item) ? item["ref"] : null));
    expect(refs).toContain("preset:dusk");
    expect(refs).toContain("preset:night");
    expect(body["tracks"][0]).toMatchObject({ source: "preset", loop: true, loopStartSec: 0 });
  });

  it("无会话 → 401", async () => {
    userMock.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });
});
