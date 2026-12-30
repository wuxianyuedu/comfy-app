/* sequential-await: 有界轮询按间隔顺序等应用返回最新状态，避免并发重复请求 */
/**
 * HTTP 工坊媒体执行器：供 stdio MCP 调用运行中的应用。
 *
 * 通过 tRPC HTTP 端点把媒体执行请求交给应用内的同一入口，避免在 MCP 进程里
 * 直投 ComfyUI/API（第二条执行栈）。
 */
import { clamp } from "~/lib/clamp";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { isRecord } from "~/lib/is-record";

import type {
  CodeFilmCancelInput,
  CodeFilmCancelResult,
  CodeFilmExecutor,
  CodeFilmResult,
  CodeFilmResultInput,
  CodeFilmStartInput,
  CodeFilmStartResult,
  CodeFilmStatusInput,
  CodeFilmStatusResult,
} from "~/server/mcp/codefilm-executor";
import type {
  AddToAssetLibraryInput,
  CreateEpisodeInput,
  CreateSeriesAssetInput,
  CreateSeriesInput,
  LinkSeriesAssetInput,
  ListAssetsInput,
  ListEpisodesInput,
  ListSeriesAssetsInput,
  ListSeriesInput,
  ListSkillsInput,
  ListWorkflowsInput,
  PromoteCharacterToSeriesInput,
  AutoselectShotInput,
  ComposeInput,
  ComposeResult,
  GetQueueInput,
  MediaTaskStatus,
  RegenerateShotInput,
  RenderShotImageInput,
  RenderShotImageResult,
  RenderShotVideoInput,
  RenderShotVideoResult,
  ReviewCharacterInput,
  ReviewScriptInput,
  ReviewShotInput,
  ReviseScriptInput,
  StartRunInput,
  StartRunResult,
  SubmitTaskResult,
  SynthesizeShotAudioInput,
  SynthesizeShotAudioResult,
  UploadShotAudioInput,
  UploadShotAudioResult,
  WorkshopMediaExecutor,
  WorkshopSkillCatalog,
  WorkshopVoiceCatalog,
  WorkshopWorkflowCatalog,
} from "~/server/mcp/media-executor";
import type { WorkshopQueueStatus } from "~/server/workshop/queue";

function unwrap<T>(payload: unknown): T {
  if (isRecord(payload) && isRecord(payload["result"]) && isRecord(payload["result"]["data"])) {
    const data = payload["result"]["data"];
    if (isRecord(data) && "json" in data) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- HTTP JSON 边界：tRPC envelope 已按字段收窄
      return data["json"] as T;
    }
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- HTTP JSON 边界：非 envelope 时按调用方声明的响应类型读取
  return payload as T;
}

