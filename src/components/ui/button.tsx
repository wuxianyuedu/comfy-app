/* ui-customized: 覆盖前先看 docs/standards/16 §16.8（本文件在 shadcn 官方版之上有改动）
 *
 * ⚠️ `className` 必须留在 `cva({ …, className })` 的**最后一个实参**（`cn()` 按顺序合并，
 * 同组时后写的赢 ⇒ 调用处那一档才压得过基元的 `text-sm` / `px-2.5`）。顺序被改成
 * `cn(className, buttonVariants(…))` 时，视图层几十处覆盖整片失效，而它**不报错**——
 * 判据 `scripts/gates/check-cn-lost-classes.cjs` 守着这一格（规范 16 §16.2.3.3）。 */
import Link from "next/link";
import type { ComponentProps } from "react";
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "~/lib/utils";

/* 危险软底档的唯一一份类串（#6108）：`danger` 是语义名，`destructive` 是
 * shadcn 沿用的旧名、保留为**别名**（不立刻删，避免一次炸掉全部调用点）。
 * 两者同串 ⇒ 换档位时不会只改到一半。 */
const DANGER_SOFT =
  "bg-destructive/10 text-danger-strong hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary-hover dark:bg-primary-600 dark:hover:bg-primary-hover",
        outline:
          "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        /* legacy 别名（#6108）：与 `danger` 同一份实现，新代码用 `danger`。 */
        destructive: DANGER_SOFT,
        /* 语义色变体（ISSUE #672 / 规范 16 §16.2.4）：软底（tinted）形态 —— 实心色当按钮底会盖住层级关系，视图里 400 处手写按钮绝大多数正是软底徽标按钮。
           变体名取语义角色不取色名（`danger` 而非 `red`），换品牌色调用处不用改（§3.6.2）；文字档走 -strong token，同一色相当浅底文字对比度不足。 */
        primary:
          "bg-primary-500/15 text-primary-strong hover:bg-primary-500/25 focus-visible:border-primary-500/40 focus-visible:ring-primary-500/20",
        danger: DANGER_SOFT,
        success:
          "bg-success/10 text-success-strong hover:bg-success/20 focus-visible:border-success/40 focus-visible:ring-success/20",
        warning:
          "bg-warning/10 text-warning-strong hover:bg-warning/20 focus-visible:border-warning/40 focus-visible:ring-warning/20",
        info: "bg-info/10 text-info-strong hover:bg-info/20 focus-visible:border-info/40 focus-visible:ring-info/20",
        /* 实心档：视图里的「主行动按钮」还有 `bg-<色>-500/90 text-white`，不属于软底形态，故各出一支 -solid。
           P1 第一批只出品牌/危险/成功（实测仅这三色有实心用法）；设置页批次补 `warning-solid`（「继续等待视频生成」实心琥珀，兼「进行中」与「需用户动手」两种语义，软底不足以表达）。 */
        "primary-solid":
          "bg-primary-500 text-primary-foreground hover:bg-primary-600 focus-visible:border-primary-600 focus-visible:ring-primary-500/40 dark:bg-primary-600 dark:hover:bg-primary-hover",
        "danger-solid":
          "bg-destructive text-primary-foreground hover:bg-[color-mix(in_oklch,var(--color-destructive),black_10%)] focus-visible:border-destructive focus-visible:ring-destructive/30",
        "success-solid":
          "bg-success text-on-success hover:bg-[color-mix(in_oklch,var(--color-success),black_10%)] focus-visible:border-success focus-visible:ring-success/30",
        "warning-solid":
          "bg-warning-strong text-primary-foreground hover:bg-[color-mix(in_oklch,var(--color-warning-strong),black_10%)] focus-visible:border-warning-strong focus-visible:ring-warning/30",
        link: "text-primary-strong underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

const Button = ({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) => {
  return (
    <ButtonPrimitive
      className={cn(buttonVariants({ variant, size, className }))}
      data-slot="button"
      {...props}
    />
  );
};

type ButtonLinkProps = ComponentProps<typeof Link> & VariantProps<typeof buttonVariants>;

/**
 * ButtonLink — 渲染为 next/link 的按钮（shadcn base-ui Button 无 asChild，
 * 故单独封装）。与 Button 共用 variant/size。
 */
const ButtonLink = ({
  className,
  variant = "default",
  size = "default",
  href,
  ...props
}: ButtonLinkProps) => {
  return (
    <Link className={cn(buttonVariants({ variant, size, className }))} href={href} {...props} />
  );
};

export { Button, ButtonLink, buttonVariants };
