import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { FolderTree } from "lucide-react";

import { Button } from "~/components/ui/button";
import { ReadErrorState } from "~/components/ui/read-error-state";

const meta = {
  title: "UI/ReadErrorState",
  component: ReadErrorState,
  args: {
    title: "工作流列表读取失败",
    description: "服务返回了空响应（通常是应用服务正在重启或未就绪），请稍候重试。",
    icon: FolderTree,
  },
} satisfies Meta<typeof ReadErrorState>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 缺省：标题 + 原因（无重试；调用方给 `onRetry` 会渲染按钮）。 */
export const Default: Story = {};

/** 各屏主档：错误原因 + 重试（对应 `use-asset-library` / `use-character-library` 等）。 */
export const WithRetry: Story = {
  args: { onRetry: () => undefined },
};

/** 带次级动作（对应模型适配的 error 档：万一根因不在服务侧，用户仍有一条正常路径）。 */
export const WithSecondaryAction: Story = {
  args: {
    onRetry: () => undefined,
    secondary: <Button variant="ghost">去设置 → 远程模型</Button>,
  },
};

/** 无 description 时兜底话术（保证不留空白）。 */
export const WithoutDescription: Story = {
  args: { description: undefined },
};
