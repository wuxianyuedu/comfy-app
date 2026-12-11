import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { MultiSelectMenu } from "~/components/ui/multi-select-menu";

/**
 * `MultiSelectMenu` 是「只显示勾选集合」的多选筛选下拉（#6534）：pill 触发器（全勾显示「全部X」、
 * 部分显示「已选 N 项」、空显示「未选」），点开是一列 `role="checkbox"` 行 + 顶部「全选 / 全不选」。
 * 与 `MultiModeSelect`（工作流模式编辑器，带默认模式指针 + 分类页签 + 草稿事务）不同，本件即时 onChange、无草稿。
 */
const OPTIONS = [
  { label: "磁盘工作流", value: "disk" },
  { label: "官方工作流", value: "official" },
  { label: "云端工作流", value: "cloud" },
];
const COUNTS = { cloud: 7, disk: 3, official: 1 };

const meta = {
  title: "UI/MultiSelectMenu",
  component: MultiSelectMenu,
  args: {
    allLabel: "全部来源",
    "aria-label": "按来源筛选",
    counts: COUNTS,
    options: OPTIONS,
    selected: OPTIONS.map((option) => option.value),
    onChange: () => undefined,
  },
} satisfies Meta<typeof MultiSelectMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 受控包装：勾选集合住在调用处。 */
const Demo = ({ disabled }: { disabled?: boolean }) => {
  const [selected, setSelected] = useState(OPTIONS.map((option) => option.value));
  return (
    <div className="flex w-80 flex-col gap-3">
      <MultiSelectMenu
        allLabel="全部来源"
        aria-label="按来源筛选"
        counts={COUNTS}
        disabled={disabled}
        onChange={setSelected}
        options={OPTIONS}
        selected={selected}
      />
      <pre className="rounded-lg border p-3 font-mono text-xs">
        {JSON.stringify(selected, null, 2)}
      </pre>
      <p className="text-ink-muted text-xs">
        默认全勾（触发器显示「全部来源」）；取消某项后只显示勾选集合，触发器改说「已选 N 项」。
      </p>
    </div>
  );
};

export const AllSelected: Story = {
  render: () => <Demo />,
};

export const Disabled: Story = {
  render: () => <Demo disabled />,
};
