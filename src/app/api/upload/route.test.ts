/* sequential-await: 用例逐条等待以保持请求顺序并累计拒绝断言 */
/**
 * `/api/upload` 上传口的校验用例：服务端必须核对扩展名 / 魔数，落盘扩展名只从
 * 已校验 MIME 推导；被拒请求绝不转交 ComfyUI。
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { userMock, uploadImageMock, ensureMock } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  uploadImageMock:
    vi.fn<(buf: Buffer, filename: string, kind: string) => Promise<{ name?: string }>>(),
  ensureMock: vi.fn<() => Promise<void>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);
vi.mock("~/lib/comfyui/client", () => ({
  comfyBase: () => "http://127.0.0.1:8188",
  uploadImage: uploadImageMock,
}));
vi.mock("~/lib/comfyui/lifecycle", () => ({
  ensureComfyUiReady: ensureMock,
}));

import { POST } from "./route";

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function imageForm(
  name: string,
  type: string,
  bytes: BlobPart = new Uint8Array(PNG_BYTES),
): FormData {
  const form = new FormData();
  form.set("image", new File([bytes], name, { type }));
  return form;
}

function reqWith(form: FormData): NextRequest {
  return new NextRequest("http://localhost/api/upload", {
    method: "POST",
    headers: { host: "localhost" },
    body: form,
  });
}

beforeEach(() => {
  uploadImageMock.mockReset();
  uploadImageMock.mockResolvedValue({ name: "ok.png" });
  ensureMock.mockReset();
  ensureMock.mockResolvedValue();
  userMock.mockReset();
  userMock.mockResolvedValue({ id: "user-a" });
});

describe("POST /api/upload —— 内容校验", () => {
  it("伪装 SVG 后缀 / 主动内容 / 后缀不符都被拒，且不转交 ComfyUI", async () => {
    const cases = [
      imageForm("evil.svg", "image/png"),
      imageForm("photo.png", "image/png", new TextEncoder().encode("<svg></svg>")),
      imageForm("evil.html", "image/png"),
      imageForm("photo.jpg", "image/png"),
      imageForm("photo.png", "image/png", "not a png"),
    ];
    for (const form of cases) {
      expect((await POST(reqWith(form))).status).toBe(400);
    }
    expect(uploadImageMock).not.toHaveBeenCalled();
  });

  it("合法 PNG 落盘扩展名只由 MIME 推导（缺后缀也能得到 .png）", async () => {
    const res = await POST(reqWith(imageForm("photo", "image/png")));
    expect(res.status).toBe(200);
    expect(uploadImageMock).toHaveBeenCalledTimes(1);
    const [buf, filename, kind] = uploadImageMock.mock.calls[0] ?? [];
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(filename).toMatch(/^comfyapp-[0-9a-z-]+\.png$/);
    expect(kind).toBe("input");
  });
});
