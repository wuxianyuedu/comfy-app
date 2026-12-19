import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { Button } from "~/components/ui/button";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";

const FilePickerDemo = ({ accept, multiple }: { accept?: string; multiple?: boolean }) => {
  const [picked, setPicked] = useState<Array<string>>([]);
  const picker = useFilePicker({
    onPick: (file, files) => {
      setPicked(multiple === true ? [...files].map((f) => f.name) : [file.name]);
    },
    accept,
    multiple,
  });
  return (
    <div className="flex w-120 flex-col gap-3">
      <div className="flex items-center gap-2">
        <Button onClick={picker.open} variant="outline">
          选择文件
        </Button>
        {/* 隐藏 input 挂在树里，ref 转发由出口负责 —— 调用处不用管。 */}
        <FilePicker {...picker.inputProps} />
      </div>
      <p className="text-ink-muted text-sm">
        {picked.length === 0 ? "还没选" : `选了：${picked.join(" / ")}`}
      </p>
    </div>
  );
};

/** `useFilePicker` 是「隐藏 `<input type="file">` + 谁来点它」的唯一出口（视图层用它；`FilePicker` 那个组件是它的实现细节）。
 * 它收的是全库 9 个文件里各写一份的三件事：① `click()` 在 ref 未挂上时是静默空操作（界面「点了没反应」，既没反馈也不知道该查什么），出口把 ref 转发与 `open()` 收成一对；② 选完没复位 `event.target.value` —— 用户第二次选同一文件不触发 `change`（浏览器只在取值变化时派发，看起来像上传坏了），出口内置复位；③ 同一文件里两个隐藏 input + 两个 ref + 两个 `click()` 的样板重复。
 * 隐藏 input 用 `<FilePicker {...picker.inputProps} />` 挂在 JSX 里，不能在条件分支里：`FilePicker` 是模块级组件、身份恒定，重渲染只更新 props、不卸载重挂（#3692）—— 重挂会打断正在进行的系统文件对话框，也会让重挂窗口里的选择事件落在脱离 DOM 的旧节点上。
 * `open` 也身份稳定（`useCallback`），可以放进 `onClick` 甚至依赖数组。
 * ⚠️ Storybook 里点开会真的弹出系统文件对话框（浏览器行为）；选完后画布上会显示「选了什么」，这就是「同一文件选两次仍然有反应」那条的现场。 */
const meta = {
  title: "UI/FilePicker",
  // 出口是 hook，Meta 的 `component` 必须是能渲染的东西 → 用装饰器组件承载。
  component: FilePickerDemo,
  render: (args) => <FilePickerDemo {...args} />,
} satisfies Meta<typeof FilePickerDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 单选 + `accept` 过滤：系统对话框只列图片。 */
export const SingleImage: Story = {
  args: { accept: "image/*" },
};

/** 多选：`multiple` 时对话框允许多选，画布上把名字都列出来。 */
export const Multiple: Story = {
  args: { accept: "image/*,video/*", multiple: true },
};

/** 不做类型过滤：`accept` 不给时系统对话框什么都列 —— 导入 `.json` /
 *  `.safetensors` 这类工作流包时就是这个形态。
 *
 * 这条同时是**「同一文件选两次」那条修复**的现场：连续选两个同名文件，
 * 第二次也应该照常触发（出口内置了 `event.target.value` 复位）。 */
export const NoAcceptFilter: Story = {
  render: () => <FilePickerDemo />,
};
