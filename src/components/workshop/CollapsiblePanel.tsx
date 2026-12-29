"use client";

// ── 可折叠卡片壳（测试模型页日志 / 运行记录 / 进度等区块共用，#6608）────────
// 卡片外观与「测试模型」其它面板一致（白底细边 + 轻投影），但整行标题是一个
// 折叠开关：图标 + 名称 + 右侧弱化提示 + chevron，点一下收起 / 摊开正文。
// 折叠一律走全库唯一实现 `~/components/ui/disclosure`（base-ui Collapsible，
// `hiddenUntilFound` 让页内查找命中折叠内容时自动展开），这里不另写布尔 state。
// 展开 / 折叠状态按 `storageKey` 落 localStorage、下次进来照旧 —— 与运行记录
// 落盘同一套地基（`~/lib/browser-storage`：SSR / 隐私模式 / 配额满静默降级为
// 仅当次会话）。默认展开，不改变「打开就看到内容」的现状。

import { useCallback, useState } from "react";
import type { ReactNode } from "react";

import { Disclosure } from "~/components/ui/disclosure";
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { cn } from "~/lib/utils";

/** 记住某个区块的展开 / 折叠：初值读存储（坏数据 / 没存过回落 `defaultOpen`），
 *  切换即写穿。SSR 首帧读不到 → 用 `defaultOpen`，与既有持久化面板同一口径。 */
function usePersistedDisclosure(storageKey: string, defaultOpen: boolean) {
  const [open, setOpen] = useState<boolean>(() =>
    readStorageJson<boolean>(storageKey, defaultOpen, (raw) => {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === "boolean" ? parsed : defaultOpen;
    }),
  );
  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      writeStorageJson(storageKey, next);
    },
    [storageKey],
  );
  return { onOpenChange, open };
}

export type CollapsiblePanelProps = {
  children: ReactNode;
  /** 卡片外壳的附加 class。 */
  className?: string;
  /** 打在卡片 `<section>` 上的 `data-testid`（供测试锚定整块，含标题行提示）。 */
  dataTestId?: string;
  /** 缺省展开态（没存过选择时用它）。默认 `true`＝展开。 */
  defaultOpen?: boolean;
  /** 标题右侧的弱化提示（计数 / 状态一句话）；折叠时仍可见。 */
  hint?: string | undefined;
  /** 标题左侧图标（沿用 `lucide` 线性图标，取 primary 色）。 */
  icon?: ReactNode;
  /** 正文面板的附加 class。 */
  panelClassName?: string;
  /** 卡片 `<section>` 的 ARIA 角色（如进度区用 `status` 播报变化）。 */
  role?: "status";
  /** localStorage 键：记住这块的展开 / 折叠。 */
  storageKey: string;
  title: string;
};

/** 一张可折叠的卡片：标题行整行是折叠开关，正文随开合显示 / 收起（状态持久化）。 */
export const CollapsiblePanel = ({
  children,
  className,
  dataTestId,
  defaultOpen = true,
  hint,
  icon,
  panelClassName,
  role,
  storageKey,
  title,
}: CollapsiblePanelProps) => {
  const { onOpenChange, open } = usePersistedDisclosure(storageKey, defaultOpen);
  return (
    <section
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-sm",
        className,
      )}
      data-testid={dataTestId}
      role={role}
    >
      <Disclosure
        marker="chevron"
        onOpenChange={onOpenChange}
        open={open}
        panelClassName={cn("mt-3 flex flex-col gap-3", panelClassName)}
        rootClassName="flex flex-col"
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {icon !== undefined && (
              <span className="text-primary-strong [&_svg]:size-3.5">{icon}</span>
            )}
            <span className="text-sm font-semibold">{title}</span>
            {hint !== undefined && hint !== "" && (
              <span className="text-2xs text-ink-muted ml-auto min-w-0 truncate font-normal">
                {hint}
              </span>
            )}
          </span>
        }
      >
        {children}
      </Disclosure>
    </section>
  );
};
