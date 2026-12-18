// 「对比」页签的同名变体切换（#5634）：目标不再让用户手输 id，而是把
// 磁盘 / 官方 / 云端的同名版本横排成可点选的 chip。
import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { diffWorkflowFiles } from "~/lib/workflow/workflow-file-diff";
import { diffWorkflowJson } from "~/lib/workflow/workflow-json-diff";
import { diffWorkflowMeta } from "~/lib/workflow/workflow-meta-diff";
import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";
import type { RouterOutputs } from "~/trpc/react";

import { WorkflowDiffTab } from "./WorkflowDiffTab";

type MetaDiff = NonNullable<RouterOutputs["workflow"]["diff"]["metaDiff"]>;

afterEach(cleanup);

describe("WorkflowDiffTab 同名变体", () => {
  it("列出同名版本并切换目标", () => {
    const onTargetChange = vi.fn();
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }, { id: "2" }] })}
        error={null}
        loading={false}
        onTargetChange={onTargetChange}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[
          { id: "wf-official", name: "同名工作流", source: "official" },
          { id: "wf-cloud", name: "同名工作流", source: "cloud" },
        ]}
      />,
    );

    expect(screen.getByText("当前对比：同名工作流（官方）")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "云端 · 同名工作流" }));
    expect(onTargetChange).toHaveBeenCalledWith("wf-cloud");
  });

  it("没有同名其他版本时如实说明，不显示目标 chip", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={null}
        variants={[]}
      />,
    );

    expect(screen.getByText(/没有其他同名版本可对比/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("长文本 widget 的改动按行展示，只列差异行而非整段原文（#5878）", () => {
    const guide = (link: string) =>
      ["# Guide", "", "- Model Links", `- ${link}`, "- end"].join("\n");
    const before = {
      nodes: [{ id: "28", type: "MarkdownNote", inputs: [], widgets_values: [guide("link-a")] }],
    };
    const after = {
      nodes: [{ id: "28", type: "MarkdownNote", inputs: [], widgets_values: [guide("link-B")] }],
    };
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson(before, after)}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );

    expect(screen.getByText("参数 #0")).toBeInTheDocument();
    expect(screen.getByText(/行级差异/)).toBeInTheDocument();
    expect(screen.getAllByText(/省略 \d+ 行相同内容/).length).toBeGreaterThan(0);
    const widgetDiff = screen.getByTestId("workflow-widget-diff-#0");
    expect(widgetDiff).toHaveTextContent(/- - link-a/);
    expect(widgetDiff).toHaveTextContent(/\+ - link-B/);
    /* 未改动的整段标题不再摊开（只作为折叠计数出现）。 */
    expect(screen.queryByText(/# Guide/)).toBeNull();
  });

  it("改动节点显示标题 / 类型 / id，并可展开 git 风格文件 diff（#6227）", async () => {
    const before = {
      nodes: [
        { id: "28", type: "MarkdownNote", title: "提示词", inputs: [], widgets_values: ["a"] },
      ],
    };
    const after = {
      nodes: [
        { id: "28", type: "MarkdownNote", title: "提示词 v2", inputs: [], widgets_values: ["b"] },
      ],
    };
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson(before, after)}
        error={null}
        fileDiff={diffWorkflowFiles(before, after)}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );

    expect(screen.getAllByText(/提示词 v2/).length).toBeGreaterThan(0);
    expect(screen.getByText(/#28/)).toBeInTheDocument();
    expect(screen.getByText(/改动 1 项：参数 #0/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /文件差异（原始 JSON）/ }));
    /* #6246：左右分栏标题 + hunk 归属节点。 */
    expect(screen.getByText(/当前文件 · \d+ 行/)).toBeInTheDocument();
    expect(screen.getByText(/对比文件 · 同名工作流（官方） · \d+ 行/)).toBeInTheDocument();
    expect(screen.getByText(/节点：提示词 v2 #28 · MarkdownNote/)).toBeInTheDocument();
    expect(screen.getByText(/@@ -\d+,\d+ \+\d+,\d+ @@/)).toBeInTheDocument();
  });
});

describe("WorkflowDiffTab 磁盘当前内容对比目标（#6314）", () => {
  it("磁盘行 dirty 时出现「磁盘当前内容（未同步）」chip，点击回传哨兵 id", () => {
    const onTargetChange = vi.fn();
    render(
      <WorkflowDiffTab
        diff={null}
        diskDirty
        error={null}
        loading={false}
        onTargetChange={onTargetChange}
        target={null}
        variants={[{ id: "wf-official", name: "同名", source: "official" }]}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "磁盘当前内容（未同步）" }));
    expect(onTargetChange).toHaveBeenCalledWith(DISK_CURRENT_TARGET_ID);
  });

  it("dirty 且没有其他同名版本时，仍出现磁盘 chip（不落到「没有其他版本」空态）", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        diskDirty
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={null}
        variants={[]}
      />,
    );
    expect(screen.getByRole("radio", { name: "磁盘当前内容（未同步）" })).toBeInTheDocument();
    expect(screen.queryByText(/没有其他同名版本可对比/)).toBeNull();
  });

  it("非 dirty 时不出现磁盘 chip（官方/云端行没有这条对比轴）", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={null}
        variants={[]}
      />,
    );
    expect(screen.queryByRole("radio", { name: "磁盘当前内容（未同步）" })).toBeNull();
  });

  it("选中磁盘目标后 diskNote（丢失 / 已一致）如实显示", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        diskDirty
        diskNote="磁盘文件已丢失，无法对比当前改动。"
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: DISK_CURRENT_TARGET_ID, name: "磁盘当前内容", source: "disk" }}
        variants={[]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("磁盘文件已丢失，无法对比当前改动。");
    /* 哨兵目标下不再叠一句通用的「没有可对比的目标」。 */
    expect(screen.queryByText(/没有可对比的目标/)).toBeNull();
  });
});

