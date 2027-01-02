"use client";

/**
 * 应用自更新分区（规范 17 §17.2 第③层）。
 * 桌面壳内走 Tauri updater，浏览器 / dev 降级为提示；状态与动作由 controller
 * 的 `appUpdate` 承载。
 */

import { fmtBytes } from "~/lib/format-bytes";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Spinner } from "~/components/ui/spinner";

import { SettingsCard } from "~/components/ui/settings-card";
import { StatusButton } from "~/components/ui/service-status-row";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

type AppUpdateSectionController = Pick<
  ReadySettingsPageController,
  | "appUpdate"
  | "checkAppUpdate"
  | "confirmInstallWithoutRollback"
  | "dismissRollbackConfirmation"
  | "dismissRollbackWarning"
  | "installAppUpdate"
  | "relaunchApp"
>;

type AppUpdateViewState = AppUpdateSectionController["appUpdate"];
type UpdateProgressState = NonNullable<AppUpdateViewState["progress"]>;

const VersionLine = ({ view }: { view: AppUpdateViewState }) => {
  return (
    <p className="text-ink-muted mb-3 text-xs leading-relaxed">
      当前版本：
      <span className="text-ink tabular-nums">{view.currentVersion ?? "尚未读取"}</span>
      {view.currentVersion !== null && view.currentVersion !== ""
        ? ""
        : "（点「检测更新」后由本机应用信息读取）"}
    </p>
  );
};

const RollbackWarningBanner = ({
  onDismiss,
  showDismiss,
  warning,
}: {
  onDismiss: () => void;
  showDismiss: boolean;
  warning: string | null;
}) => {
  if (warning === null || warning === "") {
    return null;
  }
  return (
    <div
      className="border-warning/30 bg-warning/10 text-warning-strong mb-4 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
      role="alert"
    >
      <span className="min-w-0 flex-1">{warning}</span>
      {showDismiss && (
        <Button onClick={onDismiss} size="sm" variant="outline">
          知道了
        </Button>
      )}
    </div>
  );
};

const UpdateMessage = ({ available, message }: { available: boolean; message: string | null }) => {
  if (message === null || message === "") {
    return null;
  }
  return (
    <p
      className={`mb-4 rounded-lg border px-3 py-2 text-sm ${
        available
          ? "border-primary/40 bg-primary/5 text-primary-strong"
          : "border-border bg-surface-row text-ink/80"
      }`}
    >
      {message}
    </p>
  );
};

function progressPercent(progress: UpdateProgressState): number {
  const total = progress.total;
  if (total === undefined || total === 0) {
    return 40;
  }
  return Math.min(100, Math.round((progress.downloaded / total) * 100));
}

function progressText(progress: UpdateProgressState): string {
  const total = progress.total;
  if (total === undefined || total === 0) {
    return fmtBytes(progress.downloaded) ?? "";
  }
  return `${fmtBytes(progress.downloaded) ?? ""} / ${fmtBytes(total) ?? ""}`;
}

const DownloadProgress = ({ progress }: { progress: UpdateProgressState }) => {
  return (
    <div className="mt-4">
      <div className="border-border bg-surface-row h-2 w-full overflow-hidden rounded-full border">
        <div
          className="bg-primary h-full rounded-full transition-transform"
          style={{
            /* 用 translateX 代替 width 动画：只触发合成层、不引发重排
             * （§2.7 布局属性动画）。轨道 overflow-hidden 把右侧裁成圆角，
             * 可见左端仍是填充自身的圆角。 */
            transform: `translateX(${progressPercent(progress) - 100}%)`,
          }}
        />
      </div>
      <p className="text-ink-muted mt-1.5 text-xs">正在下载更新…（{progressText(progress)}）</p>
    </div>
  );
};

