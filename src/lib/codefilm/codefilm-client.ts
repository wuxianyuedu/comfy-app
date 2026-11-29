/** 合同层的浏览器 / 客户端调用面。
 *
 * 这是 `codeFilm.*` 各 procedure 的真实消费方（E3′）：合同编辑器、Agent 面板与
 * 季编排都从这里取数，避免各处直接拼 tRPC 路径。只做薄封装，不含业务编排。 */
import { vanillaApi } from "~/trpc/vanilla";
import type { CodeFilmContract } from "./contract-schema";
import type { QaReport } from "./qa-rules";

/** 编译预览：校验 + 补默认值，返回规范化合同。 */
export async function compileContractPreview(contract: unknown): Promise<CodeFilmContract> {
  const res = await vanillaApi.codeFilm.compile.mutate(contract);
  return res.contract;
}

/** 静态 QA：返回逐条字段路径，不抛错。 */
export async function validateContract(contract: unknown): Promise<QaReport> {
  return vanillaApi.codeFilm.validate.query(contract);
}

/** 从剧本文本让 LLM 编译出合同（不落库）。 */
export async function generateContract(input: {
  meta?: { title?: string; tone?: string };
  scriptMarkdown: string;
  targetShots?: number;
}): Promise<unknown> {
  return vanillaApi.codeFilm.generate.mutate(input);
}

/** 合同落 production.shots + 逐镜入队；返回逐镜 taskId 供 status 查询。 */
export async function renderCodeFilm(input: {
  contract: unknown;
  fps?: number;
  projectId?: string;
  videoWorkflowId: string;
}): Promise<{ projectId: string | null; shotsWritten: number; tasks: Array<unknown> }> {
  return vanillaApi.codeFilm.render.mutate(input);
}

/** 季合同拆集预览（跨集帧时钟与引用校验），不落库。 */
export async function previewSeason(season: unknown): Promise<{
  episodes: Array<{ shots: number; title: string; totalFrames: number }>;
  issues: Array<{ message: string; path: string }>;
}> {
  return vanillaApi.codeFilm.seasonPreview.query(season);
}

/** 季合同逐集落库；随后调用方复用 seriesGeneration.batchGenerateSeason 入队。 */
export async function renderSeason(input: {
  season: unknown;
  seasonId: string;
}): Promise<{ episodesWritten: Array<number>; seasonId: string; shotsWritten: number }> {
  return vanillaApi.codeFilm.renderSeason.mutate(input);
}

/** 代码渲染：合同 → RenderPlan → ffmpeg mp4，返回可访问 URL。 */
export async function renderCodeVideo(input: {
  backend?: "ffmpeg" | "three";
  contract: unknown;
  frameStep?: number;
  renderId: string;
}): Promise<{ clipUrl: string; outputPath: string; renderedFrames?: number }> {
  return vanillaApi.codeFilm.renderVideo.mutate(input);
}

/** 按任务 id 批量取逐镜状态。 */
export async function codeFilmStatus(
  taskIds: Array<string>,
): Promise<Array<{ id: string; status: string }>> {
  return vanillaApi.codeFilm.status.query({ taskIds });
}

/** 合同 → 镜头 / 运行入参预览（QA 不通过时服务端抛 BAD_REQUEST）。 */
export async function previewShots(
  contract: unknown,
  fps?: number,
): Promise<{
  runs: Array<{ index: number; shotId: string; values: { frames?: number } }>;
  shots: Array<{ duration: number; id: string; index: number }>;
}> {
  return vanillaApi.codeFilm.toShots.query({ contract, fps });
}
