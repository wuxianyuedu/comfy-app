"use client";

/**
 * 设置页纯展示视图（规范 17 §17.2 第③层）：只做「外壳 + 分区正文 + 提示条」，自身不持业务状态。
 * 外壳同时挂载全部分区在同一根滚动条里（ISSUE #1722），故分区用一份 `Record<Section, ReactNode>`
 * 映射而非条件渲染 —— 漏项在 `tsc` 就红。外壳的 `section` 只剩「导航高亮」用途，不再决定渲染。
 */

import { useMemo } from "react";

import { SettingsShell } from "~/components/settings/SettingsShell";
import { APP_VIEWPORT_HEIGHT_CLASS } from "~/components/studio/shell/ViewContainer";
import { Button } from "~/components/ui/button";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import type { Section, ReadySettingsPageController } from "./hooks/use-settings-page";

import { AgentCommandSection } from "./components/AgentCommandSection";
import { AppUpdateSection } from "./components/AppUpdateSection";
import { BackupSection } from "./components/BackupSection";
import { AppearanceSection } from "./components/AppearanceSection";
import { ComfyuiSection } from "./components/ComfyuiSection";
import { DatabaseSection } from "./components/DatabaseSection";
import { DataLocationSection } from "./components/DataLocationSection";
import { ExitSection } from "./components/ExitSection";
import { LogCategorySection } from "./components/LogCategorySection";
import { ObjectInfoCacheSection } from "./components/ObjectInfoCacheSection";
import { LlmLocalSection } from "./components/LlmLocalSection";
import { LlmRemoteSection } from "./components/LlmRemoteSection";
import { SidebarTabSection } from "./components/SidebarTabSection";
import { SizePresetSection } from "./components/SizePresetSection";
import { UpdateCheckSection } from "./components/UpdateCheckSection";
import { TrashSection } from "./components/TrashSection";

