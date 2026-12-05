"use client";

/**
 * 应用自更新分区（规范 17 §17.2 第③层）。
 * 桌面壳内走 Tauri updater，浏览器 / dev 降级为提示；状态与动作由 controller
 * 的 `appUpdate` 承载。
 */

import { fmtBytes } from "~/lib/format-bytes";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";

import { SettingsCard } from "~/components/ui/settings-card";
import { StatusButton } from "~/components/ui/service-status-row";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

export function AppUpdateSection({
  c,
}: {
  c: Pick<
    ReadySettingsPageController,
    "appUpdate" | "checkAppUpdate" | "installAppUpdate" | "relaunchApp"
  >;
}) {
  /* 当前版本：`currentVersion` 此前只被拼进 detail 文案，界面从未单独列出 ——
     用户想知道"我装的是哪一版"时这一屏一个字都没给。没读取过也不留空白，
     而是说清它从哪来。版本号与「能不能检测更新」是两件事，所以浏览器分支同样给。 */
  const versionLine = (
    <p className="text-muted-foreground mb-3 text-xs leading-relaxed">
      当前版本：
      <span className="text-ink tabular-nums">{c.appUpdate.currentVersion ?? "尚未读取"}</span>
      {c.appUpdate.currentVersion !== null && c.appUpdate.currentVersion !== ""
        ? ""
        : "（点「检测更新」后由本机应用信息读取）"}
    </p>
  );

  return (
    <SettingsCard>
      {versionLine}
      {c.appUpdate.inShell ? (
        <>
          <p className="text-muted-foreground mb-4 text-xs leading-relaxed">
            检测 ComfyAPP 应用是否有新版本，需要时可下载并自动安装更新。 更新源与签名公钥由{" "}
            <code className="text-ink/80">src-tauri/tauri.conf.json</code> 的{" "}
            <code className="text-ink/80">plugins.updater</code> 配置；
            未配置更新源时「检测更新」会提示未配置。
          </p>
          {c.appUpdate.message !== null && c.appUpdate.message !== "" && (
            <p
              className={`mb-4 rounded-lg border px-3 py-2 text-sm ${
                c.appUpdate.available
                  ? "border-primary/40 bg-primary/5 text-primary"
                  : "border-border bg-surface-row text-ink/80"
              }`}
            >
              {c.appUpdate.message}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <StatusButton
              disabled={c.appUpdate.busy !== "idle"}
              onClick={() => {
                void c.checkAppUpdate();
              }}
              /* 有可用更新时，「装上新版」才是主操作：检测降为次要档并改文案；
                 没有更新时检测本身才是这一屏的主动作。 */
              variant={c.appUpdate.available ? "ghost" : "primary-solid"}
            >
              {c.appUpdate.busy === "checking" ? (
                <Spinner className="text-primary-foreground size-3.5" />
              ) : c.appUpdate.available ? (
                "重新检测"
              ) : (
                "检测更新"
              )}
            </StatusButton>
            {c.appUpdate.available && (
              <StatusButton
                disabled={c.appUpdate.busy !== "idle"}
                onClick={() => {
                  void c.installAppUpdate();
                }}
                variant="primary-solid"
              >
                {c.appUpdate.busy === "installing" ? (
                  <Spinner className="text-primary-foreground size-3.5" />
                ) : (
                  "下载并更新"
                )}
              </StatusButton>
            )}
            {c.appUpdate.installedPendingRestart && (
              <Button
                className="text-muted-foreground hover:text-ink h-auto rounded-lg px-4 py-2 font-semibold"
                disabled={c.appUpdate.busy !== "idle"}
                onClick={() => {
                  void c.relaunchApp();
                }}
                variant="outline"
              >
                重启应用
              </Button>
            )}
          </div>
          {c.appUpdate.busy === "installing" && c.appUpdate.progress && (
            <div className="mt-4">
              <div className="border-border bg-surface-row h-2 w-full overflow-hidden rounded-full border">
                <div
                  className="bg-primary h-full rounded-full transition-transform"
                  style={{
                    /* 用 translateX 代替 width 动画：只触发合成层、不引发重排
                     * （§2.7 布局属性动画）。轨道 overflow-hidden 把右侧裁成圆角，
                     * 可见左端仍是填充自身的圆角。 */
                    transform: `translateX(${
                      (c.appUpdate.progress.total !== undefined && c.appUpdate.progress.total !== 0
                        ? Math.min(
                            100,
                            Math.round(
                              (c.appUpdate.progress.downloaded / c.appUpdate.progress.total) * 100,
                            ),
                          )
                        : 40) - 100
                    }%)`,
                  }}
                />
              </div>
              <p className="text-muted-foreground mt-1.5 text-xs">
                正在下载更新…（
                {c.appUpdate.progress.total !== undefined && c.appUpdate.progress.total !== 0
                  ? `${fmtBytes(c.appUpdate.progress.downloaded)} / ${fmtBytes(c.appUpdate.progress.total)}`
                  : fmtBytes(c.appUpdate.progress.downloaded)}
                ）
              </p>
            </div>
          )}
        </>
      ) : (
        <p className="text-muted-foreground text-xs leading-relaxed">
          当前运行在浏览器 / 开发模式，非桌面壳内，无法检测应用更新。 请使用打包后的桌面版。
        </p>
      )}
    </SettingsCard>
  );
}