describe("WorkflowDiffTab 过期读数（ISSUE #6354）", () => {
  it("stale 时直说「对比内容已过期」，并给出重新对比的入口", () => {
    const onTargetChange = vi.fn();
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }, { id: "2" }] })}
        error={null}
        loading={false}
        onTargetChange={onTargetChange}
        stale
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[{ id: "wf-official", name: "同名工作流", source: "official" }]}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("对比内容已过期");
    fireEvent.click(screen.getByRole("button", { name: "重新对比" }));
    /* 重算走的是「再选一次当前目标」—— 与切目标同一条路，不另开一个重取通道。 */
    expect(onTargetChange).toHaveBeenCalledWith("wf-official");
  });

  it("不 stale 时不出现这句（避免把正常的 0 差异也读成过期）", () => {
    render(
      <WorkflowDiffTab
        diff={null}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={null}
        variants={[]}
      />,
    );

    expect(screen.queryByText(/对比内容已过期/)).toBeNull();
    expect(screen.queryByRole("button", { name: "重新对比" })).toBeNull();
  });
});

/* #6353：文件差异要能在「仅差异 / 完整 JSON」两档之间切换；分组头不再是一行下划线文字。 */
describe("文件差异的两档视图与分组头（#6353）", () => {
  const longFields = Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [`k${String(index)}`, index]),
  );
  const longBefore = JSON.stringify(longFields, null, 2);
  const longAfter = JSON.stringify({ ...longFields, k5: 500 }, null, 2);

  function renderWithFileDiff() {
    return render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({}, {})}
        error={null}
        fileDiff={diffWorkflowFiles(longBefore, longAfter)}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );
  }

  it("文件差异块默认「仅差异」，可切到「完整 JSON」并铺开整份文件", async () => {
    const user = userEvent.setup();
    renderWithFileDiff();
    await user.click(screen.getByRole("button", { name: /文件差异（原始 JSON）/ }));

    const region = screen.getByTestId("workflow-file-split");
    expect(region).toHaveAttribute("data-view", "diff");
    expect(screen.getByText(/仅差异：\d+ 个 hunk/)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "完整 JSON" }));
    expect(screen.getByTestId("workflow-file-split")).toHaveAttribute("data-view", "full");
    expect(screen.getByText(/完整：\d+ 行/)).toBeInTheDocument();
  });

  it("可切到单栏视图：改动行带 + / - 标记，不是两栏并列", async () => {
    const user = userEvent.setup();
    renderWithFileDiff();
    await user.click(screen.getByRole("button", { name: /文件差异（原始 JSON）/ }));
    await user.click(screen.getByRole("radio", { name: "单栏" }));

    const unified = screen.getByTestId("workflow-file-unified");
    expect(unified).toHaveAttribute("data-view", "diff");
    expect(screen.queryByTestId("workflow-file-split")).toBeNull();
    expect(unified.textContent).toContain("-");
    expect(unified.textContent).toContain("+");
  });

  it("分组头是整块可点的按钮，不再靠文字下划线表达可展开", async () => {
    const user = userEvent.setup();
    renderWithFileDiff();
    const trigger = screen.getByRole("button", { name: /文件差异（原始 JSON）/ });
    /* 基类带 `hover:underline`（文字链语汇），分组头必须覆盖掉它。 */
    expect(trigger.className).toContain("hover:no-underline");
    expect(trigger.className).toContain("rounded-lg");
    /* 收起 / 展开仍然可用。 */
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });
});

