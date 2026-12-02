//
// 角色卡主从双栏的选中行为：左列点谁，右侧编辑器就换谁；右侧始终只渲染一张卡
// （不再把所有角色卡纵向平铺）。这条判据守住「列表负责总览、检查器负责编辑」
// 这个版式契约 —— 它退化回纵向平铺时，getByLabelText 会读出多份「角色名」。
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CharacterDesigner } from "~/components/workshop/CharacterDesigner";
import type { Character } from "~/lib/workshop/types";

/* 与 CharacterDesigner.extract.test.tsx 同一组边界 mock：视图不需要 Provider。 */
vi.mock("~/components/workshop/hooks/use-character-lora-options", () => ({
  useCharacterLoraOptions: () => ({ options: [], loading: false }),
}));

vi.mock("~/components/workshop/hooks/use-model-catalog", () => ({
  useModelCatalog: () => ({
    modeTabs: [],
    candidates: [],
    allCandidates: [],
    loading: false,
    defaultMode: "",
    resolveCandidate: () => null,
  }),
}));

vi.mock("~/components/workshop/LLMContext", () => ({
  useLLM: () => ({
    config: null,
    localModels: [],
    remoteModels: [],
    loading: false,
    settingsOpen: false,
    openSettings: vi.fn(),
    closeSettings: vi.fn(),
    refresh: vi.fn(),
  }),
}));

function makeCharacter(patch: Partial<Character>): Character {
  return {
    id: "c1",
    name: "林晚",
    ageGender: "28岁 女性",
    appearance: "短发",
    costume: "便利店制服",
    personality: "冷静",
    temperament: "克制",
    styleTags: [],
    positivePrompt: "a shop clerk",
    negativePrompt: "",
    params: {},
    ...patch,
  };
}

afterEach(() => {
  cleanup();
});

describe("CharacterDesigner 主从双栏", () => {
  it("左列点第二个角色，右侧检查器只切到那一张卡", () => {
    const characters = [
      makeCharacter({ id: "c1", name: "林晚" }),
      makeCharacter({ id: "c2", name: "苏沉", ageGender: "30岁 男性" }),
    ];
    render(<CharacterDesigner characters={characters} onCharactersChange={vi.fn()} styles={[]} />);

    /* 缺省选中第一张；编辑器始终只渲染一份「角色名」输入框。 */
    expect(screen.getAllByLabelText("角色名")).toHaveLength(1);
    expect(screen.getByLabelText("角色名")).toHaveValue("林晚");

    fireEvent.click(screen.getByRole("button", { name: "选择角色 苏沉" }));

    expect(screen.getAllByLabelText("角色名")).toHaveLength(1);
    expect(screen.getByLabelText("角色名")).toHaveValue("苏沉");
    expect(screen.getByRole("button", { name: "选择角色 苏沉" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: "选择角色 林晚" })).not.toHaveAttribute(
      "aria-current",
    );
  });
});
