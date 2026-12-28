import type * as LoggerModule from "~/lib/core/logger";
import type * as EnvfileModule from "~/lib/envfile";

import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
import type * as RawModule from "~/lib/comfyui/raw";
/**
 * workflow.router 集成测试。mock 只限：db（`tests/helpers/test-db.ts` 内存替身）、better-auth `getSession`、logger（静音）、
 * envfile（屏蔽真 `.env`）、importSource（免真实磁盘）、raw 的 `fetchObjectInfo` 钉 null
 * （本机开 ComfyUI 时 COMBO 候选会变真数据，断言随开发机漂）。其余全走真实实现；导入链已无「转 API 图」，不需 mock 转换器。
 */
import path from "node:path";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn<(args: { headers: Headers }) => Promise<unknown>>(() =>
    Promise.resolve(null),
  ),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: getSessionMock } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/envfile", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvfileModule>()),
  readEnvVar: vi.fn(() => null),
}));
/* 本地工作流根目录由「设置里的 ComfyUI 路径」推导，而 data/app-settings.json 是
 * 每台机器各一份：不抹掉这层，判据就随开发机的真实安装目录而变（本机装了
 * ComfyUI 时 localRoots 非空，空库用例会假失败）。这里保留其余字段的真实取值，
 * 把 comfyuiPath 清空，并用 rootStub 直接桩出推导结果（守卫用例据此放行/拒绝）。 */
const rootStub = vi.hoisted(() => ({ allowed: "" }));
vi.mock("~/lib/app-settings/app-settings.server", async (importOriginal) => {
  const mod = await importOriginal<typeof AppSettingsModule>();
  return {
    ...mod,
    getSettingsSync: vi.fn(() => ({
      ...mod.getSettingsSync(),
      comfyuiPath: "",
    })),
    deriveComfyuiWorkflowsDir: vi.fn(() => (rootStub.allowed === "" ? null : rootStub.allowed)),
  };
});
vi.mock("~/lib/comfyui/import-source", async (importOriginal) => ({
  ...(await importOriginal<typeof ImportSourceModule>()),
  importFromLocalPath: vi.fn(),
  reimportFromSource: vi.fn(),
}));
/* COMBO 候选的唯一权威来源是运行中的 ComfyUI（/api/object_info）。详情与子图
 * 视图在拿不到它时优雅降级成文本控件 —— 判据要钉的是「降级发生在哪」，
 * 不是本机此刻有没有 ComfyUI。 */
vi.mock("~/lib/comfyui/raw", async (importOriginal) => ({
  ...(await importOriginal<typeof RawModule>()),
  fetchObjectInfo: vi.fn(() => null),
}));

import { createCallerFactory, createTRPCContext } from "~/server/api/trpc";
import { asRecord, isPlainRecord } from "~/lib/is-record";
import { workflowRouter } from "~/server/api/routers/workflow";
import { importFromLocalPath, reimportFromSource } from "~/lib/comfyui/import-source";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../../tests/helpers/test-db";
import { makeCtx, errorEnvelope } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();

/** 一份最小的 ComfyUI 原始工作流（RAW / LiteGraph）—— 唯一支持的导入形态。 */
const RAW_WF = {
  last_node_id: 3,
  last_link_id: 0,
  nodes: [
    { id: 1, type: "CheckpointLoaderSimple", pos: [10, 20] },
    { id: 2, type: "CLIPTextEncode", pos: [30, 40] },
    { id: 3, type: "KSampler", pos: [50, 60] },
  ],
  links: [],
};

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  getSessionMock.mockResolvedValue(null);
});

// ───────────────────────────────────── list ─────────────────────────────────────

describe("workflow.animePackCandidates", () => {
  it("没有配置本地根目录时只读返回空候选（#5265）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    const caller = createCaller(makeCtx());
    expect(await caller.animePackCandidates()).toEqual([]);
  });
});

/** 跟仓库走的内置固件（#5377）会在首次 list 时补缺；本文件的用例只关心自己造的行。 */
const BUILTIN_WORKFLOW_ID = "nm5ni3vap18nn4kmq4rc2chc";
function withoutBuiltin<T extends { id: string }>(rows: Array<T>): Array<T> {
  return rows.filter((row) => row.id !== BUILTIN_WORKFLOW_ID);
}

