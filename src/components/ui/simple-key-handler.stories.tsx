import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { isRecord } from "~/lib/is-record";

/**
 * 它不是组件，而是「在非输入框元素上按某个键就做一件事」的属性包：`<div role="tab" tabIndex={0} {...simpleKeyHandler(["Space", "Enter"], fn)} />`。
 * 元素没有可见外观，主角是下方回显：先点方块拿焦点再按键。两档：`ignoreRepeat` 缺省为真（按住只触发一次）；关掉后按住会连续触发。
 */
const meta = {
  title: "UI/SimpleKeyHandler",
  /* `component` 是可选的，这里刻意不给：属性包不是组件，连上去只会让人以为它有
     props 面板 —— 画出形态的是 `Demo` 里那个 `role` 元素，Args 也由它接。 */
  args: {
    /* SAFETY: 类型断言已复核 */
    keys: ["Space", "Enter"] as ReadonlyArray<string>,
  },
} satisfies Meta<SimpleKeyHandlerProps>;

export default meta;

type SimpleKeyHandlerProps = {
  ignoreRepeat?: boolean | undefined;
  keys: ReadonlyArray<string>;
  preventDefault?: boolean | undefined;
};

/** 无 `component` 的 meta 上，`StoryObj<typeof meta>` 把渲染入参收窄成 `{}`；
 *  这里按运行时形状逐项校验后再交给 `Demo`，非法/缺省值给安全缺省。 */
function isStringArray(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function demoPropsFromArgs(value: unknown): SimpleKeyHandlerProps {
  if (!isRecord(value)) {
    return { keys: [] };
  }
  return {
    keys: isStringArray(value["keys"]) ? value["keys"] : [],
    ignoreRepeat: typeof value["ignoreRepeat"] === "boolean" ? value["ignoreRepeat"] : undefined,
    preventDefault:
      typeof value["preventDefault"] === "boolean" ? value["preventDefault"] : undefined,
  };
}

type Story = StoryObj<typeof meta>;

/** 把回显做进 render：交互结果在画布上直接看得见。 */
const Demo = ({ keys, ignoreRepeat, preventDefault }: SimpleKeyHandlerProps) => {
  const [log, setLog] = useState("（还没按键）");
  const hit = useState(0);
  return (
    <div className="flex flex-col items-start gap-2">
      <div
        className="border-border bg-subtle focus-visible:border-ring rounded-md border border-dashed px-4 py-3 text-xs"
        data-slot="key-target"
        role="button"
        tabIndex={0}
        {...simpleKeyHandler(
          keys,
          (event) => {
            hit[1]((n) => n + 1);
            setLog(`key = ${event.key}`);
          },
          { ignoreRepeat, preventDefault },
        )}
      >
        点我拿到焦点，然后按键（认：{keys.join(" / ")}）
      </div>
      <div className="text-ink-muted text-xs">
        回显：{log}（第 {hit[0]} 次）
      </div>
    </div>
  );
};

export const Default: Story = {
  render: (args) => <Demo {...demoPropsFromArgs(args)} />,
};

/* 下面几张各自覆写 `keys`，所以类型上把它**声明成可选** —— 故事层要的是
   「哪些 args 允许缺省」，而渲染函数里那一个（`Demo`）要的是「我必须收到什么」，
   两者不是同一个问题。 */
type LooseStory = StoryObj<Meta<SimpleKeyHandlerProps>>;

/** 只认一个键（`normalizeKeyName` 让 `"Space"` 与 `" "` 走同一条判据）。 */
export const SingleKey: LooseStory = {
  args: { keys: ["Enter"] },
  render: (args) => <Demo {...args} />,
};

/** 关掉 `ignoreRepeat`：按住不放会**连续**触发（与默认那一档对比着看）。 */
export const AllowRepeat: LooseStory = {
  args: { keys: ["Space"], ignoreRepeat: false },
  render: (args) => <Demo {...args} />,
};

/** 关掉 `preventDefault`：只观察不拦截（例如 Tab 要留给浏览器走焦点）。 */
export const ObserveOnly: LooseStory = {
  args: { keys: ["Tab"], preventDefault: false },
  render: (args) => <Demo {...args} />,
};
