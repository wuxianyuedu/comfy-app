/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
import { promises as fs } from "node:fs";
import path from "node:path";
import { type NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "~/server/auth/request-user";
import { logger } from "~/server/lib/logger";
import { apiErrorBody, apiErrorDetail } from "~/lib/api-error";
import { matchesNeedle, normalizeNeedle } from "~/lib/list-filter";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { contentLengthOverLimit } from "~/server/lib/upload-limit";
import { artifactUrl } from "~/lib/media/output-paths";
import {
  MATERIAL_FOLDERS,
  SHARED_SCOPE,
  canWriteMaterialScope,
  collectByFolder,
  folderDir,
  folderName,
  isValidFolder,
  sanitizeFileName,
  sanitizeScope,
  visibleMaterialScopes,
  type MaterialItem,
} from "~/lib/media/materials";
import { stemOfPath } from "~/lib/media/mime-ext";
import { validateUploadedFile } from "~/lib/media/upload-validation";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";
import { moveToTrash } from "~/lib/trash/trash-store.server";

/* ── 上传白名单：素材库覆盖 image/video/audio/doc 四类 ──
 * 与 src/lib/materials.ts 的 MaterialKind 推断保持一致；
 * 防止任意扩展名/超大体量写入 public 素材目录（OWASP A04/A05）。 */
const ALLOWED_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/avif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/x-msvideo",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
  "audio/flac",
  "audio/aac",
  "application/pdf",
  "application/json",
  "text/plain",
  "text/markdown",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/zip",
]);
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const BLOCKED_UPLOAD_EXT = /\.(?:svgz?|html?|xhtml|xml|js|mjs|cjs)$/i;

/* 鉴权在每个 handler 里各一次 `requireRequestUser()`（要拿到 user.id 做归属判定）。
 * 归属判据不在本文件里写第二份 —— 吃 `~/lib/media/materials` 的
 * `visibleMaterialScopes` / `canWriteMaterialScope`（这一族曾有两个入口、各写一份
 * `resolveScopes`，而且**两份都不判归属**；入口现在只有这一个）。 */

/* ── 画布素材库 API：文件系统支撑，落点 generated/materials/{scope}/{folder}/（存储选型见 `~/lib/media/materials.ts` 顶部）。
 * GET /api/materials?projectId=&scope=project 列分类{folders,items}；&folder=docs 列分类内文件；&q=角色 全库搜索；&scope=cross 跨项目聚合。
 * POST multipart: file, projectId, folder 上传；DELETE ?id=scope/folder/name 删除。 */

/** 解析出本次请求要读取的 scope 列表 —— 判据在 `visibleMaterialScopes`（一处）。 */

export async function GET(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  try {
    const url = new URL(req.url);
    const projectId = sanitizeScope(url.searchParams.get("projectId"));
    const scopeMode = url.searchParams.get("scope"); // "project" | "cross"
    const folder = url.searchParams.get("folder")?.trim() ?? null;
    /* 归一化走 `~/lib/list-filter`（规范 16 §16.2.4.16）：同一段此前在各入口
     * 各写一遍，`trim` 与折小写漏一处就会搜索结果两侧不一致。 */
    const q = normalizeNeedle(url.searchParams.get("q") ?? "") || null;

    const scopes = await visibleMaterialScopes(user.id, {
      cross: scopeMode === "cross",
      projectId,
    });

    // 分类计数始终返回，面板顶部/返回上级都要用
    const byFolder = await collectByFolder(scopes);
    const folders = MATERIAL_FOLDERS.map((folderDef) => ({
      id: folderDef.id,
      name: folderDef.name,
      count: byFolder.get(folderDef.id)?.length ?? 0,
    }));

    let items: Array<MaterialItem> = [];
    if (q !== null && q !== "") {
      // 搜索优先于 folder：跨所有分类找名字匹配的
      const pool: Array<MaterialItem> = [];
      for (const f of MATERIAL_FOLDERS) {
        pool.push(...(byFolder.get(f.id) ?? []));
      }
      items = pool.filter((it) => matchesNeedle(q, it.name));
    } else if (folder !== null && folder !== "") {
      if (!isValidFolder(folder)) {
        return NextResponse.json({ error: `未知分类：${folder}` }, { status: 400 });
      }
      items = byFolder.get(folder) ?? [];
    }

    return NextResponse.json({
      scope: scopeMode === "cross" ? "cross" : "project",
      projectId,
      folder,
      folders,
      items,
    });
  } catch (error) {
    logger.error(`[materials] GET failed | ${apiErrorDetail(error, String(error))}`);
    return NextResponse.json(apiErrorBody(error, "读取素材库失败", { folders: [], items: [] }), {
      status: 500,
    });
  }
}

