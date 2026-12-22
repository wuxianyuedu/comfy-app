"use client";

import { PackageSearch } from "lucide-react";

import { LogExportActionButton } from "./LogExportActionButton";
import { useLogPanel } from "./LogProvider";

/**
 * 「打包诊断」按钮：本次运行 + 最近几次历史打成 zip，落盘在 `POST /api/logs/diagnostics`
 * （桌面壳里浏览器下载不保证落盘）。与 `SaveExportButton` 不可互换：那个存面板当前筛选的行，
 * 这个带走诊断整份现场（`run.json`、崩溃残留、comfyui 原始回执）。回执 / 失败标记与那枚
 * 共用同一份实现（`LogExportActionButton`）。
 */
export const DiagnosticsButton = () => {
  const saveDiagnostics = useLogPanel((state) => state.saveDiagnostics);

  return (
    <LogExportActionButton
      ariaLabel="打包诊断现场到本地文件"
      failedLabel="打包失败"
      hint="打包本次运行与最近几次的历史日志（含 run.json 环境信息）到 log/exports/"
      icon={<PackageSearch size={16} />}
      onRun={saveDiagnostics}
      savedVerb="已打包"
    />
  );
};
