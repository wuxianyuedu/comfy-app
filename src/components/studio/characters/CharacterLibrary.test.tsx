// 角色库页的 empty / error / loading 三档（#6096：列表读失败 ≠ 角色库还是空的）。
// 只测视图分支：把 useCharacterLibrary 桩成三种形状，钉住 error 档不再落到 `c.empty.title`。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

let controller: Record<string, unknown> = {};
vi.mock("./hooks/use-character-library", () => ({
  useCharacterLibrary: () => controller,
}));
vi.mock("./CharacterCard", () => ({
  CharacterCard: () => null,
}));
vi.mock("./CharacterDetailModal", () => ({
  CharacterDetailModal: () => null,
}));
vi.mock("./CharacterEditDialog", () => ({
  CharacterEditDialog: () => null,
}));
vi.mock("./CharacterGenerateDialog", () => ({
  CharacterGenerateDialog: () => null,
}));
vi.mock("./CharacterSeedDialog", () => ({
  CharacterSeedDialog: () => null,
}));
vi.mock("./CharacterBulkBar", () => ({
  CharacterBulkBar: () => null,
}));
vi.mock("./CharacterPager", () => ({
  CharacterPager: () => null,
}));
vi.mock("./CharacterTagFilter", () => ({
  CharacterTagFilter: () => null,
}));
vi.mock("./hooks/use-character-paging", () => ({
  CHARACTER_PAGE_SIZE: 20,
  /* 视图只消费 `pageItems`；给同一份 items 的浅拷贝即可，`as` 留给类型层。 */
  useCharacterPaging: <T,>(items: ReadonlyArray<T>) => ({ pageItems: [...items] }),
}));

const { CharacterLibrary } = await import("./CharacterLibrary");

function baseController() {
  return {
    addCharacterSelection: vi.fn(),
    clearPortraitSelection: vi.fn(),
    confirmRemove: vi.fn(() => Promise.resolve(undefined)),
    createCharacter: vi.fn(() => Promise.resolve(true)),
    creating: false,
    deleteCharacter: vi.fn(() => Promise.resolve(false)),
    detail: null,
    detailId: null,
    detailLoading: false,
    empty: { hint: "点右上「预置」看看效果", title: "角色库还是空的" },
    enqueueGeneration: vi.fn(() => Promise.resolve(true)),
    enqueuing: false,
    generating: false,
    invertCharacterSelection: vi.fn(),
    isCancelBusy: () => false,
    items: [],
    listError: null,
    loading: false,
    openDetail: vi.fn(),
    openRemove: vi.fn(),
    q: "",
    refresh: vi.fn(),
    regenerateFlagged: vi.fn(() => Promise.resolve(true)),
    regenerating: false,
    removeTarget: null,
    retryHistory: vi.fn(),
    retryList: vi.fn(),
    scoreAllQuality: vi.fn(() => Promise.resolve(true)),
    scoreOne: vi.fn(() => Promise.resolve(true)),
    scoring: false,
    seed: vi.fn(() => Promise.resolve(true)),
    seeding: false,
    selectedCharacterIdSet: new Set<string>(),
    selectedCharacterIds: [] as Array<string>,
    selectedPortraitUrls: [] as Array<string>,
    selectedTags: [] as Array<string>,
    setQ: vi.fn(),
    setStatus: vi.fn(),
    status: "all",
    statusCounts: {},
    syncNow: vi.fn(),
    tagFacets: [] as Array<{ count: number; tag: string }>,
    toggleCharacterSelection: vi.fn(),
    togglePortraitSelection: vi.fn(),
    toggleTag: vi.fn(),
    updateCharacter: vi.fn(() => Promise.resolve(true)),
    updating: false,
    workflows: [] as Array<{ id: string; name: string }>,
    workflowsLoading: false,
  };
}

beforeEach(() => {
  controller = baseController();
});
afterEach(() => {
  cleanup();
});

describe("CharacterLibrary 三档：empty vs error vs loading（#6096）", () => {
  it("列表查询失败时不再落到 empty 档文案，而是错误态 + 重试", () => {
    controller = { ...baseController(), listError: "角色库读取失败：服务未就绪" };
    render(<CharacterLibrary />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("角色库还是空的")).toBeNull();
    expect(screen.getByText("角色库读取失败")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
    expect(screen.getByText(/服务未就绪/)).toBeTruthy();
  });

  it("列表空但没读失败时才落 empty 档文案（既有语义不动）", () => {
    render(<CharacterLibrary />);
    expect(screen.getByText("角色库还是空的")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
