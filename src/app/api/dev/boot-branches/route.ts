import { connection, NextResponse } from "next/server";

import { failedFunctionalBootBranches } from "~/lib/shell/boot-branches.server";

/**
 * GET /api/dev/boot-branches —— 本进程的后台启动分支里**仍失败**的功能分支
 * （ISSUE #4257）。消息中心在新进程就绪后取它，把「dispatch / reaper /
 * film-resume 静默失效」变成可见提示；没有失败 = 空数组。
 */
export async function GET() {
  /* Cache Components（#6334）：这些端点必须在每次请求时重新采集（缓存住就会停在
   * 第一次的快照）。`connection()` 等价于旧 `dynamic = "force-dynamic"`。 */
  await connection();

  return NextResponse.json({ branches: failedFunctionalBootBranches() });
}
