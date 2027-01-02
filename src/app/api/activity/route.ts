// 剧集协作活动流（ISSUE #5208）：读当前用户某个项目的保存事件。
// `auditLog` 是唯一留痕表；写侧在 PUT /api/production，本端点只读不另造事件通道。
import { NextResponse, type NextRequest } from "next/server";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

import { db } from "~/lib/db";
import { auditLog } from "~/server/db/schema";
import { requireRequestUser } from "~/server/auth/request-user";
import { unauthorizedResponse } from "~/server/lib/error-response";
import { apiErrorBody } from "~/lib/api-error";
import { isPlainRecord } from "~/lib/is-record";

/** 从 auditLog.meta（JSON 文本）里读来源标签；畸形 JSON 不抛、不回显原文。 */
function readSource(meta: string | null): string | undefined {
  if (meta === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(meta);
    const record = isPlainRecord(parsed) ? parsed : null;
    const source = record?.["source"];
    return typeof source === "string" && source.trim() !== "" ? source : undefined;
  } catch {
    return undefined;
  }
}

/** 项目过滤条件：结构化 `projectId` 列（走 `audit_project_idx`）优先；无该列的老行回落到 meta。 */
function projectCondition(project: string) {
  /* 老行（写入时尚无结构化列）只看 meta。用 `instr` 找带引号的完整 JSON 键值：
   * 没有 LIKE 通配符语义，`%` `_` `\` 无需转义，也不会串到同用户的其他项目。 */
  const needle = `"project":${JSON.stringify(project)}`;
  return or(
    eq(auditLog.projectId, project),
    and(isNull(auditLog.projectId), sql`instr(${auditLog.meta}, ${needle}) > 0`),
  );
}

export async function GET(req: NextRequest) {
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  const project = new URL(req.url).searchParams.get("project")?.trim() ?? "";
  if (project === "") {
    return NextResponse.json({ error: "project 不能为空" }, { status: 400 });
  }
  try {
    const rows = await db
      .select({
        id: auditLog.id,
        event: auditLog.event,
        meta: auditLog.meta,
        createdAt: auditLog.createdAt,
      })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.userId, user.id),
          eq(auditLog.event, "project_content_saved"),
          projectCondition(project),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(30);
    return NextResponse.json({
      items: rows.map((row) => {
        const source = readSource(row.meta);
        return {
          ...(source === undefined ? {} : { source }),
          id: row.id,
          event: row.event,
          createdAt:
            row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
        };
      }),
    });
  } catch (error) {
    return NextResponse.json(apiErrorBody(error, "读取活动流失败"), { status: 500 });
  }
}
