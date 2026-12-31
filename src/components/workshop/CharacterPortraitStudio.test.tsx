import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import type { PortraitLogEntry } from "~/lib/workshop/character-portrait";
import { characterSchema } from "~/lib/workshop/types";
import { CharacterPortraitStudio, type CharacterPortraitContext } from "./CharacterPortraitStudio";
import { DEFAULT_SHOT_SIZE } from "./shot-size-config";
import { formatClock } from "~/lib/time-format";

/* 计数桩：判「时刻走统一出口」+「同一组 props 重渲染不重复逐行格式化」。 */
const clockMock = vi.hoisted(() => vi.fn((value: number) => `T${String(value)}`));
vi.mock("~/lib/time-format", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory40(clockMock),
);

vi.mock("~/components/workshop/hooks/use-model-catalog", () => ({
  useModelCatalog: () => ({ resolveCandidate: () => ({ label: "m" }) }),
}));
vi.mock("~/components/ui/file-picker", () => ({
  useFilePicker: () => ({ inputProps: {}, open: vi.fn() }),
  FilePicker: () => null,
}));
vi.mock("./ModelCascadeSelect", () => ({ ModelCascadeSelect: () => null }));
vi.mock("./ShotSizePicker", () => ({ ShotSizePicker: () => null }));
vi.mock("~/components/ui/media-thumbnail", () => ({ MediaThumbnail: () => null }));

const log = (ts: number, text: string): PortraitLogEntry => ({ ts, level: "info", text });

/* 读侧 schema：这是持久化角色形状（写侧 `characterInputSchema` 会把提示词清空，
 * 这里要的是带 `positivePrompt` 的真实 fixture，ISSUE #5536）。 */
const character = characterSchema.parse({ id: "c1", name: "测试角色", positivePrompt: "p" });

function portrait(logEntries: Array<PortraitLogEntry>): CharacterPortraitContext {
  return {
    actions: {
      appendLog: vi.fn(),
      generate: vi.fn(),
      importFile: vi.fn(),
      patch: vi.fn(),
      remove: vi.fn(),
      select: vi.fn(),
    },
    modelSelection: { mode: "", model: "" },
    onModelSelectionChange: vi.fn(),
    onOpenModelAdapters: vi.fn(),
    session: {
      busy: false,
      channel: "local",
      error: "",
      focusCharacterId: "c1",
      importing: false,
      localWorkflowId: "",
      log: logEntries,
      modelLabel: "",
      progress: null,
      remoteModel: "",
      size: DEFAULT_SHOT_SIZE,
      status: "",
    },
  };
}

function renderStudio(logEntries: Array<PortraitLogEntry>) {
  return render(<CharacterPortraitStudio character={character} portrait={portrait(logEntries)} />);
}

afterEach(() => {
  cleanup();
  clockMock.mockClear();
});

describe("缺 positivePrompt 的旧草稿（ISSUE #5527）", () => {
  it("缺字段按空提示词渲染，不抛 TypeError", () => {
    /* 不经 schema.parse：模拟脚本/旧草稿写入的缺字段对象。 */
    /* schema.transform 总会补空串，所以用运行时删除模拟真正缺字段的旧数据。 */
    const legacy: typeof character = { ...character };
    Reflect.deleteProperty(legacy, "positivePrompt");
    expect(() =>
      render(<CharacterPortraitStudio character={legacy} portrait={portrait([])} />),
    ).not.toThrow();
  });
});

describe("CharacterPortraitStudio 生成日志时刻（#5317）", () => {
  it("逐行时刻经 formatClock 统一出口输出", () => {
    renderStudio([log(123, "开始")]);
    expect(formatClock).toHaveBeenCalledWith(123);
    expect(screen.getByText("T123")).toBeTruthy();
  });

  it("同一组 props 重渲染不重复逐行格式化（行时刻纳入 useMemo 派生）", () => {
    const logs = [log(1, "开始"), log(2, "完成")];
    const view = renderStudio(logs);
    expect(clockMock).toHaveBeenCalledTimes(2);
    view.rerender(<CharacterPortraitStudio character={character} portrait={portrait(logs)} />);
    expect(clockMock).toHaveBeenCalledTimes(2);
  });
});
