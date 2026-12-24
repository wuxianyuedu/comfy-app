import type { RenderShotVideoInput, RenderShotVideoResult } from "~/server/mcp/media-executor";
import { createFilmFromProject, startFilm } from "~/server/film/orchestrator";

/** 把入队未生效参数并入执行器回包；没有 warnings 时保持原对象形状不变。 */
export function withWarnings<T extends object>(
  value: T,
  warnings: ReadonlyArray<string> | undefined,
): T & { warnings?: Array<string> } {
  if (warnings === undefined || warnings.length === 0) {
    return value;
  }
  return { ...value, warnings: [...warnings] };
}

/** MCP 生视频：建片并按跳过合成模式启动逐镜生成，把影片入队 warnings 带回回包。 */
export async function renderWorkshopShotVideo(
  input: RenderShotVideoInput,
  owner: { projectId: string; userId: string },
): Promise<RenderShotVideoResult> {
  const created = await createFilmFromProject({
    userId: owner.userId,
    projectId: owner.projectId,
    shotIds: [input.shotId],
  });
  const started = await startFilm(created.id, { skipCompose: true });
  return withWarnings({ status: "submitted", taskId: created.id }, started?.warnings);
}