async function post<T>(base: string, path: string, input: unknown): Promise<T> {
  const res = await safeFetch(`${base.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ json: input }),
    scenario: "llm-upstream",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`应用请求失败 (${res.status}): ${text.slice(0, 300)}`);
  }
  const parsed: unknown = text ? JSON.parse(text) : null;
  return unwrap<T>(parsed);
}

async function get<T>(base: string, path: string, input: unknown): Promise<T> {
  const encoded = encodeURIComponent(JSON.stringify({ json: input }));
  const res = await safeFetch(`${base.replace(/\/$/, "")}${path}?input=${encoded}`, {
    scenario: "llm-upstream",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`应用请求失败 (${res.status}): ${text.slice(0, 300)}`);
  }
  const parsed: unknown = text ? JSON.parse(text) : null;
  return unwrap<T>(parsed);
}

export function createHttpMediaExecutor(baseUrl: string): WorkshopMediaExecutor {
  return {
    async renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult> {
      return post<RenderShotImageResult>(baseUrl, "/api/trpc/workshop.renderShotImage", input);
    },
    async submitShotImage(input: RenderShotImageInput): Promise<SubmitTaskResult> {
      return post<SubmitTaskResult>(baseUrl, "/api/trpc/workshop.submitShotImage", input);
    },
    async renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult> {
      return post<RenderShotVideoResult>(baseUrl, "/api/trpc/workshop.renderShotVideo", input);
    },
    async startRun(input: StartRunInput): Promise<StartRunResult> {
      return post<StartRunResult>(baseUrl, "/api/trpc/workshop.startRun", input);
    },
    async submitCompose(input: ComposeInput): Promise<SubmitTaskResult> {
      return post<SubmitTaskResult>(baseUrl, "/api/trpc/workshop.submitCompose", input);
    },
    async compose(input: ComposeInput): Promise<ComposeResult> {
      return post<ComposeResult>(baseUrl, "/api/trpc/workshop.composeFinal", input);
    },
    async getVideoStatus(input: {
      sessionId: string;
      shotId: string;
    }): Promise<MediaTaskStatus & { pending?: boolean; url?: string }> {
      return get(baseUrl, "/api/trpc/workshop.getVideoStatus", input);
    },
    /* 状态查询收口到应用执行器：成片合成任务的账本在应用进程里
     * （compose:<sessionId>），task.get 只认工作流任务行 —— 经 workshop.getTaskStatus
     * 两条都查得到。 */
    async getTaskStatus(taskId: string): Promise<MediaTaskStatus> {
      return get(baseUrl, "/api/trpc/workshop.getTaskStatus", { taskId });
    },
    async getQueue(input?: GetQueueInput): Promise<WorkshopQueueStatus> {
      return get(baseUrl, "/api/trpc/workshop.getQueue", input ?? {});
    },
    async cancelTask(taskId: string): Promise<{ cancelled: boolean }> {
      await post(baseUrl, "/api/trpc/task.cancel", { id: taskId });
      return { cancelled: true };
    },
    async reviewScript(input: ReviewScriptInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.reviewScript", input);
    },
    async reviseScript(input: ReviseScriptInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.reviseScript", input);
    },
    async listScriptRevisions(input: { sessionId: string }): Promise<unknown> {
      return get(baseUrl, "/api/trpc/workshop.scriptRevisions", input);
    },
    async restoreScriptRevision(input: {
      revisionId: string;
      sessionId: string;
    }): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.restoreScriptRevision", input);
    },
    async reviewShot(input: ReviewShotInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.reviewShot", input);
    },
    async reviewShotImageReview(input: ReviewShotInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.reviewShotImage", input);
    },
    async reviewCharacter(input: ReviewCharacterInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.reviewCharacter", input);
    },
    async autoselectShot(input: AutoselectShotInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.autoselectShot", input);
    },
    async regenerateShot(input: RegenerateShotInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.regenerateShot", input);
    },
    async listVoices(input: { sessionId: string }): Promise<WorkshopVoiceCatalog> {
      return get(baseUrl, "/api/trpc/workshop.listVoices", input);
    },
    async listWorkflows(input: ListWorkflowsInput): Promise<WorkshopWorkflowCatalog> {
      return get(baseUrl, "/api/trpc/workshop.listWorkflows", input);
    },
    async listSkills(input: ListSkillsInput = {}): Promise<WorkshopSkillCatalog> {
      return get(baseUrl, "/api/trpc/workshop.listSkills", input);
    },
    async synthesizeShotAudio(input: SynthesizeShotAudioInput): Promise<SynthesizeShotAudioResult> {
      return post(baseUrl, "/api/trpc/workshop.synthesizeShotAudio", input);
    },
    async uploadShotAudio(input: UploadShotAudioInput): Promise<UploadShotAudioResult> {
      return post(baseUrl, "/api/trpc/workshop.uploadShotAudio", input);
    },
    async listSeries(input: ListSeriesInput = {}): Promise<unknown> {
      return get(baseUrl, "/api/trpc/workshop.listSeries", input);
    },
    async createSeries(input: CreateSeriesInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.createSeries", input);
    },
    async listEpisodes(input: ListEpisodesInput = {}): Promise<unknown> {
      return get(baseUrl, "/api/trpc/workshop.listEpisodes", input);
    },
    async createEpisode(input: CreateEpisodeInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.createEpisode", input);
    },
    async listSeriesAssets(input: ListSeriesAssetsInput): Promise<unknown> {
      return get(baseUrl, "/api/trpc/workshop.listSeriesAssets", input);
    },
    async createSeriesAsset(input: CreateSeriesAssetInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.createSeriesAsset", input);
    },
    async linkSeriesAsset(input: LinkSeriesAssetInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.linkSeriesAsset", input);
    },
    async unlinkSeriesAsset(input: LinkSeriesAssetInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.unlinkSeriesAsset", input);
    },
    async promoteCharacterToSeries(input: PromoteCharacterToSeriesInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.promoteCharacterToSeries", input);
    },
    async listAssets(input: ListAssetsInput = {}): Promise<unknown> {
      return get(baseUrl, "/api/trpc/workshop.listAssets", input);
    },
    async addToAssetLibrary(input: AddToAssetLibraryInput): Promise<unknown> {
      return post(baseUrl, "/api/trpc/workshop.addToAssetLibrary", input);
    },
  };
}

const CODE_FILM_POLL_MS = 1000;

async function codeFilmSleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** stdio / 独立 HTTP MCP 的代码成片执行器：经 tRPC 调运行中的应用同一套服务函数。 */
export function createHttpCodeFilmExecutor(baseUrl: string): CodeFilmExecutor {
  async function readStatus(
    filmId: string,
    wait: boolean,
    waitSeconds: number | undefined,
  ): Promise<CodeFilmStatusResult> {
    const wantsWait = wait || waitSeconds !== undefined;
    const budget = clamp(waitSeconds ?? 50, 1, 60);
    const deadline = Date.now() + (wantsWait ? budget * 1000 : 0);
    let status = await get<CodeFilmStatusResult>(baseUrl, "/api/trpc/codeFilm.renderStatus", {
      filmId,
    });
    if (wantsWait) {
      while (status.pending && Date.now() < deadline) {
        await codeFilmSleep(CODE_FILM_POLL_MS);
        status = await get<CodeFilmStatusResult>(baseUrl, "/api/trpc/codeFilm.renderStatus", {
          filmId,
        });
      }
      return status.pending ? { ...status, timedOut: true } : status;
    }
    return status;
  }

  return {
    async startRender(input: CodeFilmStartInput): Promise<CodeFilmStartResult> {
      return post<CodeFilmStartResult>(baseUrl, "/api/trpc/codeFilm.startRender", {
        contract: input.contract,
        filmId: input.filmId,
        projectId: input.projectId,
        title: input.title,
      });
    },
    async getStatus(input: CodeFilmStatusInput): Promise<CodeFilmStatusResult> {
      return readStatus(input.filmId, input.wait === true, input.waitSeconds);
    },
    async cancel(input: CodeFilmCancelInput): Promise<CodeFilmCancelResult> {
      return post<CodeFilmCancelResult>(baseUrl, "/api/trpc/codeFilm.cancelFilmRender", {
        filmId: input.filmId,
        renderId: input.renderId,
      });
    },
    async getFilm(input: CodeFilmResultInput): Promise<CodeFilmResult> {
      return get<CodeFilmResult>(baseUrl, "/api/trpc/codeFilm.filmResult", {
        filmId: input.filmId,
      });
    },
  };
}
