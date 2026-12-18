import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { MediaCompare } from "~/components/ui/media-compare";

/** `ui/media-compare` 是图像编辑的「原图 vs 生成结果」对比视图（业主口径对齐 ComfyUI 内置那条可拖竖线）。
 * 三档各解决一件事：分隔线看边缘与细节改动、并排看整体构图、叠合看改色 / 风格落在哪。
 * 最值得看的一根轴是**同一对图切三档**：切换不该让图换位置或跳尺寸，也不该留下上一档的把手。
 * 两条原图候选用来验下拉：只给一条时下拉整块不出现（没有可切换的余地就不占位）。 */
const BEFORE = [
  { label: "原图 1", src: "https://picsum.photos/seed/comfy-a/640/480" },
  { label: "原图 2", src: "https://picsum.photos/seed/comfy-b/640/480" },
];

const meta = {
  title: "UI/MediaCompare",
  component: MediaCompare,
  args: { after: "https://picsum.photos/seed/comfy-out/640/480", before: BEFORE },
  argTypes: {
    after: { control: "text" },
  },
} satisfies Meta<typeof MediaCompare>;

export default meta;

type Story = StoryObj<typeof meta>;

/* `args` 显式写一遍，让这一条故事自己站得住（a11y 那一档只在两边都没有时才退裸组件）。 */
export const Default: Story = {
  args: { after: "https://picsum.photos/seed/comfy-out/640/480", before: BEFORE },
};

/** 单条原图候选：下拉整块不出现。 */
export const SingleSource: Story = {
  args: {
    after: "https://picsum.photos/seed/comfy-out/640/480",
    before: [BEFORE[0] ?? { label: "原图 1", src: "" }],
  },
};
