import { connection, NextResponse } from "next/server";

import { readSchemaStatus } from "~/server/schema-status";

/**
 * `GET /api/schema` —— 后台 schema 同步的只读状态，供状态栏显示「同步中/已同步请刷新/需人工同步」。同步由启动脚本 spawn 的 `scripts/db/db-sync.mjs` 做（不阻塞启动），
 * 状态经磁盘文件 schema-sync.json 交接（两进程唯一交汇处）。拿不到状态一律回 `{ ok: false, phase: "unknown" }` 而非报错：没有提示 ≠ 出错。
 */

export async function GET() {
  /* Cache Components 下同步读文件不会被当成动态数据（构建期会把它预渲染成
   * 静态 GET，状态就永远停在 build 那一刻）。`connection()` 是「这一跳必须等
   * 真实请求」的显式声明，等价于旧 `dynamic = "force-dynamic"`。 */
  await connection();
  /* 「立即同步」按钮能不能显示、状态字段怎么收口都走 `readSchemaStatus`：
   * MCP initialize / 写工具守卫读的是同一个函数，避免两边文案读数漂移。 */
  return NextResponse.json(readSchemaStatus());
}
