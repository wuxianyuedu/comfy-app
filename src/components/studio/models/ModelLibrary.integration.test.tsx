import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { setupTrpcServer } from "../../../../tests/helpers/trpc-msw";
import { createTestTRPC } from "../../../../tests/helpers/test-trpc";
import { renderWithProviders } from "../../../../tests/helpers/render-with-providers";
import { pageHeaderTitle } from "../panels/NavItems";
import { ModelLibrary } from "./ModelLibrary";

/* #4236 起 hook 会读 ToastProvider（sync 失败 / 复制反馈 toast）：桩掉，断言不依赖浮层。 */
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn() }));
vi.mock("~/components/studio/panels/ToastProvider", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);

/* ModelLibrary 走 trpc.model.list / trpc.model.sync / trpc.model.configList 三条真实 tRPC 管线。
 * 用「可变 behavior」驱动测试 router 在 MSW 网络层提供可控数据/错误，
 * 从而断言组件数据态流转（loading→data / loading→error），而不是
 * vi.mock("~/trpc/vanilla") 那种永不 resolve 的 pending 冒烟。 */

type ModelRow = {
  fileName: string;
  filePath?: string | null;
  fileSize?: number | null;
  folderPath?: string | null;
  id: string;
  isAvailable: boolean;
  name: string;
  scannedAt?: string | null;
  type: string;
};
type Behavior = {
  /** 设置里是否填了 ComfyUI 路径（空态文案的数据源；缺省 true = 已配置）。 */
  comfyuiPathConfigured?: boolean;
  /** 删除调用次数（#5817；默认成功）。 */
  deleted?: Array<string>;
  /** 非空时 list 抛错 → 覆盖组件错误态 */
  listError?: string | undefined;
  models: Array<ModelRow>;
  /** references 查询次数（验证重试真的重发）。 */
  referenceCalls?: number;
  /** 模型详情里的引用清单（#5817）。 */
  references?: Array<{ id: string; name: string }>;
  /** 非空时 references 查询抛错 → 覆盖「引用状态未知」态（#6112）。 */
  referencesError?: string | undefined;
};

/** 由调用方在 beforeAll 里替换，各用例通过 setBehavior 改值。 */
let behavior: Behavior = { models: [] };
/** 数据链路的调用次数（#5928：「重新扫描」必须先 sync 再 list）。 */
let listCalls = 0;
let syncCalls = 0;

const t = createTestTRPC();
const mockRouter = t.router({
  model: t.router({
    list: t.procedure.query(() => {
      listCalls += 1;
      if (behavior.listError !== undefined && behavior.listError !== "") {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: behavior.listError,
        });
      }
      return { models: behavior.models };
    }),
    sync: t.procedure.mutation(() => {
      syncCalls += 1;
      return {
        ok: true,
        count: behavior.models.length,
      };
    }),
    references: t.procedure
      .input((value: unknown) => value)
      .query(() => {
        behavior.referenceCalls = (behavior.referenceCalls ?? 0) + 1;
        if (behavior.referencesError !== undefined && behavior.referencesError !== "") {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: behavior.referencesError,
          });
        }
        return { workflows: behavior.references ?? [] };
      }),
    delete: t.procedure.input(z.object({ id: z.string() })).mutation(({ input }) => {
      behavior.deleted = [...(behavior.deleted ?? []), input.id];
      return { ok: true, deletedFile: true };
    }),
    configList: t.procedure.query(() => ({
      folders: [],
      comfyReachable: true,
      comfyuiPathConfigured: behavior.comfyuiPathConfigured ?? true,
    })),
    reveal: t.procedure.input(z.object({ path: z.string() })).mutation(() => ({
      detail: "已在文件管理器里定位",
      ok: true,
      revealed: "D:/models",
    })),
  }),
});

const server = setupTrpcServer(mockRouter);

function setBehavior(b: Partial<Behavior>) {
  behavior = { ...behavior, ...b };
}