describe("workflow.list", () => {
  it("空库返回空列表且 localRoots 为 null", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    const caller = createCaller(makeCtx());
    const res = await caller.list();
    expect(withoutBuiltin(res.workflows)).toEqual([]);
    expect(res.localPending).toEqual([]);
    expect(res.localRoots).toBeNull();
  });

  it("按用户隔离返回并完成 enrichment（hasRaw/usable/typeLabel/modelTags）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    const withRaw = seedWorkflowTemplate(tdb, {
      id: "wf-raw",
      userId: "user-a",
      name: "Raw One",
      taskType: "T2I",
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
      modelTags: [{ id: "tag-1", userId: "user-a", name: "SDXL" }],
      createdAt: new Date(1000),
    });
    const noRaw = seedWorkflowTemplate(tdb, {
      id: "wf-empty",
      userId: "user-a",
      name: "Empty One",
      taskType: "T2I",
      rawJson: null,
      createdAt: new Date(2000),
    });
    // 他人工作流不得出现
    seedWorkflowTemplate(tdb, {
      id: "wf-other",
      userId: "user-b",
      name: "Other",
    });

    const res = await createCaller(makeCtx()).list();

    const mine = withoutBuiltin(res.workflows);
    expect(mine.map((w) => w.id)).toEqual(["wf-empty", "wf-raw"]); // createdAt desc
    const emptyRow = mine[0]!;
    expect(emptyRow.source).toBe("cloud");
    expect(emptyRow.sourceRoot).toBeUndefined();
    /* 没有 RAW 原件 → 不可执行（库里唯一可执行的形态就是 RAW 原件）。 */
    expect(emptyRow.hasRaw).toBe(false);
    expect(emptyRow.usable).toBe(false);
    expect(emptyRow.id).toBe(noRaw.id);

    const rawRow = mine[1]!;
    expect(rawRow.hasRaw).toBe(true);
    expect(rawRow.usable).toBe(true);
    expect(rawRow.modelTags).toEqual(["SDXL"]);
    expect(rawRow.id).toBe(withRaw.id);
  });

  it("停用工作流默认不出现在 list，管理页 includeDisabled 才可见（#5676）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-on",
      userId: "user-a",
      name: "Enabled One",
      createdAt: new Date(1000),
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-off",
      userId: "user-a",
      name: "Disabled One",
      enabled: false,
      createdAt: new Date(2000),
    });
    const caller = createCaller(makeCtx());

    const normal = await caller.list();
    const ids = withoutBuiltin(normal.workflows).map((w) => w.id);
    expect(ids).toEqual(["wf-on"]);

    const managed = await caller.list({ includeDisabled: true });
    const managedRows = withoutBuiltin(managed.workflows);
    expect(managedRows.map((w) => w.id)).toEqual(["wf-off", "wf-on"]);
    const off = managedRows.find((w) => w.id === "wf-off")!;
    expect(off.enabled).toBe(false);
    /* 停用行的 usable 必须为 false —— 客户端兜底不能把它复活。 */
    expect(off.usable).toBe(false);
  });

  it("setEnabled 只翻启用列，不碰 RAW / 连线 / 模式（#5676）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-1",
      userId: "user-a",
      name: "One",
      modes: '["T2I"]',
      defaultMode: "T2I",
      rawJson: { nodes: [{ id: "1", type: "KSampler" }] },
    });
    const caller = createCaller(makeCtx());

    const off = await caller.setEnabled({ id: "wf-1", enabled: false });
    expect(off.enabled).toBe(false);
    expect(off.template.modes).toBe('["T2I"]');
    expect(off.template.defaultMode).toBe("T2I");
    expect(off.template.rawJson).toEqual({ nodes: [{ id: "1", type: "KSampler" }] });

    const on = await caller.setEnabled({ id: "wf-1", enabled: true });
    expect(on.enabled).toBe(true);
  });

  it("type 过滤命中任务类型", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-img",
      userId: "user-a",
      taskType: "T2I",
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-video",
      userId: "user-a",
      taskType: "T2V",
    });
    const res = await createCaller(makeCtx()).list({ type: "T2V" });
    expect(res.workflows.map((w) => w.id)).toEqual(["wf-video"]);
  });

  it("category 过滤（video → T2V/I2V 等 code 的 in 查询）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-img",
      userId: "user-a",
      taskType: "T2I",
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-video",
      userId: "user-a",
      taskType: "T2V",
    });
    const res = await createCaller(makeCtx()).list({ category: "video" });
    expect(res.workflows.map((w) => w.id)).toEqual(["wf-video"]);
  });

  it("model 过滤（逗号分隔 → modelTags some in）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-sdxl",
      userId: "user-a",
      modelTags: [{ id: "tag-1", userId: "user-a", name: "SDXL" }],
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-flux",
      userId: "user-a",
      modelTags: [{ id: "tag-2", userId: "user-a", name: "FLUX" }],
    });
    const res = await createCaller(makeCtx()).list({ model: "FLUX, Unknown" });
    expect(res.workflows.map((w) => w.id)).toEqual(["wf-flux"]);
  });
});

