/**
 * 测试里重复出现的 `vi.mock` 工厂体（单号 7125）：声明仍留在各测试文件顶层，
 * 只把逐字相同的工厂实现收在这里，供各文件按需动态 import 后调用。
 */
import { vi } from "vitest";
import type * as AppRuntimeLogModule from "~/lib/log/app-runtime-log";
import type * as EnvfileModule from "~/lib/envfile";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
import type * as LoggerModule from "~/lib/core/logger";
import type * as RawModule from "~/lib/comfyui/raw";

type ImportOriginal = <T extends object = Record<string, unknown>>() => Promise<T>;

export const mockFactory01 = () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
});

export const mockFactory02 = async () => {
  const { createTestDb } = await import("../harness/test-db");
  return { db: createTestDb() };
};

export const mockFactory03 = async () => {
  const { createTestDb } = await import("../harness/test-db");
  return { db: createTestDb() };
};

export const mockFactory04 = () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

export const mockFactory05 = async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: () => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE) };
};

export const mockFactory06 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

export const mockFactory07 = (orchestrator: unknown) => orchestrator;

export const mockFactory08 = (getToast: () => unknown) => ({ useToast: () => getToast() });

export const mockFactory09 = () => ({});

export const mockFactory10 = async () => {
  const { createTestDb } = await import("../harness/test-db");
  return { db: createTestDb() };
};

export const mockFactory11 = () => ({
  generateShotPreview: vi.fn(() => Promise.resolve(null)),
});

export const mockFactory12 = (synthesizeFirstFrame: unknown) => ({ synthesizeFirstFrame });

export const mockFactory13 = () => ({ useRouter: () => ({ push: () => undefined }) });

export const mockFactory14 = async () => {
  const { dbMockBoundary } = await import("./wire-mock-boundary");
  return dbMockBoundary();
};

export const mockFactory15 = () => ({
  buildScriptMarkdownMessages: () => [{ role: "user", content: "x" }],
});

export const mockFactory16 = (createTask: unknown) => ({ createWorkflowRunTask: createTask });

export const mockFactory17 = (logger: unknown) => ({ logger });

export const mockFactory18 = (requireRequestUser: () => unknown) => ({
  requireRequestUser: () => requireRequestUser(),
});

export const mockFactory19 = async () => {
  const { createTestDb } = await import("../harness/test-db");
  return { workshopDb: createTestDb() };
};

export const mockFactory20 = async () => {
  const { sessionMockBoundary } = await import("./wire-mock-boundary");
  return sessionMockBoundary();
};

export const mockFactory21 = async (importOriginal: ImportOriginal) => {
  const actual = await importOriginal();
  const { nextServerConnectionMockBoundary } = await import("./wire-mock-boundary");
  return nextServerConnectionMockBoundary(actual);
};

export const mockFactory22 = () => ({
  createFilmFromProject: vi.fn(() => ({ id: "film-1", shots: 1 })),
  startFilm: vi.fn(() => undefined),
});

export const mockFactory23 = (isAuthed: () => boolean) => ({
  requireRequestUser: () => (isAuthed() ? { id: "u1", email: "t@example.com", name: null } : null),
});

export const mockFactory24 = (userMock: unknown) => ({
  requireRequestUser: userMock,
});

export const mockFactory25 = async (importOriginal: ImportOriginal) => {
  const { loggerMockBoundary } = await import("./wire-mock-boundary");
  return loggerMockBoundary(await importOriginal<typeof LoggerModule>());
};

export const mockFactory26 = () => ({
  advanceRunLoop: vi.fn(() => undefined),
});

export const mockFactory27 = () => ({
  db: { transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({}) },
});

export const mockFactory28 = () => ({ db: {} });

export const mockFactory29 = (
  getLLMConfig: unknown,
  completeLLM: unknown,
  completeLLMStructured: unknown,
) => ({
  getLLMConfig,
  completeLLM,
  completeLLMStructured,
});

export const mockFactory30 = () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

export const mockFactory31 = () => ({
  resolveExecutorClaim: vi.fn(() => "inline" as const),
});

export const mockFactory32 = () => ({
  resolveFilmFirstFrame: vi.fn((value: string) => Promise.resolve(value)),
});

export const mockFactory33 = (synth: unknown) => ({ synthesizeFirstFrame: synth });

export const mockFactory34 = (modeContractsStub: unknown) => ({
  useModeContracts: () => modeContractsStub,
});

export const mockFactory35 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal<typeof EnvfileModule>()),
  readEnvVar: vi.fn(() => null),
});

export const mockFactory36 = () => ({ ProjectActivityPanel: () => null });

export const mockFactory37 = (appendFilmLog: unknown) => ({ appendFilmLog });

export const mockFactory38 = () => ({ cancelTask: vi.fn() });

