import { type NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "~/server/auth/request-user";
import { uploadImage, comfyBase } from "~/lib/comfyui/client";
import { ensureComfyUiReady } from "~/lib/comfyui/lifecycle";
import { logger } from "~/server/lib/logger";
import { apiErrorDetail } from "~/lib/api-error";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { contentLengthOverLimit } from "~/server/lib/upload-limit";
import { uniqueStamp } from "~/lib/unique-id";
import { validateUploadedFile } from "~/lib/media/upload-validation";
import { fixed } from "~/lib/number-format";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";

/** ComfyUI 不可达（未运行 / 端口不通）的判据：这些形态才值得触发自动启动。 */
function isUnreachable(msg: string): boolean {
  return /fetch failed|ECONNREFUSED|ENOTFOUND|instance is not running/i.test(msg);
}

// 安全（OWASP A04/A05）：白名单图片类型并限制大小，好让
// 畸形上传无法写入任意扩展名或耗尽内存。

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：素材上传（批量选图会连发，写盘 + 转码）（60 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "upload", 60);
  if (blocked !== null) {
    return blocked;
  }

  /* Content-Length 预拒（#4451）：挡住「先全量缓冲几 GB 再拒绝」的 OOM 形态；
   * 权威校验仍是解析后的 file.size。 */
  if (contentLengthOverLimit(req, MAX_UPLOAD_BYTES)) {
    return NextResponse.json({ error: "图片大小不能超过 50MB" }, { status: 400 });
  }

  /* 畸形表单是客户端错误 → 400（#4045）：与 bgm / materials 同一口径，
   * 不让它落成未捕获的 500 非 JSON 体。 */
  const form = await req.formData().catch(() => null);
  if (form === null) {
    return NextResponse.json({ error: "表单解析失败" }, { status: 400 });
  }
  const file = form.get("image");
  if (file === null) {
    return NextResponse.json({ error: "未收到文件" }, { status: 400 });
  }
  if (typeof file === "string") {
    return NextResponse.json({ error: "仅支持 PNG / JPG / WebP / GIF 图片" }, { status: 400 });
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json({ error: "仅支持 PNG / JPG / WebP / GIF 图片" }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "图片大小不能超过 50MB" }, { status: 400 });
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const validation = validateUploadedFile({
    allowedMime: ALLOWED_MIME,
    bytes: buf,
    declaredMime: file.type,
    fileName: file.name,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.reason }, { status: 400 });
  }
  /* 扩展名只由已校验的 MIME 经 `extForMime` 推导，客户端文件名后缀不参与。
   * 文件名走全库唯一出口（规范 16 §16.2.4.36）。 */
  const filename = `${uniqueStamp("comfyapp-")}.${validation.ext}`;

  try {
    const res = await uploadImage(buf, filename, "input");
    if (res.name === undefined || res.name === "") {
      return NextResponse.json({ error: "上传失败" }, { status: 500 });
    }
    return NextResponse.json({ name: res.name });
  } catch (error) {
    const msg = apiErrorDetail(error, "上传失败");
    const base = comfyBase();
    if (isUnreachable(msg)) {
      /* ComfyUI 没在运行 / 配置路径的实例没起来。上传本身要求它已经跑着
       * （文件要落进它的 input 目录），这里只能回报 503；但顺手踢一次自动
       * 启动，客户端随后调 `/api/comfy/ensure` 就能看到「正在启动」而不是
       * 永远等不到实例（ISSUE #345）。fire-and-forget：不在这条请求里等
       * 冷加载（可能几十秒），避免上传请求挂死。 */
      void ensureComfyUiReady({ timeoutMs: 0 }).catch(() => {
        /* 启动失败已在 ensure 侧落日志（含「不再自动重试」闩锁），此处不重复刷 */
      });
      logger.error(
        `[upload] 503 ComfyUI unreachable — ${base} | error: ${msg} | file: ${filename} (${fixed(buf.length / 1024, 0) ?? "0"}KB)`,
      );
      return NextResponse.json(
        {
          error: `无法连接 ComfyUI (${base})。请确认 ComfyUI 已启动后再上传素材。`,
          hint: "comfyui-unreachable",
        },
        { status: 503 },
      );
    }
    // 其它上传错误也记日志
    logger.error(`[upload] ${msg} | file: ${filename}`);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
