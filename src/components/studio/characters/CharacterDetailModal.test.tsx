/**
 * 角色详情弹窗的契约：
 *  - 历史时间统一出口（#5290）：日期 + 时刻走 ~/lib/time-format，不再裸调 toLocaleString。
 *  - 危险操作区分（#5984 P1-a）：整角色删除与候选立绘删除不再同名近义、同图标、同排。
 *  - 生成历史错误 ≠ 暂无（#5984 P1-b）：读取失败给「重试」，只有成功空数组才说「暂无」。
 *  - 加载态同形 + 长文本看全（#5984 P2 / P1-c）：骨架占位 + 「展开完整信息」切换。
 *
 * 弹窗是纯展示（数据经 props），无需真跑 tRPC。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { CharacterDetailModal, type CharacterDetailModalProps } from "./CharacterDetailModal";
import type { CharacterDetail } from "./hooks/use-character-library";

const dateMock = vi.hoisted(() => vi.fn((value: number) => `D${String(value)}`));
const clockMock = vi.hoisted(() => vi.fn((value: number) => `C${String(value)}`));
vi.mock("~/lib/time-format", () => ({ formatDate: dateMock, formatClock: clockMock }));

afterEach(cleanup);

const BASE_CHARACTER: CharacterDetail = {
  archetype: "",
  createdAt: new Date(1_700_000_000_000),
  description: "描述",
  gender: "不限",
  height: null,
  id: "c-1",
  name: "测试角色",
  params: null,
  portraitUrl: null,
  portraits: [],
  qualityIssues: [],
  qualityScore: null,
  source: "manual",
  status: "ready",
  tags: [],
  taskId: null,
  updatedAt: new Date(1_700_000_000_000),
  userId: "u-1",
  width: null,
};

const BASE_HISTORY: NonNullable<CharacterDetailModalProps["history"]> = [
  {
    taskId: "t-1",
    url: "img-1",
    createdAt: 1_700_000_000_000,
    workflowName: "wf",
    modelName: "m",
    status: "SUCCEEDED",
    imageCount: 1,
    prompt: "p",
    error: null,
  },
];

/** 最小可用 props：character 非空才渲染档案区，history 给一条带时间的行。 */
function props(over: Partial<CharacterDetailModalProps> = {}): CharacterDetailModalProps {
  return {
    character: BASE_CHARACTER,
    deletingPortraits: false,
    history: BASE_HISTORY,
    historyLoading: false,
    onClose: vi.fn(),
    onDeleteSelectedPortraits: vi.fn(),
    onEdit: vi.fn(),
    onRegenerate: vi.fn(),
    onRemove: vi.fn(),
    onScore: vi.fn(),
    onTogglePortraitSelection: vi.fn(),
    open: true,
    regenerating: false,
    scoring: false,
    selectedPortraitUrls: [],
    ...over,
  };
}

describe("CharacterDetailModal 历史时间统一出口（#5290）", () => {
  it("时间经 formatDate + formatClock 输出，不再裸调 toLocaleString", () => {
    dateMock.mockClear();
    clockMock.mockClear();
    render(
      <CharacterDetailModal
        {...props({ character: { ...BASE_CHARACTER, portraitUrl: "img-1" } })}
      />,
    );
    expect(dateMock).toHaveBeenCalledWith(1_700_000_000_000);
    expect(clockMock).toHaveBeenCalledWith(1_700_000_000_000);
    expect(screen.getAllByText(/D1700000000000 C1700000000000/).length).toBeGreaterThan(0);
  });
});

describe("CharacterDetailModal — 危险操作区分（#5984 P1-a）", () => {
  it("「删除角色」与「删除 N 张候选立绘」分置、走软底 danger；旧的裸「删除」「删除选中（N）」不再存在", () => {
    render(<CharacterDetailModal {...props({ selectedPortraitUrls: ["img-1", "img-2"] })} />);
    const role = screen.getByRole("button", { name: "删除角色" });
    const portraits = screen.getByRole("button", { name: "删除 2 张候选立绘" });
    expect(role.className).toContain("bg-destructive/10");
    expect(portraits.className).toContain("bg-destructive/10");
    /* 旧标签消失，避免整角色删除与候选删除被误认。 */
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
    expect(screen.queryByText(/删除选中（/)).toBeNull();
  });
});

describe("CharacterDetailModal — 生成历史错误 ≠ 暂无（#5984 P1-b）", () => {
  it("historyError 非空：给「读取失败」+ 重试出口，点重试透传 onRetryHistory，不再显示「暂无生成历史」", () => {
    const onRetryHistory = vi.fn();
    render(
      <CharacterDetailModal
        {...props({
          character: { ...BASE_CHARACTER, portraitUrl: null },
          history: null,
          historyError: "网络请求失败，请检查应用服务是否正在运行",
          onRetryHistory,
        })}
      />,
    );
    expect(screen.getByTestId("character-history-error")).toBeTruthy();
    expect(screen.getByText(/生成历史读取失败/)).toBeTruthy();
    expect(screen.queryByText(/暂无生成历史/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryHistory).toHaveBeenCalledTimes(1);
  });

  it("成功返回空数组才显示「暂无生成历史，可点『重新生图』发起一次」", () => {
    render(<CharacterDetailModal {...props({ history: [] })} />);
    expect(screen.getByText(/暂无生成历史，可点「重新生图」发起一次/)).toBeTruthy();
  });
});

describe("CharacterDetailModal — 加载态同形 + 长文本看全（#5984 P2 / P1-c）", () => {
  it("character 为 null → 正文铺骨架，不再空正文", () => {
    render(<CharacterDetailModal {...props({ character: null })} />);
    expect(document.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThanOrEqual(4);
  });

  it("历史详情默认折两行，「展开完整信息」按钮切到收起态", () => {
    render(
      <CharacterDetailModal
        {...props({ character: { ...BASE_CHARACTER, portraitUrl: "img-1" } })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "展开完整信息" }));
    expect(screen.getByRole("button", { name: "收起" })).toBeTruthy();
  });
});