/** 上传素材。multipart/form-data: file, projectId, folder, shared? */
/** 校验通过的上传请求（`badRequest` 形态的失败直接是可透传的 400/404 响应）。 */
type ValidatedUpload = {
  file: File;
  folder: string;
  scope: string;
};

/**
 * 表单 → 已校验的上传三要素（从 POST 抽出来：handler 只留「取用户 → 过闸 → 落盘」）。
 * 每一条拒绝都是**客户端错误**（400），只有归属不成立给 404（与「这个项目没有素材」
 * 同形，不给探测项目 id 用 —— 台账 A2 / A3 立的口径）。
 */
async function validateUpload(form: FormData, userId: string): Promise<ValidatedUpload | Response> {
  const entry = form.get("file");
  const file = entry instanceof File ? entry : null;
  if (file === null) {
    return badRequest("未收到文件");
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return badRequest("不支持的文件类型（仅限图片 / 视频 / 音频 / 文档）");
  }
  if (BLOCKED_UPLOAD_EXT.test(file.name)) {
    return badRequest("不支持的文件类型（出于安全原因，SVG/HTML 等主动内容不可上传）");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return badRequest("文件大小不能超过 100MB");
  }
  const folderRaw = form.get("folder");
  const folder = (typeof folderRaw === "string" ? folderRaw : "").trim();
  if (!isValidFolder(folder)) {
    return badRequest(`未知分类：${folder || "(空)"}`);
  }
  /* shared=true 时落到共享目录，否则落到项目目录 */
  const sharedRaw = form.get("shared");
  const shared = (typeof sharedRaw === "string" ? sharedRaw : "") === "true";
  const projectIdRaw = form.get("projectId");
  const projectId = sanitizeScope(typeof projectIdRaw === "string" ? projectIdRaw : "");
  const scope = shared ? SHARED_SCOPE : projectId;
  if (scope === null || scope === "") {
    return badRequest("缺少 projectId（或改用 shared=true 上传到共享素材）");
  }
  // 往别人的项目格里写素材，等于把文件塞进对方面板里（并从此按对方项目计费/展示）。
  if (!(await canWriteMaterialScope(userId, scope))) {
    return NextResponse.json({ error: "素材不存在或无权访问" }, { status: 404 });
  }
  return { file, folder, scope };
}

function badRequest(message: string): Response {
  return NextResponse.json({ error: message }, { status: 400 });
}

/**
 * 重名不覆盖：追加 -1 / -2 …。落盘用 `wx` 独占创建（并发上传同名文件的既有坑）—— 原先
 * 「access 探测可用 → writeFile 覆盖」两步之间没有原子性，并发同名上传会互相覆盖。
 * 探测与写入合成一步：只有 EEXIST 才换下一个后缀，换满 500 档仍撞就抛。
 */
async function writeUniqueMaterial(dir: string, safeName: string, buf: Buffer): Promise<string> {
  const ext = path.extname(safeName);
  const stem = safeName.slice(0, safeName.length - ext.length);
  let finalName = safeName;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.writeFile(path.join(dir, finalName), buf, { flag: "wx" });
      return finalName;
    } catch (error) {
      if (!isExistsError(error) || attempt >= 499) {
        throw error;
      }
      finalName = `${stem}-${attempt + 1}${ext}`;
    }
  }
}

function isExistsError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code === "EEXIST"
  );
}

/** 落盘后的回包形状（GET 列表同一份 item 形态）。 */
function materialItem(scope: string, folder: string, name: string, size: number) {
  return {
    folder,
    folderName: folderName(folder),
    id: `${scope}/${folder}/${name}`,
    name,
    scope,
    size,
    url: artifactUrl(["materials", scope, folder, name].map(encodeURIComponent)),
  };
}

