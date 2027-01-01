/* ── 「项目回收站」分区的展示契约 ──
 *
 * 钉住三件会静默失效的事：① 占用与最近一次清理读数真的画出来（接线断了页面只剩空卡）；
 * ② 「清空回收站」要过二次确认（危险动作不能一次点击就落地）；③ 恢复 / 彻底删除
 * 按钮把条目交给 controller（视图不自己取数，规范 17 §17.3.1）。 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";
import type { TrashSectionController } from "../hooks/use-trash-section";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";
import { TrashSectionView } from "./TrashSection";

afterEach(cleanup);

function controller(over: Partial<TrashSectionController> = {}): TrashSectionController {
  return {
    batches: [
      {
        batchId: "20260101-120000-material-abc123",
        createdAt: "2026-01-01T12:00:00.000Z",
        entryCount: 1,
        expiresAt: "2026-01-08T12:00:00.000Z",
        fileCount: 2,
        reasons: ["material-delete"],
        sizeBytes: 2048,
      },
    ],
    entries: [
      {
        batchId: "20260101-120000-material-abc123",
        deletedAt: "2026-01-01T12:00:00.000Z",
        entryId: "files/0/a.png",
        expiresAt: "2026-01-08T12:00:00.000Z",
        fileCount: 1,
        isDirectory: false,
        originalPath: "/root/generated/materials/p1/ref/a.png",
        reason: "material-delete",
        sizeBytes: 1024,
      },
    ],
    lastClean: null,
    loading: false,
    error: null,
    message: null,
    busy: false,
    refetch: vi.fn(),
    restore: vi.fn(() => Promise.resolve()),
    purgeBatch: vi.fn(() => Promise.resolve()),
    purgeAll: vi.fn(() => Promise.resolve()),
    cleanNow: vi.fn(() => Promise.resolve()),
    ...over,
  };
}

/** 本分区只读草稿三格与两个提交口；接口其余成员与本节无关（`TrashSectionView`
 *  只用得到这四个字段，所以页 controller 这一层也走「形态守卫 + `as const` 收敛」）。 */
/** 形态守卫（与 `ExitSection.test.tsx` 同一手法：不写类型断言，靠守卫收窄）。 */
function isTrashPageController(v: unknown): v is ReadySettingsPageController {
  if (!isRecord(v)) {
    return false;
  }
  const drafts = v["drafts"];
  return (
    isRecord(drafts) &&
    isRecord(drafts["settings"]) &&
    typeof v["patchSettings"] === "function" &&
    typeof v["savePrefs"] === "function"
  );
}

function pageController(): ReadySettingsPageController {
  const stub: unknown = {
    drafts: {
      llm: {},
      settings: {
        trashMaxBytes: 2 * 1024 * 1024 * 1024,
        trashMaxFiles: 20_000,
        trashRetentionDays: 7,
      },
    },
    patchSettings: vi.fn(),
    savePrefs: vi.fn(() => Promise.resolve({ ok: true })),
  };
  if (!isTrashPageController(stub)) {
    throw new Error("回收站分区的 page controller 替身缺字段");
  }
  return stub;
}

describe("TrashSectionView", () => {
  it("画出当前占用与批次读数（批数 / 体量 / 保留到什么时候）", () => {
    render(<TrashSectionView c={controller()} page={pageController()} />);
    expect(screen.getAllByText(/2 KB/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 批/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/保留到/).length).toBeGreaterThan(0);
  });

  it("没有任何批次 → 给空态，不画空清单", () => {
    render(
      <TrashSectionView c={controller({ batches: [], entries: [] })} page={pageController()} />,
    );
    expect(screen.getByText("回收站是空的。")).toBeInTheDocument();
  });

  it("点「恢复」把 (batchId, entryId) 交给 controller", async () => {
    const c = controller();
    render(<TrashSectionView c={c} page={pageController()} />);
    await userEvent.click(screen.getByRole("button", { name: "恢复" }));
    expect(c.restore).toHaveBeenCalledWith("20260101-120000-material-abc123", "files/0/a.png");
  });

  it("「清空回收站」先弹确认框：确认前不得落地，确认后才调 purgeAll", async () => {
    const c = controller();
    render(<TrashSectionView c={c} page={pageController()} />);
    await userEvent.click(screen.getByRole("button", { name: "清空回收站" }));
    expect(c.purgeAll).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/清空整个回收站/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: /清空|确认/ }));
    expect(c.purgeAll).toHaveBeenCalledTimes(1);
  });

  it("「彻底删除」也走确认框，确认后才调 purgeBatch", async () => {
    const c = controller();
    render(<TrashSectionView c={c} page={pageController()} />);
    await userEvent.click(screen.getByRole("button", { name: "彻底删除" }));
    expect(c.purgeBatch).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /删除|确认/ }));
    expect(c.purgeBatch).toHaveBeenCalledWith("20260101-120000-material-abc123");
  });

  it("「按配额清理」直接调 cleanNow（它不是破坏性确认那一档）", async () => {
    const c = controller();
    render(<TrashSectionView c={c} page={pageController()} />);
    await userEvent.click(screen.getByRole("button", { name: "按配额清理" }));
    expect(c.cleanNow).toHaveBeenCalledTimes(1);
  });

  it("配额三格改了就 patchSettings（值留草稿、失焦才落库）", () => {
    const page = pageController();
    render(<TrashSectionView c={controller()} page={page} />);
    const days = screen.getByLabelText(/保留天数/);
    fireEvent.change(days, { target: { value: "14" } });
    expect(page.patchSettings).toHaveBeenCalledWith({ trashRetentionDays: 14 });
    fireEvent.blur(days);
    expect(page.savePrefs).toHaveBeenCalled();
    /* 空输入不把 NaN 写进草稿（回落下限；真正的夹取仍在读侧 `toTrashPolicy`）。 */
    fireEvent.change(days, { target: { value: "" } });
    expect(page.patchSettings).toHaveBeenCalledWith({ trashRetentionDays: 1 });
  });

  it("最近一次清理读数：没跑过时说清「还没跑过」", () => {
    render(<TrashSectionView c={controller()} page={pageController()} />);
    expect(screen.getByText(/本次运行还没有跑过/)).toBeInTheDocument();
  });
});