export const SettingsPageView = ({
  c,
  className = APP_VIEWPORT_HEIGHT_CLASS,
  title,
}: {
  c: ReadySettingsPageController;
  /** 自定义根容器 class（overlay 模式传 h-full 等覆盖高度）。 */
  className?: string;
  /** 屏级可见标题；页签（或顶栏）已在说屏名时不传（ISSUE #1872，见外壳文档）。 */
  title?: string;
}) => {
  /* 分区正文：**每个分区一项，全都在**（外壳铺在同一根滚动条里）。分区组件的
   * props 全是 `c`（或 `c` + 弹窗状态），所以这里只是一张「分区 → 组件」的表。 */
  const sections = useMemo(
    () =>
      ({
        appearance: <AppearanceSection c={c} />,
        /* 界面页签的行为（ISSUE #3623 / #3798）：切走保留 / 切走即关，按项配置；
           清单含设置与「UI 控件总览」这类不进侧栏的界面。它自己取数（配置面只有
           这一处读），故不吃 `c`。 */
        sidebar: <SidebarTabSection />,
        appUpdate: (
          <>
            <AppUpdateSection c={c} />
            {/* 本地更新检测（纯前端偏好：不写入后端设置，存 localStorage）——
                它讲的是「改完要不要重启」，那是**应用更新**的事，原先挂在「外观」下
                （ISSUE #3547）。 */}
            <UpdateCheckSection />
          </>
        ),
        llmLocal: <LlmLocalSection c={c} />,
        llmRemote: <LlmRemoteSection c={c} />,
        comfyui: <ComfyuiSection c={c} />,
        database: <DatabaseSection c={c} />,
        backup: <BackupSection c={c} />,
        dataLocation: <DataLocationSection />,
        sizePresets: <SizePresetSection />,
        exit: <ExitSection c={c} />,
        /* AI 指挥入口：自取数（仅读浏览器 origin，不挂 TRPCProvider），不进主 hook。 */
        agent: <AgentCommandSection />,
        logs: <LogCategorySection />,
        /* object_info 缓存查看：自取数，不进主 hook（首屏不额外发查询）。 */
        objectInfoCache: <ObjectInfoCacheSection />,
        /* 项目回收站：自取数（状态 / 恢复 / 清理），配额三格在设置草稿里改完即时落库。 */
        trash: <TrashSection page={c} />,
      }) satisfies Record<Section, React.ReactNode>,
    [c],
  );

  /* 分区标题行右侧的存放位置徽标（ISSUE #3724）：卡片自身没有标题可挂的
   * （整节一张无标题卡），徽标上移到大标题（`.u-title-stage`）行右侧，
   * 不再为一张图标独占卡片头的一行。卡片自带标题的（备份 / 本地更新检测 /
   * 远程模型）仍挂在卡片标题行。 */
  const sectionTitleExtra = useMemo(
    () =>
      ({
        appearance: <DataLocationBadge id="appearance" />,
        comfyui: <DataLocationBadge id="app-settings" />,
        llmLocal: <DataLocationBadge id="llm-config" />,
        llmRemote: <DataLocationBadge id="remote-model" />,
        logs: <DataLocationBadge id="log-categories" />,
        sidebar: (
          <span className="flex items-center gap-1.5">
            <DataLocationBadge id="sidebar-tab-local" />
            <DataLocationBadge id="sidebar-tab-project" />
          </span>
        ),
      }) satisfies Partial<Record<Section, React.ReactNode>>,
    [],
  );

  return (
    <SettingsShell
      className={className}
      onSelect={c.setSection}
      section={c.section}
      {...(title === undefined ? {} : { title })}
      banner={
        <>
          {c.flash && (
            <div
              className={`mb-4 rounded-lg border px-4 py-2 text-sm ${
                c.flash.kind === "ok"
                  ? "border-success/30 bg-success/10 text-success-strong"
                  : "border-destructive/30 bg-destructive/10 text-danger-strong"
              }`}
            >
              {c.flash.text}
            </div>
          )}

          {/* 保存失败：常驻一档（#6114）——不再塞进 3.5s 自动消失的 flash。 */}
          {c.saveError !== null && (
            <Alert className="mb-4 flex items-start gap-3 px-4 py-2 text-sm" variant="danger">
              <div className="min-w-0 flex-1">
                <AlertTitle>保存失败</AlertTitle>
                <AlertDescription className="text-sm wrap-break-word">
                  {c.saveError}
                </AlertDescription>
              </div>
              <AlertAction className="static flex shrink-0 gap-1.5">
                <Button onClick={c.retrySave} size="xs" variant="outline">
                  重试保存
                </Button>
                <Button onClick={c.dismissSaveError} size="xs" variant="ghost">
                  关闭
                </Button>
              </AlertAction>
            </Alert>
          )}

          {/* 读取失败但界面可用（有兜底草稿）：非阻塞提示条 + 重试出口。
              整页错误视图只留给「连兜底都没有」的场景——应用服务刚重启时把整个
              设置页换成错误页，对用户没有任何好处（ISSUE #360）。 */}
          {c.serveState && (
            <Alert className="mb-4 flex items-start gap-3 px-4 py-2 text-sm" variant="warning">
              <AlertDescription className="min-w-0 flex-1 text-sm wrap-break-word">
                本次未能读取最新配置，界面显示的是上一次成功读取的内容：
                {c.serveState.errorText}
              </AlertDescription>
              <AlertAction className="static shrink-0">
                <Button
                  className="border-warning/40 hover:bg-warning/15 shrink-0 rounded text-xs"
                  onClick={c.retry}
                  size="xs"
                  variant="outline"
                >
                  重新读取
                </Button>
              </AlertAction>
            </Alert>
          )}

          {/* 设置文件损坏：不静默回退默认，明确说出原因与坏文件副本。 */}
          {c.settingsCorruptNotice && (
            <Alert className="mb-4 flex items-start gap-3 px-4 py-2 text-sm" variant="danger">
              <AlertDescription className="min-w-0 flex-1 text-sm wrap-break-word">
                设置文件 data/app-settings.json 损坏：{c.settingsCorruptNotice.reason}。
                {c.settingsCorruptNotice.backupFile
                  ? `原件已另存为 ${c.settingsCorruptNotice.backupFile}。`
                  : ""}
                当前使用上次有效设置；重新保存会写回一份完整文件。
              </AlertDescription>
            </Alert>
          )}
        </>
      }
      jumpSection={c.pendingJump}
      onJumpApplied={c.ackJumpSection}
      sections={sections}
      sectionTitleExtra={sectionTitleExtra}
    />
  );
};