/** 应用侧元数据三组（连线 / 模式 / 参数整行配置）——差异由服务端纯函数算好，这里只渲染。 */
describe("WorkflowDiffTab 应用侧元数据", () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    defaultValue: "旧描述",
    direction: "input",
    kind: "param",
    label: "提示词",
    name: "text",
    nodeId: "6",
    required: false,
    ...over,
  });
  const before = {
    defaultMode: "T2I",
    modes: '["T2I"]',
    paramMap: { source: { "mode:T2I": { prompt: "6.text" } } },
    workflowIO: { prompt: entry() },
  };
  const after = {
    defaultMode: "I2I",
    modes: '["T2I","I2I"]',
    paramMap: { source: { "mode:T2I": { prompt: "7.text" }, "mode:I2I": { image: "8.image" } } },
    workflowIO: {
      prompt: entry({ defaultValue: "新描述", modeOverrides: { I2I: { required: true } } }),
    },
  };

  const renderWithMeta = (metaDiff: MetaDiff) =>
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }] })}
        error={null}
        loading={false}
        metaDiff={metaDiff}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );

  it("三组各自列出差异（模式增删与默认模式 / 连线落点 / 整行配置含模式覆盖）", () => {
    renderWithMeta(diffWorkflowMeta(before, after));
    expect(screen.getByText("模式与默认模式")).toBeInTheDocument();
    expect(screen.getByText("对外参数连线")).toBeInTheDocument();
    expect(screen.getByText("参数配置")).toBeInTheDocument();
    /* 模式：新增 I2I（中文标签）+ 默认模式从文生图换过去。 */
    expect(screen.getAllByText("图像编辑").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("文生图")).toBeInTheDocument();
    /* 连线：T2I 落点 6.text → 7.text，I2I 新增一条（两条都在「输入落点」下）。 */
    const wiringRows = screen.getAllByTestId("workflow-wiring-row").map((row) => row.textContent);
    expect(wiringRows.length).toBe(2);
    expect(wiringRows.some((text) => text.includes("6.text") && text.includes("7.text"))).toBe(
      true,
    );
    expect(wiringRows.some((text) => text.includes("8.image"))).toBe(true);
    expect(wiringRows.every((text) => text.includes("输入落点"))).toBe(true);
    /* 参数：整行字段中文名 + 前后值 + 模式覆盖带模式码。 */
    expect(screen.getByText("提示词")).toBeInTheDocument();
    expect(screen.getByText(/默认值：/)).toBeInTheDocument();
    expect(screen.getByText("旧描述")).toBeInTheDocument();
    expect(screen.getByText("新描述")).toBeInTheDocument();
    expect(screen.getByText(/图像编辑 · 必填/)).toBeInTheDocument();
  });

  it("完全一致的两侧 → 三组都在，各自说无差异", () => {
    renderWithMeta(diffWorkflowMeta(before, structuredClone(before)));
    expect(screen.getByText("模式清单与默认模式无差异。")).toBeInTheDocument();
    expect(screen.getByText("对外参数连线无差异。")).toBeInTheDocument();
    expect(screen.getByText("参数配置无差异。")).toBeInTheDocument();
  });

  it("旧装配不传 metaDiff → 三组整块不渲染（不凭空造读数）", () => {
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }, { id: "2" }] })}
        error={null}
        loading={false}
        onTargetChange={vi.fn()}
        target={{ id: "wf-official", name: "同名工作流", source: "official" }}
        variants={[]}
      />,
    );
    expect(screen.queryByText("对外参数连线")).toBeNull();
    expect(screen.queryByText("模式与默认模式")).toBeNull();
  });

  it("「磁盘当前内容」目标不带元数据 → 直说这一目标只比 RAW", () => {
    render(
      <WorkflowDiffTab
        diff={diffWorkflowJson({ nodes: [{ id: "1" }] }, { nodes: [{ id: "1" }] })}
        error={null}
        loading={false}
        metaDiff={null}
        onTargetChange={vi.fn()}
        target={{ id: DISK_CURRENT_TARGET_ID, name: "磁盘当前内容", source: "disk" }}
        variants={[]}
      />,
    );
    expect(screen.getByText(/本目标只比 RAW 图/)).toBeInTheDocument();
    expect(screen.queryByText("对外参数连线")).toBeNull();
  });

  it("详情视图把服务端 metaDiff 接到页签（不然三组永远是空渲染）", () => {
    const view = readFileSync(path.resolve(__dirname, "../WorkflowLibraryDetailView.tsx"), "utf8");
    expect(view).toMatch(/metaDiff=\{diff\.diff\?\.metaDiff\}/);
  });
});
