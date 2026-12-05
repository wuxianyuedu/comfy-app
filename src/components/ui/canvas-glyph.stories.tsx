import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { CanvasGlyph } from "~/components/ui/canvas-glyph";

/** 「画布」图标的唯一出处（#6102）：同一枚 lucide `PanelsTopLeft` 在导航 / 外壳 /
 * 项目分区栏 / 项目卡片 / 空态共用，尺寸只收 16 / 20 / 24 三档。并排看三档，
 * 才能确认「同一枚图标在不同容器里没有被各写一遍尺寸」。 */
const meta = {
  title: "UI/CanvasGlyph",
  component: CanvasGlyph,
  args: { size: 20 },
} satisfies Meta<typeof CanvasGlyph>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Sizes: Story = {
  render: () => (
    <div className="text-ink flex items-end gap-6">
      {([16, 20, 24] satisfies Array<16 | 20 | 24>).map((size) => (
        <div className="flex flex-col items-center gap-2" key={size}>
          <CanvasGlyph size={size} />
          <span className="text-ink-faint text-2xs">{size}px</span>
        </div>
      ))}
    </div>
  ),
};
