"use client";

/**
 * 退出与后台服务分区（规范 17 §17.2 第③层）。
 * 桌面壳退出时的整树强杀策略由壳决定；这里只暴露「拉起时」后台服务是否脱离
 * 进程树的偏好。纯展示：读写都经 controller。
 */

import { SettingsCard } from "~/components/ui/settings-card";
import { Badge } from "~/components/ui/badge";
import { Checkbox } from "~/components/ui/checkbox";
import { FieldLabel } from "~/components/ui/field";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

export const ExitSection = ({ c }: { c: ReadySettingsPageController }) => {
  return (
    <SettingsCard>
      {/* 同样只留「答案在别处拿不到的那句」：时机口径。开关的语义由每一条自己
          的说明文字讲（它们才是用户真正在选的东西）。 */}
      <p className="text-ink-soft mb-4 text-xs">
        这些开关是
        <strong className="text-ink/80">拉起的时刻</strong>
        决定的（退出时壳会对整棵进程树强杀，被强杀的进程没有清理机会），因此改动后
        <strong className="text-ink/80">下一次拉起才生效</strong>。
        对当前已经运行的实例不生效；要立即按新设置退出，请先停止该服务，或重启应用使它按新设置拉起。
      </p>
      <div className="mb-4">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={c.drafts.settings.exitKillComfyui}
            id="exit-kill-comfyui"
            onCheckedChange={(next) => {
              void c.commitPrefs({
                exitKillComfyui: next === true,
              });
            }}
          />
          <FieldLabel className="text-ink/80 text-sm" htmlFor="exit-kill-comfyui">
            关闭应用时连带关闭 ComfyUI
          </FieldLabel>
        </div>
        <p className="text-ink-soft mt-1.5 text-xs">
          默认不勾选：ComfyUI 脱离进程树保活，退出应用后继续运行，下次 打开直接复用；勾选：ComfyUI
          由本应用拉起并挂在应用进程内，应用
          退出时一并关闭。仅对本应用拉起的实例生效；手动在其他终端/窗口 启动的 ComfyUI
          不受此开关影响。
        </p>
      </div>
      <div className="mb-4">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={c.drafts.settings.exitKillOllama}
            id="exit-kill-ollama"
            onCheckedChange={(next) => {
              void c.commitPrefs({
                exitKillOllama: next === true,
              });
            }}
          />
          <FieldLabel className="text-ink/80 text-sm" htmlFor="exit-kill-ollama">
            关闭应用时连带关闭 Ollama
          </FieldLabel>
        </div>
        <p className="text-ink-soft mt-1.5 text-xs">
          语义同上。取消勾选后 Ollama 保活，重启应用可继续复用已加载的 模型。仅对本应用拉起的 serve
          进程生效；Ollama 注册为系统服务 或你手动启动的不受此开关影响。
        </p>
      </div>
      <div className="mb-4">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={c.drafts.settings.closeKeepTray}
            id="close-keep-tray"
            onCheckedChange={(next) => {
              void c.commitPrefs({
                closeKeepTray: next === true,
              });
            }}
          />
          <FieldLabel className="text-ink/80 text-sm" htmlFor="close-keep-tray">
            关闭窗口后保留后台运行（托盘图标保留）
          </FieldLabel>
        </div>
        <p className="text-ink-soft mt-1.5 text-xs">
          默认不勾选：点关闭即退出应用，后台服务按上面的开关处理，托盘 / 任务栏图标在退出
          清理完成后消失（清理最多 12 秒，期间图标会残留）。勾选：点关闭只是把主窗口收到
          托盘，应用与 ComfyUI 等后台服务继续运行，托盘图标常驻；从托盘「打开主界面」
          恢复窗口，托盘菜单「退出」才真正退出并清理。两种方式下，只要有任务正在运行或排队，
          无论是点关闭还是托盘「退出」，都会先弹出确认框问一句，不会直接退出。
        </p>
      </div>
      <div className="mb-4 flex items-start gap-2">
        <Badge className="mt-0.5 shrink-0" size="xs" tone="neutral">
          说明
        </Badge>
        <div>
          <p className="text-ink/80 mb-1 text-sm font-medium">关于 Drizzle Studio</p>
          <p className="text-ink-soft text-xs">
            数据库（SQLite）由 better-sqlite3 内嵌进应用进程，没有独立
            进程可「关」——应用退出即随之关闭，无需、也无法单独保活。 此项仅作说明，不提供开关。
          </p>
        </div>
      </div>
    </SettingsCard>
  );
};
