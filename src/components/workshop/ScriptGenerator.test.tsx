// 剧本工具（#5949）：AI 生成降为次级入口、已有剧本先确认覆盖、生成区先于可选参考信息、
// 成功后保留全文与「在左侧查看剧本」出口、空灵感与失败都有下一步说明。
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectMeta } from "~/lib/workshop/types";
import { ScriptGenerator } from "./ScriptGenerator";

const llm = vi.hoisted(() => ({ config: {}, openSettings: vi.fn() }));
const stream = vi.hoisted(() => ({
  chat: vi.fn<(opts: unknown) => Promise<string>>(),
}));

vi.mock("~/components/workshop/LLMContext", () => ({
  useLLM: () => llm,
}));
vi.mock("~/lib/llm/browser", () => ({
  streamChat: (opts: unknown): Promise<string> => stream.chat(opts),
}));
vi.mock("~/lib/llm/prompts", () => ({
  buildScriptMarkdownMessages: () => [],
}));
vi.mock("~/components/workshop/ModelCascadeSelect", () => ({
  ModelCascadeSelect: () => null,
}));
vi.mock("~/components/workshop/hooks/use-model-catalog", () => ({
  useModelCatalog: () => ({ resolveCandidate: () => null }),
}));
vi.mock("~/lib/workshop/channel-options", () => ({
  channelOptionValue: () => "",
  channelProviderLabel: () => "本地",
  channelSelectionDisplayValue: () => "",
  effectiveModelError: () => null,
  parseChannelOption: () => ({ model: "m" }),
  resolveChannelSelection: () => ({ provider: "local", model: "m" }),
}));
/* 确认弹窗只验「先确认再生成」这一步；`danger` / 文案形态由基元自测。 */
vi.mock("~/components/ui/confirm-dialog", () => ({
  ConfirmDialog: ({ onConfirm, open }: { onConfirm: () => void; open: boolean }) =>
    open ? (
      <div>
        <button onClick={onConfirm} type="button">
          确认覆盖
        </button>
      </div>
    ) : null,
}));

const META: ProjectMeta = { logline: "", title: "测试项目", tone: "", type: "short_video" };

function renderGenerator(over: Partial<Parameters<typeof ScriptGenerator>[0]> = {}) {
  const onRevealScript = vi.fn();
  const onScriptChange = vi.fn<(value: string) => void>();
  render(
    <ScriptGenerator
      hasScript={false}
      meta={META}
      onMetaChange={vi.fn()}
      onRevealScript={onRevealScript}
      onScriptChange={onScriptChange}
      {...over}
    />,
  );
  return { onRevealScript, onScriptChange };
}

function typeIdea(value: string) {
  fireEvent.change(screen.getByPlaceholderText(/输入一句话灵感/), {
    target: { value },
  });
}

beforeEach(() => {
  stream.chat.mockReset();
  llm.config = {};
  llm.openSettings.mockClear();
});

afterEach(cleanup);