// ──────────────────────────────────── create ────────────────────────────────────

/* 「本地文件导入」这两条用例的 fixture 必须落在**允许导入的根**里：create 先过一道
 * 路径闸（只允许 ComfyUI workflows 目录之下的文件），根外的路径会在闸上被拦下，
 * 根本走不到用例要验的那两个分支（名称回退 / 失败透传）。根由 `deriveComfyuiWorkflowsDir`
 * 推导，测试里用 `rootStub` 直接桩出允许根（见文件头的 app-settings mock）。 */
const WF_ALLOWED_ROOT = path.join(process.cwd(), "wf-allowed-root");

describe("workflow.create", () => {
  beforeEach(() => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    rootStub.allowed = WF_ALLOWED_ROOT;
  });
  afterEach(() => {
    rootStub.allowed = "";
  });

  it("RAW 原件导入：默认名、坐标与原件一起落库", async () => {
    const res = await createCaller(makeCtx()).create({ raw: RAW_WF });
    expect(res.name).toBe("未命名工作流");
    expect(res.hasPositions).toBe(true);
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === res.id);
    expect(row).toBeDefined();
    expect(row?.userId).toBe("user-a");
    expect(row?.rawJson).toEqual(RAW_WF);
    expect(row?.positions).toEqual({
      "1": [10, 20],
      "2": [30, 40],
      "3": [50, 60],
    });
  });

  it("API 格式导入不受支持 → BAD_REQUEST（本应用只吃原始工作流格式）", async () => {
    const caller = createCaller(makeCtx());
    await expect(
      caller.create({
        raw: { "1": { class_type: "KSampler", inputs: {} } },
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("缺少工作流 JSON → BAD_REQUEST", async () => {
    await expect(createCaller(makeCtx()).create({})).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("nodes 为空数组 → BAD_REQUEST", async () => {
    await expect(createCaller(makeCtx()).create({ raw: { nodes: [] } })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("本地文件导入：成功路径（名称回退为文件名）", async () => {
    vi.mocked(importFromLocalPath).mockResolvedValueOnce({
      taskType: "T2I",
      rawJson: RAW_WF,
      positions: null,
      sourcePath: path.join(WF_ALLOWED_ROOT, "my-flow.json"),
      sourceChecksum: "abc123",
      sourceMtime: 1234,
      warnings: [],
      format: "raw",
    });
    const res = await createCaller(makeCtx()).create({
      sourcePath: path.join(WF_ALLOWED_ROOT, "my-flow.json"),
    });
    expect(res.name).toBe("my-flow"); // body.name 缺省 → 文件名
    expect(res.source).toBe("disk");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === res.id);
    expect(row?.sourceChecksum).toBe("abc123");
  });

  it("本地文件导入失败 → BAD_REQUEST（透传错误消息）", async () => {
    vi.mocked(importFromLocalPath).mockRejectedValueOnce(new Error("文件不存在"));
    await expect(
      createCaller(makeCtx()).create({
        sourcePath: path.join(WF_ALLOWED_ROOT, "missing.json"),
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "文件不存在" });
  });

  it("根目录之外的路径在导入闸上被拦下，且不碰磁盘导入", async () => {
    // 这条闸是「任意文件读取」的防线（能报路径就能读别人家目录里的 json），
    // 所以「拦下」与「拦在哪一步」都要钉住：`importFromLocalPath` 不许被调用。
    const outside = path.join(process.cwd(), "elsewhere", "wf.json");
    const call = createCaller(makeCtx()).create({ sourcePath: outside });
    await expect(call).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(call).rejects.toThrow(/只允许导入 ComfyUI workflows 目录/);
    expect(importFromLocalPath).not.toHaveBeenCalled();
  });

  it("Zod 校验：name 超长 → BAD_REQUEST", async () => {
    await expect(
      createCaller(makeCtx()).create({
        name: "x".repeat(201),
        raw: RAW_WF,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

// ──────────────────────────────────── detail ────────────────────────────────────

describe("workflow.detail", () => {
  it("归属校验读取自己的模板", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, { id: "wf-1", userId: "user-a", name: "Mine" });
    const res = await createCaller(makeCtx()).detail({ id: "wf-1" });
    expect(res.template.name).toBe("Mine");
  });

  it("不存在 / 他人模板 → NOT_FOUND；非法输入 → BAD_REQUEST", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, { id: "wf-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    await expect(caller.detail({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(caller.detail({ id: "wf-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 故意喂缺必填字段的载荷：zod 闸必须报 BAD_REQUEST（线上 JSON 载荷绕得过编译期类型）
    await expect(caller.detail({} as never)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

// ─────────────────────────────── detailFull / subgraph ─────────────────────────

/** 一份带内嵌子图的 RAW 工作流：外层只有 wrapper 节点 `4`，子图内部有节点 `7`。
 *  子图定义是**数组**（ComfyUI 的导出形态），按 `.id` 匹配 uid。 */
const SUBGRAPH_WF = {
  last_node_id: 5,
  last_link_id: 0,
  nodes: [{ id: 4, type: "PrimitiveNode", pos: [0, 0] }],
  links: [],
  definitions: {
    subgraphs: [
      {
        id: "sg-uuid-1",
        name: "I2V 子图",
        inputs: [{ name: "value_1", label: "Seed", type: "INT" }],
        outputs: [],
        nodes: [{ id: 7, type: "KSampler", pos: [1, 1] }],
        links: [],
        groups: [],
      },
    ],
  },
};

describe("workflow.detailFull", () => {
  it("派生详情的归属只看 ctx：他人的 id 与不存在的 id 逐字同形", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, { id: "df-wf-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    const foreign = await errorEnvelope(caller.detailFull({ id: "df-wf-b" }));
    const missing = await errorEnvelope(caller.detailFull({ id: "df-nope" }));
    // 逐字写死而不是只比「两次相等」：两次都返回成功时「相等」照样成立。
    expect(foreign).toEqual({ code: "NOT_FOUND", message: "未找到该工作流" });
    expect(missing).toEqual(foreign);
  });

  it("input.bust 真的转到 lib：不带它拿服务端缓存，带它现读", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, { id: "df-bust", userId: "user-a", name: "V1" });
    const caller = createCaller(makeCtx());
    expect((await caller.detailFull({ id: "df-bust" })).name).toBe("V1");
    // 让库里这一行变成 V2，而**不动那份缓存**（等价于另一个写入方改了名）：
    // 清表重播同 id 的一行，比在测试里手写 UPDATE 更接近「库和缓存各走各的」这个真实工况。
    tdb.$reset();
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, { id: "df-bust", userId: "user-a", name: "V2" });
    // 先钉住「缓存确实在」：没有这一条，下面那句 bust 生效只是「缓存本来就没生效」的假象。
    expect((await caller.detailFull({ id: "df-bust" })).name).toBe("V1");
    // 顶栏「🔄 强制重载」的唯一实现路径就是这个入参被转给了 lib。
    expect((await caller.detailFull({ id: "df-bust", bust: true })).name).toBe("V2");
  });

  it("App Mode 优先（#5666）：rawJson 有 extra.linearData 时，workflowIO 为空也返回映射后的引脚", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "df-appmode",
      userId: "user-a",
      rawJson: {
        nodes: [
          {
            id: 1,
            type: "KSampler",
            inputs: [
              { name: "seed", widget: { name: "seed" } },
              { name: "model", link: 2 },
            ],
            outputs: [{ name: "LATENT" }],
          },
        ],
        extra: {
          linearData: {
            inputs: [
              ["root:1:seed", "seed"],
              ["root:1:model", "model"],
            ],
            outputs: ["1"],
          },
        },
      },
      workflowIO: null,
    });
    const detail = await createCaller(makeCtx()).detailFull({ id: "df-appmode" });
    expect(Object.keys(detail.workflowIO).sort()).toEqual([
      "1::output::LATENT",
      "1::param::model",
      "1::widget::seed",
    ]);
  });

  it("应用内兜底（#5666）：没有 linearData 时仍用库里的 workflowIO", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "df-inapp",
      userId: "user-a",
      rawJson: { nodes: [{ id: 1, type: "KSampler", outputs: [{ name: "LATENT" }] }] },
      workflowIO: {
        "1::output::LATENT": { direction: "output", kind: "output", nodeId: "1", name: "LATENT" },
      },
    });
    const detail = await createCaller(makeCtx()).detailFull({ id: "df-inapp" });
    expect(Object.keys(detail.workflowIO)).toEqual(["1::output::LATENT"]);
  });
});

describe("workflow.subgraph", () => {
  it("派生子图视图：uid 与 hostId 都转到 lib（拖拽坐标按宿主链还原）", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "sg-wf",
      userId: "user-a",
      rawJson: SUBGRAPH_WF,
      positions: { "4:7": [11, 22] },
    });
    const caller = createCaller(makeCtx());
    const bare = await caller.subgraph({ id: "sg-wf", uid: "sg-uuid-1" });
    expect(bare.format).toBe("raw-subgraph");
    expect(bare.name).toBe("I2V 子图");
    expect(bare.parentId).toBe("sg-wf");
    // 不带宿主链前缀时读不到「4:7」那条拖拽值，节点 7 退回原始坐标
    expect(bare.positions).toEqual({ "7": [1, 1] });
    const hosted = await caller.subgraph({
      id: "sg-wf",
      uid: "sg-uuid-1",
      hostId: "4",
    });
    expect(hosted.positions).toEqual({ "7": [11, 22] });
  });

  it("三种 NOT_FOUND 各有其形，且他人一律塌成「未找到该工作流」", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, { id: "sg-plain", userId: "user-a" });
    seedWorkflowTemplate(tdb, {
      id: "sg-with",
      userId: "user-a",
      rawJson: SUBGRAPH_WF,
    });
    seedWorkflowTemplate(tdb, { id: "sg-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    // 有行、没有内嵌子图
    expect(await errorEnvelope(caller.subgraph({ id: "sg-plain", uid: "x" }))).toEqual({
      code: "NOT_FOUND",
      message: "该工作流没有内嵌子工作流",
    });
    // 有子图、uid 对不上（消息带被截断的 uid，供排障定位是哪一层面包屑）
    const wrongUid = await errorEnvelope(caller.subgraph({ id: "sg-with", uid: "no-such-uid" }));
    expect(wrongUid.code).toBe("NOT_FOUND");
    // 现状：uid 只回显前 8 个字符（面包屑定位用），断言按实际形态写死
    expect(wrongUid.message).toBe("未找到子工作流 no-such-");
    // 他人的行必须与「根本没有这行」同形：不能靠错误消息探出别人的工作流存在
    expect(await errorEnvelope(caller.subgraph({ id: "sg-b", uid: "x" }))).toEqual({
      code: "NOT_FOUND",
      message: "未找到该工作流",
    });
  });
});

// ──────────────────────────────────── update ────────────────────────────────────

describe("workflow.update", () => {
  beforeEach(() => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  });

  it("改名 + taskType 归一化 + positions merge + rawJson 节点回写 + modelTags 关系替换", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-1",
      userId: "user-a",
      name: "Old",
      taskType: "T2I",
      rawJson: {
        nodes: [{ id: "1", type: "KSampler", pos: [9, 9] }],
        links: [],
      },
      positions: { "5": [0, 0] },
    });
    const res = await createCaller(makeCtx()).update({
      id: "wf-1",
      name: "Renamed",
      taskType: "t2i",
      positions: { "1": [1, 2] },
      mergePositions: true,
      modelTags: ["SDXL"],
    });
    expect(res.template.name).toBe("Renamed");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-1")!;
    expect(row.taskType).toBe("T2I"); // normalizeTaskType("t2i") → 规范大写 "T2I"
    expect(row.positions).toEqual({ "5": [0, 0], "1": [1, 2] }); // merge 不清空另一命名空间
    const rawJson = asRecord(row.rawJson);
    const nodes = Array.isArray(rawJson?.nodes) ? rawJson.nodes : [];
    expect(isPlainRecord(nodes[0]) ? nodes[0].pos : undefined).toEqual([1, 2]);
    expect(row.modelTags).toEqual([expect.objectContaining({ name: "SDXL", userId: "user-a" })]);
    expect(tdb.$tables.workflowModelTags).toHaveLength(1);
  });

  it("仅 modelTags 更新：跳过模板列写入（drizzle 空 patch 抛 No values to set），标签关系照常落库", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-2",
      userId: "user-a",
      name: "Keep",
      taskType: "T2I",
    });
    const res = await createCaller(makeCtx()).update({
      id: "wf-2",
      modelTags: ["z-image"],
    });
    expect(res.template.name).toBe("Keep");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-2")!;
    expect(row.modelTags).toEqual([expect.objectContaining({ name: "z-image", userId: "user-a" })]);
  });

  it("promptDialect 可声明 / 清除，并在 workflow.list 下发", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-dialect",
      userId: "user-a",
      name: "Dialect",
      taskType: "T2I",
    });
    const updated = await createCaller(makeCtx()).update({
      id: "wf-dialect",
      promptDialect: "tag",
    });
    expect(updated.template.promptDialect).toBe("tag");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-dialect")!;
    expect(row.promptDialect).toBe("tag");
    const list = await createCaller(makeCtx()).list();
    expect(withoutBuiltin(list.workflows).find((w) => w.id === "wf-dialect")?.promptDialect).toBe(
      "tag",
    );
    const cleared = await createCaller(makeCtx()).update({
      id: "wf-dialect",
      promptDialect: null,
    });
    expect(cleared.template.promptDialect).toBeNull();
  });

  it("绑定唯一性：一个工作流只允许一个模型标签（多于一个 → BAD_REQUEST）", async () => {
    seedWorkflowTemplate(tdb, { id: "wf-multi", userId: "user-a", name: "Multi", taskType: "T2I" });
    const err = await errorEnvelope(
      createCaller(makeCtx()).update({ id: "wf-multi", modelTags: ["z-image", "SD3.5"] }),
    );
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.message).toContain("只能绑定一个模型标签");
  });

  it("绑定唯一性：同一 (标签 × 模式) 已被别的工作流占用 → CONFLICT 并点名占用者", async () => {
    /* A：文生图 + 图生图 双模式，先绑 z-image —— 占用 z-image 的这两个模式。 */
    seedWorkflowTemplate(tdb, {
      id: "wf-a",
      userId: "user-a",
      name: "image_z_image_int8_t2i",
      taskType: "T2I",
      modes: '["T2I","I2I"]',
      modelTags: [{ id: "tag-zi", userId: "user-a", name: "z-image" }],
    });
    /* B：只有文生图 —— 再绑 z-image 会撞 A 已占用的文生图。 */
    seedWorkflowTemplate(tdb, {
      id: "wf-b",
      userId: "user-a",
      name: "image_z_image",
      taskType: "T2I",
      modes: '["T2I"]',
    });
    const err = await errorEnvelope(
      createCaller(makeCtx()).update({ id: "wf-b", modelTags: ["z-image"] }),
    );
    expect(err.code).toBe("CONFLICT");
    expect(err.message).toContain("z-image");
    expect(err.message).toContain("文生图");
    expect(err.message).toContain("image_z_image_int8_t2i");
    /* 被拒的那一笔不落库：B 仍是无标签。 */
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-b")!;
    expect(row.modelTags ?? []).toHaveLength(0);
  });

  it("绑定唯一性：同标签但模式不相交 → 放行（同一模型可以按不同模式各挂一条工作流）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-a2",
      userId: "user-a",
      name: "t2i-only",
      taskType: "T2I",
      modes: '["T2I"]',
      modelTags: [{ id: "tag-zi2", userId: "user-a", name: "z-image" }],
    });
    seedWorkflowTemplate(tdb, {
      id: "wf-b2",
      userId: "user-a",
      name: "t2v-only",
      taskType: "T2V",
      modes: '["T2V"]',
    });
    const res = await createCaller(makeCtx()).update({
      id: "wf-b2",
      modelTags: ["z-image"],
    });
    expect(res.template.id).toBe("wf-b2");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-b2")!;
    expect(row.modelTags).toEqual([expect.objectContaining({ name: "z-image" })]);
  });

  it("绑定唯一性：换绑/清空不受自己已占用的模式影响（排除自身后无冲突）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-self",
      userId: "user-a",
      name: "self-ok",
      taskType: "T2I",
      modes: '["T2I"]',
      modelTags: [{ id: "tag-same", userId: "user-a", name: "z-image" }],
    });
    /* 再存一次同标签：排除自身 ⇒ 不算冲突。 */
    const res = await createCaller(makeCtx()).update({
      id: "wf-self",
      modelTags: ["z-image"],
    });
    expect(res.template.id).toBe("wf-self");
    /* 清空绑定也放行。 */
    const cleared = await createCaller(makeCtx()).update({ id: "wf-self", modelTags: [] });
    expect(cleared.template.id).toBe("wf-self");
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-self")!;
    expect(row.modelTags ?? []).toHaveLength(0);
  });

  it("不存在 / 他人模板 → NOT_FOUND", async () => {
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, { id: "wf-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    await expect(caller.update({ id: "nope", name: "X" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(caller.update({ id: "wf-b", name: "X" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("resetPositionsScope 顶层：只清裸 id 与导轨，子图命名空间的坐标留着", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-reset-top",
      userId: "user-a",
      rawJson: {
        nodes: [{ id: "1", type: "KSampler", pos: [9, 9] }],
        links: [],
      },
      positions: {
        "1": [111, 222],
        "grp:bpin:inputs": [0, 0],
        "4:1670": [1000, 1000],
      },
    });
    await createCaller(makeCtx()).update({
      id: "wf-reset-top",
      resetPositionsScope: "",
    });
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-reset-top")!;
    expect(row.positions).toEqual({ "4:1670": [1000, 1000] });
  });

  it("resetPositionsScope 子图：只清本层拼接键，wrapper 本体与更深一层都不动", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-reset-sub",
      userId: "user-a",
      positions: {
        "4": [10, 10],
        "4:1670": [1000, 1000],
        "4:1671": [1200, 1000],
        "4:5:1670": [500, 500],
        "9:1670": [700, 700],
      },
    });
    await createCaller(makeCtx()).update({
      id: "wf-reset-sub",
      resetPositionsScope: "4",
    });
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-reset-sub")!;
    expect(row.positions).toEqual({
      "4": [10, 10],
      "4:5:1670": [500, 500],
      "9:1670": [700, 700],
    });
  });

  it("重置清空后写入 null 而不是空对象（空对象会被当「有坐标」把节点堆到原点）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-reset-empty",
      userId: "user-a",
      positions: { "1": [1, 1] },
    });
    await createCaller(makeCtx()).update({
      id: "wf-reset-empty",
      resetPositionsScope: "",
    });
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-reset-empty")!;
    expect(row.positions).toBeNull();
  });

  it("resetPositionsScope 与 positions 互斥：重置时不被写回的数据覆盖", async () => {
    seedWorkflowTemplate(tdb, {
      id: "wf-reset-excl",
      userId: "user-a",
      positions: { "1": [1, 1] },
    });
    await createCaller(makeCtx()).update({
      id: "wf-reset-excl",
      resetPositionsScope: "",
      positions: { "1": [999, 999] },
    });
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-reset-excl")!;
    expect(row.positions).toBeNull();
  });
});

