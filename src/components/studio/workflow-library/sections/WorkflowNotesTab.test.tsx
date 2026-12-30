// 「说明」页签：note 正文 + 译文展示/切换/翻译持久化。
// 行为判据：空 notes 给空态；有 note 渲染原文与标题；点翻译调 completeChatWithMeta、落库并展示译文；
// 失败给重试出口且带模型名；已保存译文直接切换不调 LLM。

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatArgs } from "~/lib/llm/browser";
import type { WorkflowNote } from "~/components/studio/workflow/workflow-types";
import { WorkflowNotesTab } from "./WorkflowNotesTab";

type CompleteChatMetaFn = (args: ChatArgs) => Promise<{
  content: string;
  model?: string;
  provider?: "local" | "remote";
}>;
const completeChatWithMeta = vi.fn<CompleteChatMetaFn>();
const mutateAsync = vi.fn(() => Promise.resolve({ noteTranslations: {} }));
const invalidateQueries = vi.fn(() => Promise.resolve(undefined));

vi.mock("~/lib/llm/browser", () => ({
  completeChatWithMeta: (...args: Parameters<CompleteChatMetaFn>) => completeChatWithMeta(...args),
}));

vi.mock("~/trpc/react", () => ({
  useTRPC: () => ({
    llm: { configGet: { queryOptions: () => ({ queryKey: ["llm.configGet"] }) } },
    workflow: {
      setNoteTranslation: { mutationOptions: () => ({ mutationFn: mutateAsync }) },
      detailFull: {
        queryFilter: (input: unknown) => ({ queryKey: ["workflow.detailFull", input] }),
      },
    },
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    data: { config: { model: "gpt-test", provider: "remote" } },
    isLoading: false,
  }),
  useMutation: () => ({ mutateAsync }),
  useQueryClient: () => ({ invalidateQueries }),
}));

afterEach(() => {
  cleanup();
  completeChatWithMeta.mockReset();
  mutateAsync.mockReset();
  invalidateQueries.mockReset();
});

function note(over: Partial<WorkflowNote> = {}): WorkflowNote {
  return {
    color: "#ff0000",
    id: "164",
    pos: [0, 0],
    size: [100, 50],
    text: "This node loads the first frame image.",
    title: "Note: Model Links",
    ...over,
  };
}

function renderTab(props: Partial<Parameters<typeof WorkflowNotesTab>[0]> = {}) {
  return render(
    <WorkflowNotesTab
      notes={props.notes ?? [note()]}
      noteTranslations={props.noteTranslations ?? {}}
      workflowId={props.workflowId ?? "wf-1"}
    />,
  );
}

describe("WorkflowNotesTab — 说明页签", () => {
  it("没有 note 时给空态，不渲染翻译按钮", () => {
    renderTab({ notes: [] });
    expect(screen.getByText("这条工作流没有说明（note）节点")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /翻译/ })).toBeNull();
  });

  it("有 note 时渲染标题（剥 Note: 前缀）与原文，并显示生效模型", () => {
    renderTab();
    expect(screen.getByText("Model Links")).toBeInTheDocument();
    expect(screen.getByText("This node loads the first frame image.")).toBeInTheDocument();
    expect(screen.getByText("翻译模型：gpt-test（远程）")).toBeInTheDocument();
    expect(screen.queryByText("Note: Model Links")).toBeNull();
  });

  it("点翻译调 completeChatWithMeta，保存译文并展示中文", async () => {
    completeChatWithMeta.mockResolvedValue({
      content: " 该节点加载首帧图片。 ",
      model: "gpt-test",
      provider: "remote",
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "翻译成中文" }));
    await waitFor(() => {
      expect(screen.getByText("该节点加载首帧图片。")).toBeInTheDocument();
    });
    expect(completeChatWithMeta).toHaveBeenCalledTimes(1);
    const args = completeChatWithMeta.mock.calls[0]![0];
    expect(args.messages).toHaveLength(2);
    expect(args.messages[0]!.role).toBe("system");
    expect(args.messages[1]!.content).toBe("This node loads the first frame image.");
    expect(args.opts?.taskType).toBe("chat");
    expect(mutateAsync).toHaveBeenCalledWith({
      id: "wf-1",
      sourceText: "This node loads the first frame image.",
      translatedText: "该节点加载首帧图片。",
      model: "gpt-test",
      provider: "remote",
    });
  });

  it("翻译失败给带模型名的错误与重试出口，不静默吞", async () => {
    completeChatWithMeta.mockRejectedValue(new Error("上游超时"));
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "翻译成中文" }));
    await waitFor(() => {
      expect(screen.getByText(/翻译失败（模型：gpt-test（远程））：上游超时/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
  });

  it("已有保存译文时直接展示并可切换原文/中文，不调 LLM", async () => {
    const text = "This node loads the first frame image.";
    // hash 由纯函数算出，测试里用真实函数保证 key 对齐
    const { hashWorkflowNoteText } = await import("~/lib/workflow/workflow-note-translations");
    const sourceHash = hashWorkflowNoteText(text);
    renderTab({
      noteTranslations: {
        [sourceHash]: {
          sourceHash,
          lang: "zh-CN",
          text: "已保存的译文",
          model: "gpt-saved",
          provider: "local",
          translatedAt: "2026-12-29T10:00:00.000Z",
        },
      },
    });
    expect(screen.getByText("已保存的译文")).toBeInTheDocument();
    expect(screen.getByText(/由 gpt-saved（本地）/)).toBeInTheDocument();
    expect(completeChatWithMeta).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "原文" }));
    expect(screen.getByText(text)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    expect(screen.getByText("已保存的译文")).toBeInTheDocument();
  });
});