export const mockFactory39 = (createLipSyncTask: unknown) => ({
  createLipSyncVideoTask: createLipSyncTask,
});

export const mockFactory40 = (clockMock: unknown) => ({ formatClock: clockMock });

export const mockFactory41 = () => ({
  generateWorkflowPortrait: vi.fn(),
  generateRemotePortrait: vi.fn(),
  importPortraitFile: vi.fn(),
});

export const mockFactory42 = () => ({
  isComfyStarting: vi.fn().mockReturnValue(false),
});

export const mockFactory43 = () => ({
  kickQueue: vi.fn(),
});

export const mockFactory44 = (lipSyncTemplate: unknown, shouldUseLipSync: unknown) => ({
  lipSyncFallbackNotice: () => null,
  lipSyncWorkflowTemplate: lipSyncTemplate,
  shouldUseLipSyncChannel: shouldUseLipSync,
});

export const mockFactory45 = (loggerMock: unknown) => ({ logger: loggerMock });

export const mockFactory46 = () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
});

export const mockFactory47 = () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
});

export const mockFactory48 = () => ({
  mcpCompileContract: vi.fn(() => Promise.resolve({ attempts: 1, contract: {} })),
});

export const mockFactory49 = (prodRepo: unknown) => ({ productionRepository: prodRepo });

export const mockFactory50 = () => ({
  reviewContent: vi.fn(),
  reviewScript: vi.fn(),
  reviseScript: vi.fn(),
  reviewShotImage: vi.fn(),
  regenerateShot: vi.fn(),
});

export const mockFactory51 = (spawnMock: unknown) => ({ spawn: spawnMock });

export const mockFactory52 = () => ({ synthesizeFirstFrame: vi.fn() });

export const mockFactory53 = () => ({
  useExternalAction: () => ({
    busy: false,
    runWithTarget: async (target: string, run: (t: string) => Promise<unknown>) => run(target),
  }),
});

export const mockFactory54 = () => ({
  useModeContracts: () => ({ contracts: [], loading: false, save: vi.fn() }),
});

export const mockFactory55 = (getToast: () => unknown) => ({ useToast: () => getToast() });

export const mockFactory56 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
});

export const mockFactory57 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal<typeof ImportSourceModule>()),
  importFromLocalPath: vi.fn(),
  reimportFromSource: vi.fn(),
});

export const mockFactory58 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal<typeof RawModule>()),
  fetchObjectInfo: vi.fn(() => null),
});

export const mockFactory59 = (getSessionMock: unknown) => ({
  auth: { api: { getSession: getSessionMock } },
});

export const mockFactory60 = (mocks: { cancelTask: unknown }) => ({ cancelTask: mocks.cancelTask });

export const mockFactory61 = () => ({ cliProcs: new Map() });

export const mockFactory62 = () => ({ connect: vi.fn() });

export const mockFactory63 = (filmRepo: unknown, shotRepo: unknown) => ({
  filmRepository: filmRepo,
  filmShotRepository: shotRepo,
});

export const mockFactory64 = () => ({ getComfyQueue: vi.fn(() => Promise.resolve(null)) });

export const mockFactory65 = (
  getLLMConfig: unknown,
  completeLLM: unknown,
  completeLLMStructured: unknown,
) => ({ getLLMConfig, completeLLM, completeLLMStructured });

export const mockFactory66 = (
  getLLMConfig: unknown,
  completeLLMStructured: unknown,
  completeLLM: unknown,
  getVisionLLMConfig: unknown,
) => ({
  getLLMConfig,
  completeLLMStructured,
  completeLLM,
  getVisionLLMConfig,
});

export const mockFactory67 = () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
});

export const mockFactory68 = () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
});

export const mockFactory69 = () => ({ productionRepository: {} });

export const mockFactory70 = () => ({ resolveComfyLaunchPlan: vi.fn() });

export const mockFactory71 = (saveComfySettings: unknown) => ({ saveComfySettings });

export const mockFactory72 = (controllerRef: { current: unknown }) => ({
  useCodeFilmWorkspace: () => {
    if (controllerRef.current === null) {
      throw new Error("测试未初始化 CodeFilmWorkspace controller");
    }
    return controllerRef.current;
  },
});

export const mockFactory73 = () => ({
  useEpisodeTargetDuration: () => null,
});

export const mockFactory74 = () => ({ workshopDb: {} });

export const mockFactory75 = (io: unknown) => io;

export const mockFactory76 = () => {
  throw new Error("server-only in tests");
};

export const mockFactory77 = async (
  importOriginal: ImportOriginal,
  mocks: { execFile: unknown },
) => ({
  ...(await importOriginal()),
  execFile: mocks.execFile,
});

export const mockFactory78 = async (importOriginal: ImportOriginal) => ({
  ...(await importOriginal<typeof AppRuntimeLogModule>()),
  createAppRuntimeLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
});
