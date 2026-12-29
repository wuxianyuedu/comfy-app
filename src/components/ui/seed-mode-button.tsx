"use client";

import { createContext, useContext, useState } from "react";
import { ChevronDown } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { isSeedMode, type SeedMode } from "~/lib/workflow/seed-mode";

/** seed 模式 —— ComfyUI `control_after_generate` 的映射。取值域是
 *  `~/lib/workflow/seed-mode` 的 `SeedMode`（唯一出处），这里只补中文标签
 *  与浮层里的两行说明（对应 Ardot「控件后行为」四选项面板）。 */
const SEED_MODES: Array<{ hint: string; label: string; value: SeedMode }> = [
  { value: "fixed", label: "固定值", hint: "数值不变" },
  { value: "increment", label: "递增值", hint: "数值+1 或切换到下一个选项" },
  { value: "decrement", label: "递减值", hint: "数值-1 或切换到上一个选项" },
  { value: "random", label: "随机值", hint: "每次运行后随机化该值" },
];

/** 四态 → 中文标签（标签的唯一出处，运行记录等只读展示也走这里，别再抄一份）。
 *  未设定（本次没落 control_after_generate）→ 「未设定」。 */
export function seedModeLabel(mode: SeedMode | undefined): string {
  return SEED_MODES.find((item) => item.value === mode)?.label ?? "未设定";
}

/** 是不是 seed 类 widget 输入？（KSampler / 自定义节点的 seed 针脚）。 */

export function isSeedLike(e: { label?: string | undefined; name: string }): boolean {
  return /seed|noise_seed/i.test(`${e.name} ${e.label ?? ""}`);
}

/** seed 模式浮层里的行内图形：纯几何、不依赖字体，用 SVG 画在 36×36 盒子里，底色与 WorkflowChipRow 的
 *  chip 一致。配色（固定=红 / 增减=绿 / 骰子=深底亮点）属类型色例外（规范 03 §3.6.1），色值即「哪一种
 *  seed 行为」的语义；取值集中在 `globals.css` 的 `--color-seed-*`，两处必须同名，缺一份定义图标会静默
 *  变成黑块 + 隐形箭头（门禁 `check-theme-colors.cjs` 的幽灵 token 判据）。 */
const SeedModeIcon = ({ value }: { value: string }) => {
  // 36x36 的 viewBox，图形约 22x22 居中。
  if (value === "fixed") {
    // 📌 图钉（圆角方帽 + 带点的斜杆）。
    return (
      <svg
        fill="none"
        height="22"
        viewBox="0 0 22 22"
        width="22"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M11 2.5L13.5 7L19 7.5L15 11.5L15.5 18L11 14.5L6.5 18L7 11.5L3 7.5L8.5 7L11 2.5Z"
          fill="var(--color-seed-fixed)"
        />
      </svg>
    );
  }
  if (value === "increment") {
    return (
      <svg
        fill="none"
        height="22"
        viewBox="0 0 22 22"
        width="22"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M11 4.5V17.5"
          stroke="var(--color-seed-step)"
          strokeLinecap="round"
          strokeWidth="2.4"
        />
        <path
          d="M6 9.5L11 4.5L16 9.5"
          stroke="var(--color-seed-step)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.4"
        />
      </svg>
    );
  }
  if (value === "decrement") {
    return (
      <svg
        fill="none"
        height="22"
        viewBox="0 0 22 22"
        width="22"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path
          d="M11 17.5V4.5"
          stroke="var(--color-seed-step)"
          strokeLinecap="round"
          strokeWidth="2.4"
        />
        <path
          d="M6 12.5L11 17.5L16 12.5"
          stroke="var(--color-seed-step)"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2.4"
        />
      </svg>
    );
  }
  // 随机（骰子）
  return (
    <svg fill="none" height="22" viewBox="0 0 22 22" width="22" xmlns="http://www.w3.org/2000/svg">
      <rect
        fill="var(--color-seed-dice-bg)"
        height="17"
        rx="3.5"
        stroke="var(--color-seed-dice-stroke)"
        strokeWidth="1.2"
        width="17"
        x="2.5"
        y="2.5"
      />
      <circle cx="7" cy="7" fill="var(--color-seed-dice-pip)" r="1.4" />
      <circle cx="15" cy="7" fill="var(--color-seed-dice-pip)" r="1.4" />
      <circle cx="11" cy="11" fill="var(--color-seed-dice-pip)" r="1.4" />
      <circle cx="7" cy="15" fill="var(--color-seed-dice-pip)" r="1.4" />
      <circle cx="15" cy="15" fill="var(--color-seed-dice-pip)" r="1.4" />
    </svg>
  );
};

/** 表单级只读信号：`DynamicWorkflowForm` 整表单禁用时注入 true，chip 自动落只读档。
 *  seed 行散在 widget / 端口两条渲染路径上，用上下文传比逐层加 `disabled` 参数少两处
 *  改动面（那两条路径所在的大函数各贴着复杂度 / 长度棘轮的存量线）。 */
export const SeedModeFormDisabledContext = createContext(false);

