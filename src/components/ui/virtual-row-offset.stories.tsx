import type { Meta, StoryObj } from "@storybook/nextjs-vite";

import { virtualRowOffset } from "~/components/ui/virtual-row-offset";

const CASES: ReadonlyArray<{ label: string; note: string; scrollMargin: number; start: number }> = [
  {
    label: "首行（start = scrollMargin）",
    scrollMargin: 120,
    start: 120,
    note: "落在容器原点 0 —— 列表容器本身已在滚动容器内 120px 处，不能再加一次",
  },
  {
    label: "第二行（start = scrollMargin + 行高 + gap）",
    scrollMargin: 120,
    start: 342,
    note: "只保留相对首行的 222px，整列不整体下移",
  },
  {
    label: "列表容器在滚动原点（scrollMargin = 0）",
    scrollMargin: 0,
    start: 42,
    note: "没有二次计入时原样返回",
  },
];

const OffsetDemo = () => {
  return (
    <div className="flex w-184 flex-col gap-4">
      <div className="bg-canvas flex flex-col gap-3 rounded-xl border p-4 font-mono text-xs">
        {CASES.map((item) => (
          <div className="flex flex-col gap-1" key={item.label}>
            <span className="text-ink-bright">
              virtualRowOffset({item.start}, {item.scrollMargin}) ={" "}
              <span className="text-primary-strong font-bold">
                {virtualRowOffset(item.start, item.scrollMargin)}
              </span>
            </span>
            <span className="text-ink-muted">{item.label}</span>
            <span className="text-ink-faint">{item.note}</span>
          </div>
        ))}
      </div>
      <p className="text-ink-muted text-xs">
        真形态见 <code>QueueRowVirtualList</code> / <code>HistoryVirtualCardGrid</code> /{" "}
        <code>ProjectOutputs</code> 三处虚拟列表；调用点一律走这一个函数，别再写
        <code> translateY(vi.start)</code>。
      </p>
    </div>
  );
};

/** `virtualRowOffset()` 是虚拟列表行容器内落点的唯一换算处（#5414），对外面就是
 * 「给定 virtualizer 的 start 与列表容器自身的 scrollMargin，行该 translateY 多少」。
 * 它是「删掉 JSX 还能跑」的纯派生函数（规范 17 §17.2 第①层），判据在
 * `tests/virtual-list-scroll-margin.test.ts`；本 story 把三组真实读数摊开，说明
 * 为什么首行落在 0、以及为什么不能再把 scrollMargin 加一次。
 *
 * 背景：`@tanstack/virtual-core` 的 `VirtualItem.start` 含 scrollMargin，而绝对定位
 * 行的容器本身已位于滚动容器内 offsetTop 处。直接写 `translateY(start)` 会让整列
 * 再下移一次（历史页日期分组下方空出约 100px）；`getTotalSize()` 却又减掉了它，
 * 两处口径相反。队列 / 历史 / 项目产出三处共用这一个换算。 */
const meta = {
  title: "UI/VirtualRowOffset",
  component: OffsetDemo,
  render: () => <OffsetDemo />,
} satisfies Meta<typeof OffsetDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

/** 默认档：三组真实读数（首行 / 后续行 / 无 scrollMargin）。 */
export const Default: Story = {};