describe("ScriptGenerator 的主次与生成参考信息（#5949）", () => {
  it("生成区排在参考信息之前；参考信息默认折叠，展开才见字段", () => {
    renderGenerator();
    const heading = screen.getByRole("heading", { name: "生成剧本" });
    const reference = screen.getByText("生成参考信息（可选）");

    expect(
      heading.compareDocumentPosition(reference) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    /* 折叠面板保留 DOM（hiddenUntilFound），判可见性而不是存在性。 */
    expect(screen.getByPlaceholderText("温暖治愈 / 悬疑紧张 / 史诗感")).not.toBeVisible();

    fireEvent.click(reference);
    expect(screen.getByPlaceholderText("温暖治愈 / 悬疑紧张 / 史诗感")).toBeVisible();
  });

  it("灵感为空时说明为什么不能点，并提示不填参考信息也能生成", () => {
    renderGenerator();
    expect(screen.getByRole("button", { name: /AI 生成剧本/ }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/先写一句灵感或粘贴粗稿/)).toBeTruthy();
    expect(screen.getByText(/不填项目信息也能直接生成/)).toBeTruthy();
  });

  it("可填写视觉圣经与额外负面清单并回传到 meta", () => {
    const onMetaChange = vi.fn();
    render(
      <ScriptGenerator
        hasScript={false}
        meta={META}
        onMetaChange={onMetaChange}
        onRevealScript={vi.fn()}
        onScriptChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText("生成参考信息（可选）"));
    fireEvent.change(
      screen.getByPlaceholderText("跨镜头统一的画风、色调、镜头语言、角色/场景锚点…"),
      {
        target: { value: "冷蓝夜景" },
      },
    );
    expect(onMetaChange).toHaveBeenLastCalledWith({ ...META, visualBible: "冷蓝夜景" });

    fireEvent.change(
      screen.getByPlaceholderText("不想出现的内容，如：no neon, no text, no watermark"),
      {
        target: { value: "no neon" },
      },
    );
    expect(onMetaChange).toHaveBeenLastCalledWith({ ...META, negativeExtra: "no neon" });
  });

  it("AI 生成按钮是次级档（左栏编辑 / 新建才是唯一主操作）", () => {
    renderGenerator();
    const button = screen.getByRole("button", { name: /AI 生成剧本/ });
    expect(button.className).not.toContain("bg-primary-500");
    expect(button.className).toContain("border-border");
  });

  it("sparkles 两处统一 16px", () => {
    const { container } = render(
      <ScriptGenerator
        hasScript={false}
        meta={META}
        onMetaChange={vi.fn()}
        onRevealScript={vi.fn()}
        onScriptChange={vi.fn()}
      />,
    );
    const icons = [...container.querySelectorAll('svg[class*="sparkles"]')];
    expect(icons).toHaveLength(2);
    for (const icon of icons) {
      expect(icon.getAttribute("width")).toBe("16");
    }
  });
});

describe("ScriptGenerator 的生成结果与失败出口（#5949）", () => {
  it("已有剧本 → 先确认覆盖；确认后才调用生成并写入左侧", async () => {
    stream.chat.mockResolvedValue("第一幕\n\n新人入场。");
    const { onScriptChange } = renderGenerator({ hasScript: true });
    typeIdea("一个关于重逢的故事");

    fireEvent.click(screen.getByRole("button", { name: /AI 生成剧本/ }));
    expect(stream.chat).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "确认覆盖" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "确认覆盖" }));
    await screen.findByText(/已写入剧本内容/);
    expect(stream.chat).toHaveBeenCalledTimes(1);
    expect(onScriptChange).toHaveBeenCalledWith("第一幕\n\n新人入场。");
  });

  it("无剧本 → 直接生成；成功后保留全文展开与「在左侧查看剧本」", async () => {
    stream.chat.mockResolvedValue("第一幕\n\n新人入场。");
    const { onRevealScript } = renderGenerator();
    typeIdea("一个关于重逢的故事");

    fireEvent.click(screen.getByRole("button", { name: /AI 生成剧本/ }));
    await screen.findByText(/已写入剧本内容/);

    const result = screen.getByText("本次生成全文");
    fireEvent.click(result);
    expect(screen.getByText(/新人入场/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /在左侧查看剧本/ }));
    expect(onRevealScript).toHaveBeenCalledTimes(1);
  });

  it("失败 → 错误文案后跟「修改灵感后再试一次」的出口", async () => {
    stream.chat.mockRejectedValue(new Error("额度不足"));
    renderGenerator();
    typeIdea("一个关于重逢的故事");

    fireEvent.click(screen.getByRole("button", { name: /AI 生成剧本/ }));
    await screen.findByText(/额度不足/);
    expect(screen.getByText(/修改灵感后，再点一次「AI 生成剧本」重试/)).toBeTruthy();
  });

  it("生成结果标题统一为项目标题，并提示剧本描述与视觉圣经不一致处", async () => {
    stream.chat.mockResolvedValue("# 模型自创标题\n## 场景1 · 道场\nΔ 九条（黑衣剑士）回头。");
    const { onScriptChange } = renderGenerator({
      meta: {
        ...META,
        visualBible: "人物识别色固定：九条=深蓝道服+三道旧磨痕。禁止：照片写实。",
      },
    });
    typeIdea("道场对决");

    fireEvent.click(screen.getByRole("button", { name: /AI 生成剧本/ }));
    const status = await screen.findByText(/视觉圣经提示/);
    const written = onScriptChange.mock.calls[0]?.[0] ?? "";
    expect(written.startsWith("# 测试项目\n")).toBe(true);
    expect(written).not.toContain("模型自创标题");
    expect(status.textContent).toContain("黑衣剑士");
    expect(status.textContent).toContain("深蓝道服");
  });
});
