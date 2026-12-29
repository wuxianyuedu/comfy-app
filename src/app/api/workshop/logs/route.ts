// 工坊生成执行日志：落盘 / 查询。
//   端点：POST /api/workshop/logs  { stage, entries: [...] } → { saved }
//   端点：GET  /api/workshop/logs?stage=character&limit=100         → { entries }
// 角色/分镜提取、AI 拆镜、定妆照生成的执行日志原来只在前端会话里，
// 刷新即失；这里统一落 log/workshop/（按天分文件），供界面回看历史。
import { type NextRequest, NextResponse } from "next/server";

import { requireRequestUser } from "~/server/auth/request-user";
import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";
import { unauthorizedResponse } from "~/server/lib/error-response";
import {
  GENERATION_LOG_STAGE_LABELS,
  parseGenerationLogStage,
} from "~/lib/workshop/generation-log";
import { appendGenerationLogs, readGenerationLogs } from "~/lib/workshop/generation-log.server";
import { rejectUnguardedWrite } from "~/server/lib/rest-write-guard";

export async function POST(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  /* 写端点两道闸（同源 + 限流，写端点统一挂载）：运行日志批量回灌（前端按批 flush）（120 次 / 10s 滑动窗口）。 */
  const blocked = rejectUnguardedWrite(req, "workshop-logs", 120);
  if (blocked !== null) {
    return blocked;
  }
  /* 入参收窄走唯一出口（规范 16 §16.2.4.44）：此前这里的 `isRecord` 被就地
   * 展开成 `typeof body === "object" && body !== null` —— 与别处同一条判据、
   * 写出来却看不出是同一件事。 */
  const rec = await readJsonRecord(req);
  if (isErrorResponse(rec)) {
    return rec;
  }
  const stage = parseGenerationLogStage(rec["stage"]);
  if (!stage) {
    return NextResponse.json(
      {
        error: `stage 必须是 ${Object.keys(GENERATION_LOG_STAGE_LABELS).join(" / ")} 之一`,
      },
      { status: 400 },
    );
  }
  const entries: Array<unknown> = Array.isArray(rec["entries"]) ? rec["entries"].slice(0, 200) : [];
  const saved = await appendGenerationLogs(stage, entries);
  return NextResponse.json({ saved });
}

export async function GET(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  const stage = parseGenerationLogStage(req.nextUrl.searchParams.get("stage"));
  if (!stage) {
    return NextResponse.json(
      {
        error: `stage 必须是 ${Object.keys(GENERATION_LOG_STAGE_LABELS).join(" / ")} 之一`,
      },
      { status: 400 },
    );
  }
  const limit = Number(req.nextUrl.searchParams.get("limit") ?? "100");
  const entries = await readGenerationLogs(stage, Number.isFinite(limit) ? limit : 100);
  return NextResponse.json({ entries });
}
