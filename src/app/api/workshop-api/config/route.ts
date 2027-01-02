// 工坊 API 通道配置：掩码视图 + 保存。
//   端点：GET  /api/workshop-api/config  → { channels: ApiChannelsView }
//   POST /api/workshop-api/config  → 保存部分通道配置，返回掩码视图
// apiKey 只存在服务端（data/workshop-api-settings.json），
// 永不返回给浏览器 —— 与 LLM 配置契约一致。
import { type NextRequest, NextResponse } from "next/server";

import { requireRequestUser } from "~/server/auth/request-user";
import {
  getMaskedChannels,
  getWorkshopApiSettingsStorageIssue,
  saveWorkshopApiSettings,
} from "~/lib/workshop/api-channel.server";
import { isRecord } from "~/lib/is-record";
import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";
import { apiErrorBody } from "~/lib/api-error";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";

export async function GET() {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  return NextResponse.json({
    channels: getMaskedChannels(),
    storageIssue: getWorkshopApiSettingsStorageIssue(),
  });
}

export async function POST(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：写工坊配置（覆盖式保存）（20 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "workshop-config", 20);
  if (blocked !== null) {
    return blocked;
  }

  const body = await readJsonRecord(req);
  if (isErrorResponse(body)) {
    return body;
  }

  const patch: { image?: unknown; video?: unknown } = {};
  if (isRecord(body["image"])) {
    patch.image = body["image"];
  }
  if (isRecord(body["video"])) {
    patch.video = body["video"];
  }
  if (patch.image === undefined && patch.video === undefined) {
    return NextResponse.json({ error: "缺少 image / video 配置" }, { status: 400 });
  }

  try {
    await saveWorkshopApiSettings(patch);
    return NextResponse.json({
      channels: getMaskedChannels(),
      storageIssue: getWorkshopApiSettingsStorageIssue(),
    });
  } catch (error) {
    return NextResponse.json(apiErrorBody(error, "保存失败"), { status: 500 });
  }
}
