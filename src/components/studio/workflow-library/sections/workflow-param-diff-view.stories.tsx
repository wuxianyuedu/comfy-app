import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import type { ParamConfigSide } from "~/lib/workflow/workflow-param-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import { WorkflowParamDiffView } from "./workflow-param-diff-view";

/**
 * 「对比」页签里的对外参数差异视图（按模式）。这里喂一份代表性数据：同名工作流的
 * 磁盘行 vs 官方行，在 T2I 模式下——提示词落点改动、负向提示词被目标断开、尺寸宽高比
 * 与种子一致；配置上「提示词」必填由是转否 + 默认值换了、「开关」必填由否转是。
 * 切到 I2I 模式只剩提示词落点 + 同样的配置差异，用来看「按模式」的口径。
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

const self: ParamConfigSide = {
  io: selfIo,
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

const target: ParamConfigSide = {
  io: targetIo,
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
    paramConfig: { self, target },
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

/** 默认停在 T2I：连线落点改动 / 目标删除 / 一致 + 必填、默认值的两侧差异。 */
export const Default: Story = {};

/** 目标没有对外参数配置（磁盘当前内容）：整块给一句可操作说明。 */
export const NoTargetConfig: Story = {
  args: { paramConfig: { self, target: null }, compareLabel: "磁盘当前内容" },
};
