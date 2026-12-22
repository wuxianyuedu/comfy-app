"use client";

/**
 * 「落盘到 log/exports/ 并回执路径」的两枚按钮的共同实现（规范 §12.12 / 硬规则 20）。
 *
 * `DiagnosticsButton`（打包整份诊断现场）与 `SaveExportButton`（存当前筛选的日志）此前
 * 是两份几乎逐行相同的组件 —— 逐行重合 73.5%：同一套「成功回执与失败标记同生共死」
 * （`useFlashLatch`）、同一份 `ok ? relativePath : null` 判据、同一套 `已保存 <路径>` /
 * `保存失败` 标记都被抄了两遍。改一处漏一处就是两枚按钮对同一件事给出不同读数。
 *
 * 两枚按钮**真正的差异只有四样**（图标 / 悬停提示 / 动作 / 文案），全部经 props 注入；
 * 本件不做任何 IO、不碰 store（那两样留在各个入口里，`useLogPanel` 的 selector 不搬运）。
 */
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { useFlashLatch } from "~/components/ui/use-flash-state";
import type { SavedLogExport } from "~/lib/log/log-file-client";

/** 「已落盘」回执的停留时长：8s。比默认长得多 —— 它要给出一个**路径**，
 *  用户得看清并可能抄下来，而路径比「已复制」三个字长得多。 */
export const LOG_SAVED_FLASH_MS = 8000;

/* 「未亮起」的空载荷：模块级常量，身份稳定（见 `useFlashLatch`）。 */
const EMPTY_SAVED: { failed: boolean; savedPath: string | null } = {
  savedPath: null,
  failed: false,
};

export type LogExportActionButtonProps = {
  /** 按钮的可访问名（icon-only 按钮必须给）。 */
  ariaLabel: string;
  /** 失败标记的文案（「保存失败」/「打包失败」）。 */
  failedLabel: string;
  /** 悬停提示文案（说明这次落盘的是什么、落到哪）。 */
  hint: string;
  /** 图标（落点唯一：`lucide-react` 的图标元素）。 */
  icon: ReactNode;
  /** 真正落盘的动作；返回值与 `SavedLogExport` 同形（`ok` + `relativePath`）。 */
  onRun: () => Promise<SavedLogExport>;
  /** 成功回执的前缀（「已保存」/「已打包」）。 */
  savedVerb: string;
};

export const LogExportActionButton = ({
  ariaLabel,
  failedLabel,
  hint,
  icon,
  onRun,
  savedVerb,
}: LogExportActionButtonProps) => {
  /* 成功回执与失败标记必须**同生共死**：两个独立定时器在时长一改就会漂移，
   * 留下自相矛盾的画面（见 `useFlashLatch`）。 */
  const saved = useFlashLatch(LOG_SAVED_FLASH_MS, EMPTY_SAVED);
  const { savedPath, failed } = saved.value;

  const run = () => {
    void onRun().then((result) => {
      /* 判据与取值同一处落地：`ok` 与路径都由 `relativePath` 的有无决定，
       * 不用非空断言把「同一件事」说两遍（§18 的空值口径）。 */
      const relativePath = result.ok ? (result.relativePath ?? null) : null;
      saved.flash({
        savedPath: relativePath,
        failed: relativePath === null || relativePath === "",
      });
    });
  };

  return (
    <span className="flex items-center gap-1">
      <Hint label={hint}>
        <Button
          aria-label={ariaLabel}
          className={`hover:bg-subtle hover:text-ink rounded-md ${
            failed ? "text-danger-strong" : "text-ink-muted"
          }`}
          onClick={run}
          size="icon"
          variant="ghost"
        >
          {icon}
        </Button>
      </Hint>
      {/* 路径就是这次落盘的「回执」：没有它，用户只能自己去猜文件在哪。 */}
      {savedPath !== null && savedPath !== "" && (
        <Hint label={savedPath}>
          <span className="text-ink-fainter text-2xs max-w-56 truncate">
            {savedVerb} {savedPath}
          </span>
        </Hint>
      )}
      {failed && <span className="text-danger-strong text-2xs">{failedLabel}</span>}
    </span>
  );
};
