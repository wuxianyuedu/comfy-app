/** 代码成片执行器接口（纯类型）。
 *
 * MCP 的 codefilm 执行面不在 MCP 进程里直跑 Blender / ffmpeg，而是把活交给
 * 应用内同一套服务端函数：应用内 MCP 注入直调实现，stdio / 独立 HTTP 入口
 * 经 tRPC 调运行中的应用。形状与 `media-executor.ts` 同一条纪律。 */

export type CodeFilmStartInput = {
  contract?: unknown;
  filmId?: string | undefined;
  projectId?: string | undefined;
  title?: string | undefined;
  userId?: string | null | undefined;
};

export type CodeFilmStartShot = {
  renderId: string;
  shotId: string;
  status: string;
};

export type CodeFilmStartResult = {
  filmId: string;
  ok: true;
  shots: Array<CodeFilmStartShot>;
  status: "pending";
  title: string;
};

export type CodeFilmShotStatus = {
  adopted: boolean;
  error: string | null;
  outputUrl: string | null;
  progress: number | null;
  renderId: string | null;
  shotId: string;
  status: "cancelled" | "failed" | "pending" | "running" | "succeeded";
};

export type CodeFilmStatusResult = {
  error?: string;
  filmId: string;
  finalVideo: string | null;
  issues?: Array<{ message: string; path: string }>;
  ok: boolean;
  outcome: "cancelled" | "failed" | "pending" | "succeeded";
  path: string | null;
  pending: boolean;
  shots: Array<CodeFilmShotStatus>;
  status: "cancelled" | "failed" | "pending" | "succeeded";
  timedOut: boolean;
  title: string;
};

export type CodeFilmCancelInput = {
  filmId?: string | undefined;
  renderId?: string | undefined;
  userId?: string | null | undefined;
};

export type CodeFilmCancelResult = {
  cancelled: boolean;
  cancelledRenderIds: Array<string>;
  ok: true;
};

export type CodeFilmAdoptedVersion = {
  adopted: boolean;
  adoptedAt: string | null;
  fallback: boolean;
  finishedAt: string | null;
  outputUrl: string | null;
  renderId: string | null;
  shotId: string;
  status: string | null;
};

export type CodeFilmResult = {
  filmId: string;
  finalVideo: string | null;
  ok: true;
  path: string | null;
  shots: Array<CodeFilmAdoptedVersion>;
  title: string;
  updatedAt: string;
  version: number;
};

export type CodeFilmStatusInput = {
  filmId: string;
  userId?: string | null | undefined;
  wait?: boolean | undefined;
  waitSeconds?: number | undefined;
};

export type CodeFilmResultInput = {
  filmId: string;
  userId?: string | null | undefined;
};

export type CodeFilmExecutor = {
  cancel(input: CodeFilmCancelInput): Promise<CodeFilmCancelResult>;
  getFilm(input: CodeFilmResultInput): Promise<CodeFilmResult>;
  getStatus(input: CodeFilmStatusInput): Promise<CodeFilmStatusResult>;
  startRender(input: CodeFilmStartInput): Promise<CodeFilmStartResult>;
};
