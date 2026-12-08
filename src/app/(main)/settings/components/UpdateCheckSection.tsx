"use client";

/**
 * 本地更新检测分区（规范 17 §17.2 第③层）。桌面壳下源码热更归 dev server，只有
 * 「改完须重启才生效」的文件（Rust / tauri.conf.json / splash / .env / pnpm 配置）在运行期检测；
 * 结果由 `update-check-store` 承载，视图只自持「本次手动检测的提示文案」。
 */

import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { useUpdateCheckStore } from "~/components/update-check/update-check-store";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Spinner } from "~/components/ui/spinner";

import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { FieldLabel } from "~/components/ui/field";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";

export function UpdateCheckSection() {
  const updateCheckEnabled = useUpdateCheckStore((s) => s.enabled);
  const checked = useUpdateCheckStore((s) => s.checked);
  const dirty = useUpdateCheckStore((s) => s.dirty);
  const checking = useUpdateCheckStore((s) => s.checking);
  const [manualStatus, setManualStatus] = useState<string | null>(null);
  const handleManualCheck = async () => {
    setManualStatus(null);
    const impl = useUpdateCheckStore.getState().manualImpl;
    if (!impl) {
      setManualStatus("检测服务未注册：当前可能是开发模式，或桌面壳未启动；请在桌面壳内重试。");
      return;
    }
    const ran = await impl();
    if (!ran) {
      setManualStatus("检测服务尚未建立基线或请求失败；稍后重试一次。");
      return;
    }
    /* 成功结果由 store 的 checked / dirty 表达；这里不再另存一份，避免它
     * 长期盖住「已关闭运行期检测」等状态（#6116）。 */
  };

  /* 三态 + 关开关一档（#6116）：没查过 ≠ 查过且没问题。 */
  const status = updateCheckEnabled
    ? (manualStatus ??
      (checking
        ? "检测中…"
        : checked
          ? dirty
            ? "存在需重启的改动"
            : "未检测到需重启的改动"
          : "尚未检测"))
    : "已关闭运行期检测";

  return (
    <SettingsCard title="本地更新检测" titleExtra={<DataLocationBadge id="update-check" />}>
      <p className="text-muted-foreground mb-4 text-xs leading-relaxed">
        桌面壳开着时，本地源码由 dev server 自动热更（无需提示）。仅当
        <strong className="text-ink/80">改完当前窗口不生效、得重启</strong>
        的文件（Rust 源码 / tauri.conf.json / splash.html —— 需重编壳； .env / pnpm 配置 /
        package.json —— 需重启应用）在运行期被改动时， 应用内 toast 提示。按 Ctrl+Shift+U
        可随时手动检测一次。
      </p>
      <div className="mb-3 flex items-center gap-2">
        <Checkbox
          checked={updateCheckEnabled}
          id="local-update-check-enabled"
          onCheckedChange={(next) => {
            useUpdateCheckStore.getState().setEnabled(next === true);
          }}
        />
        <FieldLabel className="text-ink/80 text-sm" htmlFor="local-update-check-enabled">
          开启运行期「本地更新需重启」检测
        </FieldLabel>
      </div>
      <div className={`${SETTINGS_ROW_CLASS} mb-3 flex flex-wrap items-center gap-3 text-sm`}>
        <Button
          className="text-primary-strong items-center gap-1.5 px-1 font-medium"
          disabled={checking}
          onClick={() => {
            void handleManualCheck();
          }}
          size="sm"
          variant="link"
        >
          {checking ? <Spinner /> : <RefreshCw data-icon="inline-start" size={20} />}
          立即检测本地更新
        </Button>
        <span className="text-muted-foreground text-xs">{status}</span>
      </div>
    </SettingsCard>
  );
}