const RollbackConfirmDialog = ({
  message,
  onClose,
  onConfirm,
  open,
  warning,
}: {
  message: string | null;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
  warning: string | null;
}) => {
  return (
    <ConfirmDialog
      cancelLabel="取消"
      confirmLabel="仍要继续"
      danger
      description={
        <span>
          {warning ?? message ?? "回滚点准备失败，继续安装后将无法自动回滚到旧版本。"}
          <span className="mt-2 block">继续安装后如新版本无法启动，将没有自动回滚保护。</span>
        </span>
      }
      initialFocus="cancel"
      onClose={onClose}
      onConfirm={onConfirm}
      open={open}
      title="未记录更新回滚点，仍要继续更新？"
    />
  );
};

export const AppUpdateSection = ({ c }: { c: AppUpdateSectionController }) => {
  const view = c.appUpdate;
  return (
    <>
      <SettingsCard>
        {/* 当前版本：`currentVersion` 此前只被拼进 detail 文案，界面从未单独列出 ——
           用户想知道"我装的是哪一版"时这一屏一个字都没给。没读取过也不留空白，
           而是说清它从哪来。版本号与「能不能检测更新」是两件事，所以浏览器分支同样给。 */}
        <VersionLine view={view} />
        {view.inShell ? (
          <>
            <p className="text-ink-soft mb-4 text-xs leading-relaxed">
              检测 ComfyAPP 应用是否有新版本，需要时可下载并自动安装更新。 更新源与签名公钥由{" "}
              <code className="text-ink/80">src-tauri/tauri.conf.json</code> 的{" "}
              <code className="text-ink/80">plugins.updater</code> 配置；
              未配置更新源时「检测更新」会提示未配置。
            </p>
            <RollbackWarningBanner
              onDismiss={c.dismissRollbackWarning}
              showDismiss={!view.rollbackConfirmationOpen}
              warning={view.rollbackWarning}
            />
            <UpdateMessage available={view.available} message={view.message} />
            <div className="flex flex-wrap items-center gap-3">
              <StatusButton
                disabled={view.busy !== "idle"}
                onClick={() => {
                  void c.checkAppUpdate();
                }}
                /* 有可用更新时，「装上新版」才是主操作：检测降为次要档并改文案；
                 没有更新时检测本身才是这一屏的主动作。 */
                variant={view.available ? "ghost" : "primary-solid"}
              >
                {view.busy === "checking" ? (
                  <Spinner className="text-primary-foreground" />
                ) : view.available ? (
                  "重新检测"
                ) : (
                  "检测更新"
                )}
              </StatusButton>
              {view.available && (
                <StatusButton
                  disabled={view.busy !== "idle"}
                  onClick={() => {
                    void c.installAppUpdate();
                  }}
                  variant="primary-solid"
                >
                  {view.busy === "installing" ? (
                    <Spinner className="text-primary-foreground" />
                  ) : (
                    "下载并更新"
                  )}
                </StatusButton>
              )}
              {view.installedPendingRestart && (
                <Button
                  className="text-ink-muted hover:text-ink h-auto rounded-lg px-4 py-2 font-semibold"
                  disabled={view.busy !== "idle"}
                  onClick={() => {
                    void c.relaunchApp();
                  }}
                  variant="outline"
                >
                  重启应用
                </Button>
              )}
            </div>
            {view.busy === "installing" && view.progress && (
              <DownloadProgress progress={view.progress} />
            )}
          </>
        ) : (
          <p className="text-ink-soft text-xs leading-relaxed">
            当前运行在浏览器 / 开发模式，非桌面壳内，无法检测应用更新。 请使用打包后的桌面版。
          </p>
        )}
      </SettingsCard>
      {view.inShell && (
        <RollbackConfirmDialog
          message={view.message}
          onClose={c.dismissRollbackConfirmation}
          onConfirm={() => {
            void c.confirmInstallWithoutRollback();
          }}
          open={view.rollbackConfirmationOpen}
          warning={view.rollbackWarning}
        />
      )}
    </>
  );
};