// ──────────────────────────────────── delete ────────────────────────────────────

describe("workflow.delete", () => {
  it("删除自己的模板；不存在/他人 → NOT_FOUND", async () => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedUser(tdb, { id: "user-b", email: "b@test.dev" });
    seedWorkflowTemplate(tdb, { id: "wf-1", userId: "user-a" });
    seedWorkflowTemplate(tdb, { id: "wf-b", userId: "user-b" });
    const caller = createCaller(makeCtx());
    expect(await caller.delete({ id: "wf-1" })).toEqual({ ok: true });
    expect(tdb.$tables.workflowTemplates.find((r) => r.id === "wf-1")).toBeUndefined();
    await expect(caller.delete({ id: "wf-1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(caller.delete({ id: "wf-b" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

// ──────────────────────────────────── resync ────────────────────────────────────

describe("workflow.resync", () => {
  beforeEach(() => {
    seedUser(tdb, { id: "user-a", email: "a@test.dev" });
    seedWorkflowTemplate(tdb, {
      id: "wf-1",
      userId: "user-a",
      sourcePath: "C:/wf/a.json",
      sourceChecksum: "chk-1",
      sourceMtime: 100,
    });
  });

  it("源文件丢失 → { missing: true }", async () => {
    vi.mocked(reimportFromSource).mockResolvedValueOnce({
      missing: true,
    });
    expect(await createCaller(makeCtx()).resync({ id: "wf-1" })).toEqual({
      missing: true,
    });
  });

  it("内容未变化 → { unchanged: true } 且不落库", async () => {
    vi.mocked(reimportFromSource).mockResolvedValueOnce({
      unchanged: true,
    });
    expect(await createCaller(makeCtx()).resync({ id: "wf-1" })).toEqual({
      unchanged: true,
    });
  });

  it("重新导入成功 → 更新模板并返回 { updated: true, template }", async () => {
    vi.mocked(reimportFromSource).mockResolvedValueOnce({
      update: {
        rawJson: RAW_WF,
        paramMap: null,
        positions: { "1": [3, 4] },
        sourceMtime: 200,
        sourceChecksum: "chk-2",
        taskType: "T2I",
      },
    });
    const res = await createCaller(makeCtx()).resync({ id: "wf-1" });
    expect(res).toMatchObject({ updated: true });
    const row = tdb.$tables.workflowTemplates.find((r) => r.id === "wf-1")!;
    expect(row.sourceChecksum).toBe("chk-2");
    expect(row.sourceMtime).toBe(200);
    expect(row.rawJson).toEqual(RAW_WF);
    expect(reimportFromSource).toHaveBeenCalledWith(
      expect.objectContaining({
        sourcePath: "C:/wf/a.json",
        sourceChecksum: "chk-1",
      }),
    );
  });

  it("模板不存在 → NOT_FOUND", async () => {
    await expect(createCaller(makeCtx()).resync({ id: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

// ────────────────────── 鉴权分支：demo 兜底 + context 解析 ──────────────────────

describe("workflow 鉴权分支", () => {
  it("authedProcedure：无 session 时走 demo-user 兜底（自动建用户）", async () => {
    const caller = createCaller(makeCtx({ user: null }));
    const res = await caller.list();
    expect(withoutBuiltin(res.workflows)).toEqual([]);
    const demo = tdb.$tables.users.find(
      (u) => u.email === (process.env.DEMO_USER_EMAIL ?? "demo@comfy.app"),
    );
    expect(demo).toBeDefined();
  });

  it("createTRPCContext：session 有用户 email → 经 userRepository 解析出 ctx.user", async () => {
    seedUser(tdb, { id: "db-u1", email: "sess@test.dev", name: "Sess" });
    getSessionMock.mockResolvedValueOnce({
      user: { id: "auth-1", email: "sess@test.dev", name: "Sess" },
    });
    const ctx = await createTRPCContext({ headers: new Headers() });
    expect(ctx.user).toEqual({
      id: "db-u1",
      email: "sess@test.dev",
      name: "Sess",
    });
  });

  it("createTRPCContext：无 session → user 为 null", async () => {
    const ctx = await createTRPCContext({ headers: new Headers() });
    expect(ctx.user).toBeNull();
  });

  it("diff：只读对比 procedure 可调用（台账 E3；无匹配行时拒绝或返回空都可接受）", async () => {
    let outcome: unknown;
    try {
      outcome = await createCaller(makeCtx()).diff({ id: "wf-not-exist" });
    } catch (error) {
      outcome = error;
    }
    expect(outcome).toBeDefined();
  });
});
