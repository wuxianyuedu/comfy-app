import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { diffWorkflowMeta, type WorkflowMetaSource } from "~/lib/workflow/workflow-meta-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import { WorkflowParamDiffView } from "./workflow-param-diff-view";

/**
 * 「对比」页签的对外参数差异视图（消费服务端 metaDiff）。这里用真实引擎 `diffWorkflowMeta`
 * 造一份同名变体（磁盘 vs 官方）在 T2I 模式下的元数据差异：提示词落点改动、负向提示词被目标
 * 断开；配置上「正向文本」必填由是转否 + 默认值换了、「启用增强」必填由否转是。切 I2I 只剩提示词。
 */

const MODES = ["T2I", "I2I"];

function pin(
  nodeId: string,
  name: string,
  extra: Partial<WorkflowIOMap[string]> = {},
): WorkflowIOMap[string] {
  return { direction: "input", kind: "widget", nodeId, name, type: "STRING", ...extra };
}

const selfIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", {
    label: "正向文本",
    nodeTitle: "CLIP Text Encode",
    required: true,
    defaultValue: "一只柴犬在草地上",
  }),
  "1::widget::negative": pin("1", "negative", { label: "负向文本", nodeTitle: "CLIP Text Encode" }),
  "14::widget::aspect_ratio": pin("14", "aspect_ratio", {
    label: "宽高比",
    nodeTitle: "Image Size",
    type: "COMBO",
    defaultValue: "1:1",
  }),
  "23::widget::seed": pin("23", "seed", {
    label: "随机种子",
    nodeTitle: "KSampler",
    type: "INT",
    defaultValue: 123,
  }),
  "23::widget::switch": pin("23", "switch", {
    label: "启用增强",
    nodeTitle: "MiniMax H3",
    type: "BOOLEAN",
    required: false,
    defaultValue: true,
  }),
};

const targetIo: WorkflowIOMap = {
  "1::widget::text": pin("1", "text", {
    label: "正向文本",
    nodeTitle: "CLIP Text Encode",
    required: false,
    defaultValue: "一只猫咪在窗台上",
  }),
  "1::widget::negative": pin("1", "negative", { label: "负向文本", nodeTitle: "CLIP Text Encode" }),
  "14::widget::aspect_ratio": pin("14", "aspect_ratio", {
    label: "宽高比",
    nodeTitle: "Image Size",
    type: "COMBO",
    defaultValue: "1:1",
  }),
  "23::widget::seed": pin("23", "seed", {
    label: "随机种子",
    nodeTitle: "KSampler",
    type: "INT",
    defaultValue: 123,
  }),
  "23::widget::switch": pin("23", "switch", {
    label: "启用增强",
    nodeTitle: "MiniMax H3",
    type: "BOOLEAN",
    required: true,
    defaultValue: true,
  }),
};

const selfSource: WorkflowMetaSource = {
  workflowIO: selfIo,
  paramMap: {
    source: {
      "mode:T2I": {
        prompt: "1::widget::text",
        negative: "1::widget::negative",
        "size-aspect": "14::widget::aspect_ratio",
        seed: "23::widget::seed",
      },
      "mode:I2I": { prompt: "1::widget::text" },
    },
  },
  modes: MODES,
  defaultMode: "T2I",
};

const targetSource: WorkflowMetaSource = {
  workflowIO: targetIo,
  paramMap: {
    source: {
      "mode:T2I": {
        prompt: "23::widget::switch",
        negative: null,
        "size-aspect": "14::widget::aspect_ratio",
        seed: "23::widget::seed",
      },
      "mode:I2I": { prompt: "1::widget::text" },
    },
  },
  modes: MODES,
  defaultMode: "T2I",
};

const meta = {
  title: "Studio/WorkflowParamDiffView",
  component: WorkflowParamDiffView,
  args: {
    metaDiff: diffWorkflowMeta(selfSource, targetSource),
    selfIo,
    selfParamMap: selfSource.paramMap,
    selfModes: MODES,
    selfDefaultMode: "T2I",
    compareLabel: "官方 · 同名工作流",
    selfId: "wf-disk-1",
    selfName: "MiniMax H3 文生图",
  },
  decorators: [
    (Story) => (
      <div className="bg-canvas-base w-170 rounded-xl border p-4">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof WorkflowParamDiffView>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 默认停在 T2I：连线落点改动 / 目标删除 + 必填、默认值的两侧差异。 */
export const Default: Story = {};

/** 磁盘当前内容没有元数据可比（metaDiff 为 null）：整块给说明。 */
export const NoMeta: Story = {
  args: { metaDiff: null },
};