const ONE_MODEL: ModelRow = {
  id: "m1",
  name: "dreamshaper-xl",
  fileName: "dreamshaper-xl.safetensors",
  type: "checkpoints",
  isAvailable: true,
  fileSize: 5120,
  filePath: "D:/ComfyUI/models/checkpoints/dreamshaper-xl.safetensors",
  folderPath: "D:/ComfyUI/models/checkpoints",
  scannedAt: "2026-12-05T08:30:00.000Z",
};
const LORA_MODEL: ModelRow = {
  id: "m2",
  name: "Detail Tweaker",
  fileName: "detail.safetensors",
  type: "loras",
  isAvailable: true,
  fileSize: 1024,
  filePath: "D:/ComfyUI/models/loras/detail.safetensors",
  folderPath: "D:/ComfyUI/models/loras",
  scannedAt: "2026-12-05T08:30:00.000Z",
};

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => {
  cleanup();
  behavior = { models: [] };
  listCalls = 0;
  syncCalls = 0;
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

describe("ModelLibrary · 前端集成（MSW 数据态流转）", () => {
  it("mount 后先 loading，list 回包后渲染出模型行（loading→data）", async () => {
    setBehavior({ models: [ONE_MODEL] });
    renderWithProviders(<ModelLibrary />);

    // loading 态：未回包前是首屏骨架（与真实行同形，不是一行「加载中…」），
    // 且它只等 list —— 后台 sync 的全目录扫描不再挡在首屏前面。
    expect(screen.getByRole("status", { name: "正在加载模型列表" })).toBeInTheDocument();

    // data 态：MSW 返回后出现模型文件名行（等 DOM 用 waitFor，见 §11.14）
    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );
    // 骨架让位给真列表（不是叠在上面）。按 name 查：`Spinner` 的
    // 「同步中」指示同样是 role="status"，同名不同义，不能光靠角色区分。
    expect(screen.queryByRole("status", { name: "正在加载模型列表" })).toBeNull();
    // 页头标题：与侧栏 / 页签同一个出处（注册表里这一项叫「模型」，
    // 不再是此前那个裸字面量「模型库」—— ISSUE #1673）。
    expect(screen.getByText(pageHeaderTitle("models"))).toBeInTheDocument();
  });

  /* ISSUE #3368：类型 chip 筛选整排退役，改为左侧目录列 + 右侧该目录的模型。
   * 目录列由已同步的模型派生，选中项用 `aria-current` 表达 —— 与设置页左侧
   * 分区导航同一条契约；切换目录只是换右侧列表，不发新请求。 */
  it("左侧目录列：按目录分组、默认选中第一项，点另一目录切右侧列表", async () => {
    setBehavior({ models: [ONE_MODEL, LORA_MODEL] });
    renderWithProviders(<ModelLibrary />);

    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    const nav = screen.getByRole("navigation", { name: "模型目录" });
    expect(within(nav).getByText("Checkpoint")).toBeInTheDocument();
    expect(within(nav).getByText("LoRA")).toBeInTheDocument();

    // 默认选中第一项（数量都为 1 时按类型名字典序 → checkpoints 在前）
    expect(nav.querySelector('[aria-current="true"]')).not.toBeNull();

    // 切到另一个目录：右侧只剩该目录的行
    fireEvent.click(within(nav).getByRole("button", { name: /LoRA/i }));
    await waitFor(() => expect(screen.getByText("detail.safetensors")).toBeInTheDocument());
    expect(screen.queryByText("dreamshaper-xl.safetensors")).toBeNull();
  });

  it("搜索只在当前目录内命中；清空后恢复该目录全部行", async () => {
    setBehavior({ models: [ONE_MODEL, LORA_MODEL] });
    renderWithProviders(<ModelLibrary />);

    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.change(screen.getByRole("textbox", { name: "搜索模型名称" }), {
      target: { value: "detail" },
    });
    // 当前目录（checkpoints）里没有 detail → 给出可解释的空态与清空出口（#5928）
    await waitFor(() => expect(screen.getByText("没有匹配的模型")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    await waitFor(() => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: "搜索模型名称" })).toHaveValue("");
  });

  /* ISSUE #3368 第 5 条：有模型就显示模型；只有「没配置 ComfyUI 路径」才报
   * ComfyUI 未配置的问题 —— 不再出现「没启用任何模型目录」这类配置引导。 */
  it("空库且没配 ComfyUI 路径：显示未配置空态并给出设置入口", async () => {
    setBehavior({ comfyuiPathConfigured: false });
    renderWithProviders(<ModelLibrary />);

    await waitFor(() => expect(screen.getByText("ComfyUI 还没有配置")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.getByRole("link", { name: /去设置/ })).toHaveAttribute("href", "/settings");
    expect(screen.queryByText(/模型目录配置/)).toBeNull();
  });

  it("空库但已配置路径：说明下一步，并给「重新扫描」出口（#5928）", async () => {
    setBehavior({ comfyuiPathConfigured: true });
    renderWithProviders(<ModelLibrary />);

    await waitFor(() => expect(screen.getByText("模型库里还没有模型")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(screen.queryByRole("link", { name: /去设置/ })).toBeNull();

    /* 挂载时的静默 sync 先让它跑完，再点空态里的出口。 */
    await waitFor(() => {
      expect(syncCalls).toBeGreaterThanOrEqual(1);
    });
    const beforeSync = syncCalls;
    const beforeList = listCalls;
    const rescan = screen.getByRole("button", { name: "重新扫描" });
    await waitFor(() => {
      expect(rescan).not.toBeDisabled();
    });
    fireEvent.click(rescan);
    /* 「重新扫描」必须先扫盘再回读 —— 只 refetch 数据库不会发现新放进目录的文件。 */
    await waitFor(() => {
      expect(syncCalls).toBeGreaterThan(beforeSync);
    });
    await waitFor(() => {
      expect(listCalls).toBeGreaterThan(beforeList);
    });
  });

  it("文件名重、大小轻：文件名 font-medium，大小 text-2xs + 等宽数字（#5928）", async () => {
    setBehavior({ models: [ONE_MODEL] });
    renderWithProviders(<ModelLibrary />);

    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );
    const row = screen.getByRole("option");
    const name = within(row).getByText("dreamshaper-xl.safetensors");
    expect(name.className).toContain("text-xs");
    expect(name.className).toContain("font-medium");

    const size = [...row.querySelectorAll("span")].find((el) =>
      el.className.includes("tabular-nums"),
    );
    expect(size?.className).toContain("text-2xs");
  });

  it("默认按名称排序：同目录里 alpha 在 zeta 之前（#5817）", async () => {
    setBehavior({
      models: [
        { ...LORA_MODEL, id: "z", name: "zeta", fileName: "zeta.safetensors" },
        { ...LORA_MODEL, id: "a", name: "alpha", fileName: "alpha.safetensors" },
      ],
    });
    renderWithProviders(<ModelLibrary />);
    await expect.poll(() => screen.getAllByRole("option").length).toBe(2);
    expect(screen.getAllByRole("option")[0]?.textContent).toContain("alpha.safetensors");
  });

  it("点行打开详情侧栏：完整路径 / 体积 / 类型 / 可用性 / 最近扫描 + 引用（#5817）", async () => {
    setBehavior({
      models: [ONE_MODEL],
      references: [{ id: "w1", name: "角色三视图" }],
    });
    renderWithProviders(<ModelLibrary />);
    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );

    fireEvent.click(screen.getByRole("option"));
    const detail = await screen.findByRole("complementary", { name: "模型详情" });
    expect(
      within(detail).getByText("D:/ComfyUI/models/checkpoints/dreamshaper-xl.safetensors"),
    ).toBeInTheDocument();
    expect(within(detail).getByText("5 KB")).toBeInTheDocument();
    expect(within(detail).getByText("Checkpoint")).toBeInTheDocument();
    expect(within(detail).getByText("可用")).toBeInTheDocument();
    expect(within(detail).getByText(/2026-12-05/)).toBeInTheDocument();

    await waitFor(() => expect(within(detail).getByText("角色三视图")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(within(detail).getByRole("button", { name: "删除模型" })).toBeDisabled();
    expect(within(detail).getByText(/被 1 个工作流引用/)).toBeInTheDocument();
  });

  it("无引用时删除入口可用，确认后调 delete（#5817）", async () => {
    setBehavior({ models: [ONE_MODEL], references: [] });
    renderWithProviders(<ModelLibrary />);
    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );
    fireEvent.click(screen.getByRole("option"));
    const detail = await screen.findByRole("complementary", { name: "模型详情" });
    await waitFor(() => expect(within(detail).getByText("没有被工作流引用。")).toBeInTheDocument());
    const remove = within(detail).getByRole("button", { name: "删除模型" });
    expect(remove).not.toBeDisabled();

    fireEvent.click(remove);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/dreamshaper-xl\.safetensors/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "删除模型" }));
    await expect.poll(() => behavior.deleted).toContain("m1");
  });

  it("引用查询失败：删除保持禁用、说明「引用状态没读到」，重试成功后按真实引用数恢复（#6112）", async () => {
    setBehavior({
      models: [ONE_MODEL],
      referencesError: "引用清单读取失败（模拟）",
    });
    renderWithProviders(<ModelLibrary />);
    await waitFor(
      () => expect(screen.getByText("dreamshaper-xl.safetensors")).toBeInTheDocument(),
      { timeout: 3000 },
    );
    fireEvent.click(screen.getByRole("option"));
    const detail = await screen.findByRole("complementary", { name: "模型详情" });

    await waitFor(() => expect(within(detail).getByText(/引用清单读取失败/)).toBeInTheDocument());
    expect(within(detail).getByText("引用状态没读到，先重试。")).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "删除模型" })).toBeDisabled();
    const callsBefore = behavior.referenceCalls ?? 0;

    /* 下一次查询恢复成功（模拟服务恢复），点重试后应重发并恢复真实引用数。 */
    setBehavior({
      references: [{ id: "w1", name: "角色三视图" }],
      referencesError: undefined,
    });
    fireEvent.click(within(detail).getByRole("button", { name: "重试" }));
    await waitFor(() => expect(within(detail).getByText("角色三视图")).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(behavior.referenceCalls ?? 0).toBeGreaterThan(callsBefore);
    expect(within(detail).getByText(/被 1 个工作流引用/)).toBeInTheDocument();
    expect(within(detail).getByRole("button", { name: "删除模型" })).toBeDisabled();
  });
});