/** 可点击的 seed 模式 chip（画布节点 → 数值 / seed 行内联）。浮层走 `~/components/ui/popover`（规范 16
 *  §16.2.3 P2）：此前自搓 `createPortal` + fixed 定位 + 遮罩 + 滚动重定位 + Esc；节点用 absolute + transform
 *  建了层叠上下文，`z-40` 会被别的节点盖住（ISSUE #349），而 popover 本身 portal 到 body 天然满足。
 *  视口翻转（#349：seed 是表单最后一行）由 base-ui Positioner 的 `collisionAvoidance.side = 'flip'` 承担。 */
export const SeedModeButton = ({
  mode,
  onPick,
  disabled = false,
}: {
  /** 只读态：整表单禁用时（如「编辑对外参数」页签的宿主卡片）这颗 chip 仍念得出
   *  当前「控件后行为」，但不挂浮层 —— 改动入口留在「IO 预览」与实际使用。 */
  disabled?: boolean;
  mode: string | undefined;
  onPick: (m: string) => void;
}) => {
  const [open, setOpen] = useState(false);
  const formDisabled = useContext(SeedModeFormDisabledContext);
  /* 「当前模式」单一口径：没选过就**如实显示「未设定」**。显示必须与下发同一口径 ——
   * 下发侧（workflow-model-test 的四态覆盖）对未设定的处理是「不覆盖，按工作流模板
   * 自带的 control_after_generate 原样下发」。此前缺省档回退成「固定值」来换面板
   * 选中态一致，但那让 chip 承诺了一个不会下发的模式：作者看到「固定值」、请求里
   * 却是模板的 randomize，正是这份错位报出来的。面板里无选中项 = 未设定，同样一致。 */
  const currentSeedMode: SeedMode | undefined = isSeedMode(mode) ? mode : undefined;
  const current = seedModeLabel(currentSeedMode);

  if (disabled || formDisabled) {
    /* 与可点档同尺寸同底色（h-7 / border-border-strong / bg-canvas-deep），
     * 去掉箭头与浮层：禁用表单里这一格读得出、点不动。 */
    return (
      <Hint label="控件后行为 · 此界面只读，到「IO 预览」设定">
        <span className="border-border-strong bg-canvas-deep text-ink-faint text-2xs flex h-7 shrink-0 items-center rounded-md border px-2 font-medium">
          {current}
        </span>
      </Hint>
    );
  }

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Hint label="控件后行为 · CONTROL AFTER GENERATE">
        <PopoverTrigger
          render={
            <Button
              /* 高度与 `NumberField` 步进器同刻度（28px）：`h-auto` + `py-0` 时这颗
                 chip 只有 17px 高（`text-2xs` 字号 11px × 行高 1.5 + 2px 边框），
                 与左边 28px 的步进器并排就是「一高一矮」，也正是 #5665 里
                 「控件后行为那块高度偏小、文字几乎贴边」的现场 —— 字号 11px 的
                 字腔上下只剩 3px，看着像被裁掉了。`px-2` 保证左右各 8px 内边距。 */
              className="nodrag nopan border-border-strong bg-canvas-deep text-ink-soft hover:bg-canvas-deep hover:border-primary/40 hover:text-ink-bright focus-visible:border-primary/40 text-2xs h-7 shrink-0 items-center gap-1 rounded-md px-2 font-medium"
              variant="outline"
            />
          }
        >
          <span className="truncate">{current}</span>
          <ChevronDown className="opacity-70" size={8} />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align="end"
        /* 面板自身滚动：窗口再矮也不会把最后一个选项推出视口（基元负责
           `max-height` 与翻转，这里只给形态）。 */
        className="nodrag nopan border-border-strong bg-card w-70 gap-0 overflow-hidden rounded-xl border p-3 shadow-2xl shadow-black/12 dark:shadow-black/60"
        side="bottom"
        sideOffset={6}
      >
        <div className="flex flex-col gap-0.5">
          <h4 className="text-ink-bright text-xs font-semibold">
            控件后行为 <span className="text-ink-muted">· CONTROL AFTER GENERATE</span>
          </h4>
          <p className="text-ink-muted text-2xs leading-relaxed">
            seed / 类似数值 widget 点击数字弹出 4 选 1 切换面板
          </p>
        </div>
        <div className="mt-2.5 flex flex-col gap-1">
          {SEED_MODES.map((item) => {
            const selected = item.value === currentSeedMode;
            return (
              <Button
                aria-selected={selected}
                className={`nodrag nopan hover:bg-subtle flex h-auto w-full justify-start gap-2.5 rounded-lg border px-2 py-1.5 text-left ${
                  selected
                    ? "border-primary/40 bg-node-accent hover:bg-node-accent"
                    : "border-transparent"
                }`}
                key={item.value}
                onClick={() => {
                  onPick(item.value);
                  setOpen(false);
                }}
                role="option"
                variant="ghost"
              >
                <span className="bg-node-accent flex size-9 shrink-0 items-center justify-center rounded-lg">
                  <SeedModeIcon value={item.value} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-ink-bright text-xs font-semibold">{item.label}</span>
                  <span className="text-ink-muted text-2xs truncate leading-snug">{item.hint}</span>
                </span>
                <span
                  className={`size-3.5 shrink-0 rounded-full border-2 transition-colors ${
                    selected ? "border-primary bg-primary" : "border-border-strong bg-transparent"
                  }`}
                >
                  {selected && (
                    <span className="ring-card block h-full w-full rounded-full ring-2" />
                  )}
                </span>
              </Button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
};
