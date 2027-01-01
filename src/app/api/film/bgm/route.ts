import { type NextRequest, NextResponse } from "next/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import { requireRequestUser } from "~/server/auth/request-user";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { apiErrorBody } from "~/lib/api-error";
import { contentLengthOverLimit } from "~/server/lib/upload-limit";
import { uniqueStamp } from "~/lib/unique-id";
import { safeDisplayName } from "~/lib/safe-name";
import { stemOfPath } from "~/lib/media/mime-ext";
import { validateUploadedFile } from "~/lib/media/upload-validation";
import { filmBgmRoot } from "~/lib/media/output-paths";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";
import { listBgmLibrary } from "~/server/film/bgm-library";

// 安全（OWASP A04/A05）：白名单音频类型并限制大小。
const ALLOWED_MIME = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
]);
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export async function GET() {
  if (!(await requireRequestUser())) {
    return unauthorizedResponse();
  }
  return NextResponse.json({ tracks: await listBgmLibrary() });
}

export async function POST(req: NextRequest) {
  if (!(await requireRequestUser())) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：背景音乐检索（外联第三方曲库）（10 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "film-bgm", 10);
  if (blocked !== null) {
    return blocked;
  }
  /* Content-Length 预拒（#4451）：挡住「先全量缓冲几 GB 再拒绝」的 OOM 形态；
   * 权威校验仍是解析后的 file.size。 */
  if (contentLengthOverLimit(req, MAX_UPLOAD_BYTES)) {
    return NextResponse.json({ error: "音频大小不能超过 100MB" }, { status: 400 });
  }
  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ error: "表单解析失败" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "未找到文件" }, { status: 400 });
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json({ error: "仅支持 MP3 / WAV / M4A / OGG 音频" }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "音频大小不能超过 100MB" }, { status: 400 });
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
  /* 扩展名与展示名各自走唯一出口（规范 16 §16.2.4.51/§16.2.4.53），展示名保留 CJK。
   * 后缀只由已校验 MIME 推导（`validation.ext`），展示名先剥掉原名后缀。 */
  const ext = validation.ext;
  const safe = safeDisplayName(stemOfPath(file.name)).slice(0, 60) || "audio";
  /* 落盘文件名走全库唯一出口（规范 16 §16.2.4.36）—— 收口前这里是手拼的
   * `${Date.now()}_${safe}${ext}`，与另两处上传路由各写一份「怎么保证不撞名」。 */
  const name = `${uniqueStamp("bgm-")}_${safe}.${ext}`;
  const dir = filmBgmRoot();
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, name), buf);
  } catch (error) {
    /* 落盘失败（磁盘满 / 杀软锁文件 / 权限变化）走本路由族统一的 JSON 错误出口
     * （#4454）：裸 500 的 HTML 错误页会让前端 readApiError 解析失败，用户看不到
     * 可行动原因。 */
    return NextResponse.json(apiErrorBody(error, "保存背景音乐失败"), { status: 500 });
  }
  return NextResponse.json({ name });
}
