import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  createShareToken,
  isShareObjectType,
  isSharePermission,
  SHARE_DEFAULT_TTL_SECONDS,
  signShareToken,
  verifyShareToken,
  type ShareTokenPayload,
} from "~/lib/share-token/token";
import {
  buildShareWatermarkText,
  buildWatermarkFfmpegArgs,
  buildWatermarkFilter,
  buildWatermarkFontCandidates,
  escapeDrawtextPath,
} from "~/lib/share-token/watermark";

const SECRET = "unit-test-secret";
const NOW = Date.UTC(2026, 11, 25, 8, 0, 0);
const PAYLOAD: ShareTokenPayload = {
  exp: NOW + 60_000,
  oid: "film-1",
  perm: "view",
  rcpt: "张三",
  sid: "share-1",
  typ: "film",
  v: 1,
};

function signRaw(payloadText: string, secret = SECRET): string {
  const body = Buffer.from(payloadText, "utf8").toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

describe("share-token/token", () => {
  it("签发后能验签并还原 payload", () => {
    const token = signShareToken(PAYLOAD, SECRET);
    expect(verifyShareToken(token, SECRET, NOW)).toEqual({ ok: true, payload: PAYLOAD });
  });

  it("createShareToken 产出带版本号的 payload 与可验签令牌", () => {
    const createdAt = Date.UTC(2026, 11, 25, 0, 0, 0);
    const { payload, token } = createShareToken(
      {
        expiresAt: createdAt + SHARE_DEFAULT_TTL_SECONDS * 1000,
        objectId: "shot-9",
        objectType: "shot",
        permission: "download",
        recipient: "李四",
        shareId: "share-9",
      },
      SECRET,
    );
    expect(payload).toEqual({
      exp: createdAt + SHARE_DEFAULT_TTL_SECONDS * 1000,
      oid: "shot-9",
      perm: "download",
      rcpt: "李四",
      sid: "share-9",
      typ: "shot",
      v: 1,
    });
    expect(verifyShareToken(token, SECRET, createdAt)).toEqual({ ok: true, payload });
  });

  it("签名被改、密钥不对都判 bad_signature", () => {
    const token = signShareToken(PAYLOAD, SECRET);
    const [body, sig] = token.split(".");
    expect(verifyShareToken(`${body}.${sig?.slice(0, -1)}A`, SECRET, NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(verifyShareToken(token, "another-secret", NOW)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("过期返回 expired 并带上 payload（供审计读配置快照）", () => {
    const expired = { ...PAYLOAD, exp: NOW - 1 };
    const token = signShareToken(expired, SECRET);
    expect(verifyShareToken(token, SECRET, NOW)).toEqual({
      ok: false,
      payload: expired,
      reason: "expired",
    });
  });

  it("结构坏 / JSON 坏 / 字段非法都判 malformed", () => {
    expect(verifyShareToken("only-one-part", SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(verifyShareToken("a.b.c", SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(verifyShareToken(signRaw("not-json"), SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(verifyShareToken(signRaw("null"), SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(verifyShareToken(signRaw(JSON.stringify({ ...PAYLOAD, v: 2 })), SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyShareToken(signRaw(JSON.stringify({ ...PAYLOAD, exp: "tomorrow" })), SECRET, NOW),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyShareToken(signRaw(JSON.stringify({ ...PAYLOAD, typ: "image" })), SECRET, NOW),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyShareToken(signRaw(JSON.stringify({ ...PAYLOAD, perm: "admin" })), SECRET, NOW),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      verifyShareToken(signRaw(JSON.stringify({ ...PAYLOAD, rcpt: 42 })), SECRET, NOW),
    ).toEqual({
      ok: false,
      reason: "malformed",
    });
    const wrongSid = signShareToken({ ...PAYLOAD, sid: "" }, SECRET);
    expect(verifyShareToken(wrongSid, SECRET, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("类型与权限枚举守卫", () => {
    expect(isShareObjectType("film")).toBe(true);
    expect(isShareObjectType("shot")).toBe(true);
    expect(isShareObjectType("review_package")).toBe(true);
    expect(isShareObjectType("image")).toBe(false);
    expect(isSharePermission("view")).toBe(true);
    expect(isSharePermission("download")).toBe(true);
    expect(isSharePermission("admin")).toBe(false);
  });
});

describe("share-token/watermark", () => {
  it("水印文本带署名、生成时间与有效期至", () => {
    const text = buildShareWatermarkText({
      expiresAt: new Date(Date.UTC(2026, 11, 26, 8, 0, 0)),
      generatedAt: new Date(Date.UTC(2026, 11, 25, 8, 0, 0)),
      recipient: "  张三\n ",
    });
    expect(text).toContain("仅限预览");
    expect(text).toContain("张三");
    expect(text).not.toContain("\n");
    expect(text).toContain("有效期至");
  });

  it("空署名回退为未署名", () => {
    expect(
      buildShareWatermarkText({
        expiresAt: new Date(NOW),
        generatedAt: new Date(NOW),
        recipient: "   ",
      }),
    ).toContain("未署名");
  });

  it("drawtext 路径转义冒号、反斜杠与引号，并显式带 CJK 字体", () => {
    const raw = String.raw`C:\temp\it's\file.txt`;
    const font = String.raw`C:\Windows\Fonts\msyh.ttc`;
    const escaped = escapeDrawtextPath(raw);
    expect(escaped).toBe(String.raw`C\:/temp/it\'s/file.txt`);
    const filter = buildWatermarkFilter(raw, font);
    expect(filter).toContain(`textfile='${escaped}'`);
    expect(filter).toContain(`fontfile='${escapeDrawtextPath(font)}'`);
    expect(filter).toContain("expansion=none");
    expect(filter).not.toContain("text='");
  });

  it("ffmpeg 参数保留音轨、H.264 重编码并落目标文件", () => {
    const args = buildWatermarkFfmpegArgs({
      fontFilePath: "/tmp/font.ttf",
      sourcePath: "/tmp/source.mp4",
      targetPath: "/tmp/target.mp4",
      textFilePath: "/tmp/watermark.txt",
    });
    expect(args.slice(0, 4)).toEqual(["-y", "-i", "/tmp/source.mp4", "-vf"]);
    expect(args[args.indexOf("-vf") + 1]).toContain("textfile='/tmp/watermark.txt'");
    expect(args[args.indexOf("-vf") + 1]).toContain("fontfile='/tmp/font.ttf'");
    expect(args).toContain("0:v:0");
    expect(args).toContain("0:a?");
    expect(args).toContain("libx264");
    expect(args.at(-1)).toBe("/tmp/target.mp4");
  });

  it("CJK 字体候选：显式配置优先，各平台带已知中文字体路径", () => {
    const explicit = buildWatermarkFontCandidates(
      {
        COMFYAPP_WATERMARK_FONT: "/custom/font.otf",
        NODE_ENV: "test",
        WINDIR: String.raw`D:\Windows`,
      },
      "win32",
    );
    expect(explicit[0]).toBe("/custom/font.otf");
    expect(explicit).toContain(String.raw`D:\Windows\Fonts\msyh.ttc`);
    const linux = buildWatermarkFontCandidates({ NODE_ENV: "test" }, "linux");
    expect(linux.some((item) => item.includes("NotoSansCJK"))).toBe(true);
    expect(linux.some((item) => item.includes("wqy"))).toBe(true);
    const darwin = buildWatermarkFontCandidates({ NODE_ENV: "test" }, "darwin");
    expect(darwin.some((item) => item.includes("PingFang"))).toBe(true);
  });
});
