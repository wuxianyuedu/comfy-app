/** 合同层的浏览器 / 客户端调用面。
 *
 * 这是 `codeFilm.*` 各 procedure 的真实消费方（E3′）：合同编辑器、Agent 面板与
 * 季编排都从这里取数，避免各处直接拼 tRPC 路径。只做薄封装，不含业务编排。 */
import { vanillaApi } from "~/trpc/vanilla";
import {
  isTerminalRenderStatus,
  parseRenderStreamFrame,
  RENDER_STREAM_STATUS_NOT_FOUND,
  type CodeFilmRenderFrame,
} from "./render-status";
import type { CodeFilm, CodeFilmRender } from "~/server/db/schema";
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

/** 季合同预览里的单集问题与帧区间（界面拆集表直接消费）。 */
export type SeasonPreviewIssue = { message: string; path: string };

export type SeasonPreviewEpisode = {
  endFrame: number;
  episodeNumber: number;
  issues: Array<SeasonPreviewIssue>;
  ok: boolean;
  shots: number;
  startFrame: number;
  title: string;
  totalFrames: number;
};

export type SeasonPreviewResult = {
  episodes: Array<SeasonPreviewEpisode>;
  issues: Array<SeasonPreviewIssue>;
};

/** 季合同拆集预览（跨集帧时钟与引用校验），不落库；问题随预览返回。 */
export async function previewSeason(season: unknown): Promise<SeasonPreviewResult> {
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

/* ── P4-B：持久化 / 渲染历史 / 逐镜重渲 / 成片 ───────────────────────────
 * 这 8 个封装是 `codeFilm.*` 新 procedure 的真实消费方（E3′）：P4-C 工作台
 * 只从这里取数，不直接拼 tRPC 路径。 */

/** 保存合同：无 id 新建（version=1），有 id 覆盖并把 version +1。 */
export async function saveCodeFilm(input: {
  contract: unknown;
  id?: string;
  projectId?: string;
  title: string;
}): Promise<CodeFilm> {
  return vanillaApi.codeFilm.saveFilm.mutate(input);
}

/** 当前用户的成片列表（最近更新在前）。 */
export async function listCodeFilms(): Promise<Array<CodeFilm>> {
  return vanillaApi.codeFilm.listFilms.query();
}

/** 单部成片 + 全部渲染历史。 */
export async function getCodeFilm(
  id: string,
): Promise<{ film: CodeFilm; renders: Array<CodeFilmRender> }> {
  return vanillaApi.codeFilm.getFilm.query({ id });
}

/** 一部成片的渲染历史（最近创建在前）。 */
export async function listCodeFilmRenders(filmId: string): Promise<Array<CodeFilmRender>> {
  return vanillaApi.codeFilm.renders.query({ filmId });
}

/** 逐镜渲染（显式触发）：立刻返回 PENDING 行，进度走 SSE 流。 */
export async function renderCodeFilmShot(input: {
  filmId: string;
  shotId: string;
}): Promise<CodeFilmRender> {
  return vanillaApi.codeFilm.renderShot.mutate(input);
}

/** 取消一次渲染（排队中或进行中）。 */
export async function cancelCodeFilmRender(renderId: string): Promise<{ cancelled: boolean }> {
  return vanillaApi.codeFilm.cancelRender.mutate({ renderId });
}

/** 采用某一版（只挪 adoptedAt 指针，不删历史）。 */
export async function adoptCodeFilmRender(
  renderId: string,
): Promise<{ adopted: boolean; renderId: string }> {
  return vanillaApi.codeFilm.adoptRender.mutate({ renderId });
}

/** 合成成片：拼接每镜采用的片段，返回实测时长与地址。 */
export async function composeCodeFilm(filmId: string): Promise<{
  durationSec: number;
  outputUrl: string;
  path: string;
}> {
  return vanillaApi.codeFilm.compose.mutate({ filmId });
}

/** 订阅一次渲染的进度流（`GET /api/codefilm/renders/[id]/stream`）。
 *
 *  返回退订函数；终态（DONE / FAILED / CANCELLED）或 NOT_FOUND 帧到达后自动关流。
 *  与 `generation-client.ts::watchTask` 同一形态：传输在 lib、状态在 hook。 */
export function watchCodeFilmRender(
  renderId: string,
  onFrame: (frame: CodeFilmRenderFrame) => void,
): () => void {
  const es = new EventSource(`/api/codefilm/renders/${renderId}/stream`);
  let closed = false;
  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    es.close();
  };
  es.onmessage = (event: MessageEvent<string>) => {
    let raw: unknown;
    try {
      raw = JSON.parse(event.data);
    } catch {
      return;
    }
    const frame = parseRenderStreamFrame(raw);
    if (frame === null) {
      return;
    }
    onFrame(frame);
    if (isTerminalRenderStatus(frame.status) || frame.status === RENDER_STREAM_STATUS_NOT_FOUND) {
      close();
    }
  };
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) {
      closed = true;
    }
  };
  return close;
}