export async function POST(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：素材上传 / 删除（写盘与删盘）（20 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "materials-write", 20);
  if (blocked !== null) {
    return blocked;
  }
  /* Content-Length 预拒（#4451）：挡住「先全量缓冲几 GB 再拒绝」的 OOM 形态；
   * 权威校验仍是解析后的 file.size。 */
  if (contentLengthOverLimit(req, MAX_UPLOAD_BYTES)) {
    return NextResponse.json({ error: "文件大小不能超过 100MB" }, { status: 400 });
  }
  /* 畸形表单是客户端错误 → 400（#4045）：与 bgm / upload 同一口径，
   * 不落进下面的 catch 被错报成 500「上传失败」。 */
  const form = await req.formData().catch(() => null);
  if (form === null) {
    return NextResponse.json({ error: "表单解析失败" }, { status: 400 });
  }
  try {
    const validated = await validateUpload(form, user.id);
    if (validated instanceof Response) {
      return validated;
    }
    const { file, folder, scope } = validated;

    const buf = Buffer.from(await file.arrayBuffer());
    const validation = validateUploadedFile({
      allowedMime: ALLOWED_MIME,
      bytes: buf,
      declaredMime: file.type,
      fileName: file.name,
    });
    if (!validation.ok) {
      return badRequest(validation.reason);
    }
    /* 落盘名只保留清理后的主文件名，后缀由已校验的 MIME 推导，不采用客户端后缀。 */
    const safeStem = sanitizeFileName(stemOfPath(file.name));
    if (safeStem === null || safeStem === "") {
      return badRequest("文件名不合法");
    }
    const safeName = `${safeStem}.${validation.ext}`;

    const dir = folderDir(scope, folder);
    if (dir === null || dir === "") {
      return badRequest("路径不合法");
    }
    await fs.mkdir(dir, { recursive: true });

    const finalName = await writeUniqueMaterial(dir, safeName, buf);

    return NextResponse.json({
      item: materialItem(scope, folder, finalName, buf.length),
      ok: true,
    });
  } catch (error) {
    logger.error(`[materials] POST failed | ${apiErrorDetail(error, String(error))}`);
    return NextResponse.json(apiErrorBody(error, "上传失败"), { status: 500 });
  }
}

/** 已解析并校验过的素材 id 三段（`scope/folder/name`，GET 返回的 item.id 原样回传）。 */
type MaterialRef = { folder: string; name: string; scope: string };

/**
 * `?id=` → 已校验的三段。全部失败都是客户端错误（400）；归属不成立给 404
 * （与 POST 同一条口径）。**必须在碰磁盘之前**判完（§11.2.1）。
 */
async function resolveMaterialRef(
  rawId: string | null,
  userId: string,
): Promise<{ dir: string; ref: MaterialRef } | Response> {
  const id = rawId?.trim() ?? "";
  if (id === "") {
    return badRequest("缺少 id");
  }
  const parts = id.split("/");
  if (parts.length !== 3) {
    return badRequest("id 格式应为 scope/folder/name");
  }
  const scope = sanitizeScope(parts[0]);
  const folder = parts[1] ?? "";
  const name = sanitizeFileName(parts[2]);
  if (scope === null || scope === "" || !isValidFolder(folder) || name === null || name === "") {
    return badRequest("id 不合法");
  }
  if (!(await canWriteMaterialScope(userId, scope))) {
    return NextResponse.json({ error: "素材不存在或无权访问" }, { status: 404 });
  }
  const dir = folderDir(scope, folder);
  if (dir === null || dir === "") {
    return badRequest("路径不合法");
  }
  const target = path.join(dir, name);
  // 再确认一次目标仍在该分类目录内（双保险）
  if (!target.startsWith(dir + path.sep)) {
    return badRequest("路径不合法");
  }
  return { dir, ref: { folder, name, scope } };
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

/**
 * 删除素材。?id=scope/folder/name（GET 返回的 item.id 原样回传）。
 *
 * **删除走项目回收站**（不进 OS 回收站）：素材是用户自己的资产，删错了要能恢复。
 * 搬不走（被占用 / 权限）时回落为原地的直删 —— 用户点了删除，那件事必须做成；
 * 但两条路都各留一行日志，且先在推进回收站**之前**判「目标在不在」（幂等删除的
 * 语义不变：已经不在了就回 `alreadyGone`，不留空批次）。
 */
export async function DELETE(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：素材上传 / 删除（写盘与删盘）（20 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "materials-write", 20);
  if (blocked !== null) {
    return blocked;
  }
  try {
    const url = new URL(req.url);
    const resolved = await resolveMaterialRef(url.searchParams.get("id"), user.id);
    if (resolved instanceof Response) {
      return resolved;
    }
    const target = path.join(resolved.dir, resolved.ref.name);
    try {
      await fs.stat(target);
    } catch (error) {
      if (isMissingFileError(error)) {
        // 已经不在了，视作成功（幂等删除）
        return NextResponse.json({ alreadyGone: true, ok: true });
      }
      throw error;
    }
    const moved = await moveToTrash({ paths: [target], reason: "material-delete" });
    if (moved.entryCount > 0) {
      return NextResponse.json({ ok: true, trashBatchId: moved.batchId });
    }
    /* 回收站没搬成（失败逐条进 failures 且已记 warn）：回落原地直删 —— 删除必须做成。 */
    logger.warn(
      `[materials] 进回收站失败，回落直删：${target} — ${moved.failures.map((one) => one.message).join("; ")}`,
    );
    try {
      await fs.unlink(target);
    } catch (error) {
      if (isMissingFileError(error)) {
        return NextResponse.json({ alreadyGone: true, ok: true });
      }
      throw error;
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error(`[materials] DELETE failed | ${apiErrorDetail(error, String(error))}`);
    return NextResponse.json(apiErrorBody(error, "删除失败"), { status: 500 });
  }
}
