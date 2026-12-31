// 「下载工作流」这条路的反馈口径（#6221）。
//
// 现场：桌面壳里的下载发起自应用内部，用户**看不到浏览器那一条下载记录** ——
// 原来只弹一句「已下载工作流 / xxx.json」，文件去哪了全靠猜。这一组用例锁两件事：
//   ① 成功提示的第二行必须回答「落到哪」（拿不到落点时也要给可行动的话，不编地址）；
//   ② 下载**没触发**（受限环境 / 没有 DOM）时不许报「已下载」，要换成失败出口。

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const toast = {
  dismiss: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  success: vi.fn(),
  toast: vi.fn(),
  update: vi.fn(),
};

vi.mock("../../panels/ToastProvider", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory08(() => toast),
);

/** 桩住下载出口与落点查询：这一组测的是「怎么说」，不是「怎么下」。 */
const io = vi.hoisted(() => ({
  downloadJson: vi.fn((_value: unknown, _name: string) => true),
  downloadDir: vi.fn(),
  detail: vi.fn(() => Promise.resolve({ template: { name: "demo", rawJson: { nodes: [] } } })),
  reveal: vi.fn(),
}));

vi.mock("~/lib/browser-io", () => ({ downloadJson: io.downloadJson }));

vi.mock("~/trpc/vanilla", () => ({
  vanillaApi: {
    setting: {
      downloadDir: { query: io.downloadDir },
      revealDownloadDir: { mutate: io.reveal },
    },
  },
}));

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ fetchQuery: io.detail }) }));

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({ workflow: { detail: { queryOptions: () => ({}) } } }),
}));

import { describeDownloadTarget, useWorkflowActions } from "./use-workflow-actions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  io.downloadJson.mockReturnValue(true);
  io.detail.mockResolvedValue({ template: { name: "demo", rawJson: { nodes: [] } } });
});

/** `useItemAction` 的 `run` 形状（同 id 防重入 + 忙标记）；这一组只借它的「直接执行」。 */
async function runDirect<T>(_id: string, action: () => Promise<T>): Promise<T | undefined> {
  return action();
}

/** 只给 hook 用得到的最小依赖：动作组的其余成员在这一组里不会被调用。 */
function renderActions() {
  const noopMut = { mutateAsync: vi.fn() };
  return renderHook(() =>
    useWorkflowActions({
      setDeleting: vi.fn(),
      setPendingDelete: vi.fn(),
      setActionError: vi.fn(),
      runBundle: runDirect,
      runConvert: runDirect,
      runResync: runDirect,
      runPublish: runDirect,
      runExportLocal: runDirect,
      setPendingLoading: vi.fn(),
      setWorkflows: vi.fn(),
      load: vi.fn(),
      updateMut: noopMut,
      deleteMut: noopMut,
      resyncMut: noopMut,
      createMut: noopMut,
      convertMut: noopMut,
      convertOfficialMut: noopMut,
      publishMut: noopMut,
      exportMut: noopMut,
    }),
  );
}

describe("describeDownloadTarget：落点那句话", () => {
  it("拿得到目录 → 直接写出来（用户照着就能去）", () => {
    expect(describeDownloadTarget({ exists: true, path: "C:/Users/me/Downloads" })).toBe(
      "已保存到本机下载目录：C:/Users/me/Downloads",
    );
  });

  it("目录还没建 → 说清「落点通常是」+ 该目录尚未创建", () => {
    const text = describeDownloadTarget({ exists: false, path: "/home/me/Downloads" });
    expect(text).toContain("/home/me/Downloads");
    expect(text).toContain("还没创建");
  });

  it("查不到落点 → 退成一句可行动的话，不编地址", () => {
    expect(describeDownloadTarget(null)).toBe("文件可在浏览器 / 系统的下载目录里找到");
    expect(describeDownloadTarget({ exists: false, path: null })).toBe(
      "文件可在浏览器 / 系统的下载目录里找到",
    );
  });
});

describe("downloadJson：成功提示带落点、没触发不说「已下载」", () => {
  it("成功时第二行是落点", async () => {
    io.downloadDir.mockResolvedValue({ exists: true, ok: true, path: "D:/下载" });
    const { result } = renderActions();

    await act(async () => {
      await result.current.downloadJson("wf-1", "demo");
    });

    expect(toast.success).toHaveBeenCalledWith(
      "已下载：demo.json",
      "已保存到本机下载目录：D:/下载",
    );
  });

  it("落点查询挂了也不挡下载，第二行退成不含地址的那句", async () => {
    io.downloadDir.mockRejectedValue(new Error("boom"));
    const { result } = renderActions();

    await act(async () => {
      await result.current.downloadJson("wf-1", "demo");
    });

    expect(toast.success).toHaveBeenCalledWith(
      "已下载：demo.json",
      "文件可在浏览器 / 系统的下载目录里找到",
    );
  });

  it("下载没触发 → 报失败并指出替代动作，不报「已下载」", async () => {
    io.downloadDir.mockResolvedValue({ exists: true, ok: true, path: "D:/下载" });
    io.downloadJson.mockReturnValue(false);
    const { result } = renderActions();

    await act(async () => {
      await result.current.downloadJson("wf-1", "demo");
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("下载没能开始", expect.stringContaining("导出 JSON"));
  });
});

describe("openDownloadDir：打开下载目录", () => {
  it("成功 → 念出服务端给的落地说明", async () => {
    io.reveal.mockResolvedValue({ detail: "已在文件管理器里定位：D:/下载", ok: true });
    const { result } = renderActions();

    await act(async () => {
      await result.current.openDownloadDir();
    });

    expect(toast.success).toHaveBeenCalledWith("已打开下载目录", "已在文件管理器里定位：D:/下载");
  });

  it("失败 → 原样显示服务端的 detail（硬规则 4：失败必须有可见出口）", async () => {
    io.reveal.mockResolvedValue({ detail: "下载目录还不存在：D:/下载", ok: false });
    const { result } = renderActions();

    await act(async () => {
      await result.current.openDownloadDir();
    });

    expect(toast.error).toHaveBeenCalledWith("打不开下载目录", "下载目录还不存在：D:/下载");
  });
});
