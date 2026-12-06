"use client";

/**
 * 工作区界面的页签行为分区（ISSUE #3623 / #3798）：每个界面点开后是**切走保留**
 * （常驻，切走仍留着）还是**切走即关**（切走就关、不留页签），按项配置、落在 JSON 里。
 *
 * 清单取 `configurableTabViews()`（首页与未上线的占位项除外的**全局视图**），不只侧栏那几项：
 * 设置与 UI 控件总览虽然入口在顶栏菜单 / 命令面板，切走关不关同样是用户该能配的
 * 事 —— 否则那两屏永远由代码写死，「设置里配了、界面却不认」就是两处各说各话。
 * 占位项打不开，给它一行开关没有意义，故不进这份清单。
 *
 * 保存口径与「模式契约」同一套：本机覆盖**改一格即存**（落 `data/`，开发版与
 * 正式包都能用；ISSUE #3948 去掉了「保存」那一步：配好就落盘，改完没点就切走
 * 不该等于白改）。项目默认那份入库 JSON 运行期只读不写（ISSUE #5001）。
 *
 * 纯展示：只消费 `useSidebarTabSection` 那个控制器（逻辑层），自身不碰 tRPC。
 */

import { Button } from "~/components/ui/button";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import { Skeleton } from "~/components/ui/skeleton";
import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { configurableTabViews } from "~/components/studio/NavItems";
import { useLaunchTimingsEntryHydrate } from "~/components/studio/logs/use-launch-timings-entry";
import {
  LAUNCH_TIMINGS_ENTRY_LABEL,
  useLaunchTimingsEntryStore,
} from "~/components/studio/logs/launch-timings-entry-store";
import {
  SIDEBAR_TAB_MODE_LABEL,
  sidebarTabModeOf,
  type SidebarTabMode,
} from "~/lib/shell/sidebar-tab-behavior";

import { useSidebarTabSection } from "../hooks/use-sidebar-tab-section";

/** 两档行为各自意味着什么（每行只说一遍，不逐项复述）。 */
const MODE_HINT: Record<SidebarTabMode, string> = {
  independent: "点开后占一个页签，切到别处它仍留着（切回来接着用）。",
  shared: "点开后切到别处它就关掉，不在页签条上留位置。",
};

/** 配置面里没有这一项时的兜底：项目默认为每个全局视图都写了档位，缺项按「常驻」处理。 */
const FALLBACK_MODE: SidebarTabMode = "independent";

export function SidebarTabSection() {
  const c = useSidebarTabSection();
  const items = configurableTabViews();
  /* 启动耗时入口落点（ISSUE #5420）：本机偏好，与页签行为同住这一节。
     挂载后从 localStorage 恢复（水合安全，见 use-launch-timings-entry）。 */
  useLaunchTimingsEntryHydrate();
  const timingsPlacement = useLaunchTimingsEntryStore((s) => s.placement);
  const setTimingsPlacement = useLaunchTimingsEntryStore((s) => s.setPlacement);
  /* draft 未到货前不能拿兜底值冒充「已保存」；读失败则给可重试出口。 */
  const pending = c.draft === null && c.loadError === null;

  return (
    <>
      <SettingsCard>
        <p className="text-muted-foreground mb-4 text-xs leading-relaxed">
          每个界面点开后是
          <strong className="text-ink/80">切走保留</strong>
          （切走后仍占一个页签）还是
          <strong className="text-ink/80">切走即关</strong>
          （切走就关、不在页签条上留位置），按项配置 —— 侧栏里的各项，以及从顶栏菜单、
          命令面板打开的「设置」「UI 控件总览」都在这份清单里。改动即时生效 —— 已经在开的
          页签按新规则在下次切换时生效。
        </p>
        {pending ? (
          <div aria-live="polite" className="flex flex-col gap-1" role="status">
            <span className="text-muted-foreground mb-1 text-xs">正在读取页签配置…</span>
            {Array.from({ length: 6 }, (_unused, index) => (
              <div
                className={`${SETTINGS_ROW_CLASS} flex items-start justify-between gap-4`}
                key={index}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="h-8 w-36 shrink-0 rounded-lg" />
              </div>
            ))}
          </div>
        ) : c.loadError !== null && c.draft === null ? (
          <div
            className="border-warning/30 bg-warning/10 text-warning-strong flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs"
            role="alert"
          >
            <span className="min-w-0 flex-1">读取页签配置失败：{c.loadError}</span>
            <Button onClick={c.reload} size="sm" variant="outline">
              重试
            </Button>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {items.map((item) => {
              const mode =
                c.draft === null
                  ? FALLBACK_MODE
                  : (sidebarTabModeOf(item.id, c.draft) ?? FALLBACK_MODE);
              return (
                <li
                  className={`${SETTINGS_ROW_CLASS} flex items-start justify-between gap-4`}
                  key={item.id}
                >
                  <div className="min-w-0">
                    <div className="text-ink/90 text-sm font-medium">{item.label}</div>
                    <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                      {MODE_HINT[mode]}
                    </p>
                  </div>
                  <ModeChoice
                    label={item.label}
                    onChange={(next) => {
                      c.setMode(item.id, next);
                    }}
                    value={mode}
                  />
                </li>
              );
            })}
          </ul>
        )}

        {c.status && (
          <p className="bg-success/10 text-success-strong mt-3 rounded-lg px-3 py-2 text-xs">
            {c.status}
          </p>
        )}

        {/* 本机覆盖是「改一格即存」（ISSUE #3948）：配好就落 `data/`，不再有
          「保存」那一步（改完没点就切走 = 白改，与「尺寸配置表」那一族口径不一）。 */}
        {c.customized && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              disabled={c.resetBusy}
              onClick={() => {
                void c.resetToDefault();
              }}
              variant="outline"
            >
              {c.resetBusy ? "还原中…" : "还原默认"}
            </Button>
          </div>
        )}
      </SettingsCard>

      {/* 启动耗时入口落点（ISSUE #5420）：本机偏好、改一格即存，走 localStorage，
          与页签配置的保存通道不同 —— 单独一张卡，不混进上面的逐项清单。 */}
      <SettingsCard
        className="mt-4"
        description="只存在本机，不随页签配置还原。"
        title="启动耗时入口"
      >
        <div className={`${SETTINGS_ROW_CLASS} flex items-start justify-between gap-4`}>
          <div className="min-w-0">
            <div className="text-ink/90 text-sm font-medium">入口位置</div>
            <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
              时间线面板的入口放哪：收进右上角应用菜单，或在侧边栏常驻一项。
            </p>
          </div>
          <Choice
            ariaLabel="启动耗时入口落点"
            labels={LAUNCH_TIMINGS_ENTRY_LABEL}
            onChange={setTimingsPlacement}
            value={timingsPlacement}
            values={["menu", "sidebar"]}
          />
        </div>
      </SettingsCard>
    </>
  );
}

/* 两档药丸单选（方向键契约由 `RadioGroup` 基元下发）。页签行为与「启动耗时入口」
 * 两处共用这一份：显式传 `values` / `labels`，不靠默认值与类型断言（§05 禁断言）。
 * `ariaLabel` 由调用方给 —— 两档所在行的语义不同，不能都叫「的页签行为」。 */
function Choice<T extends string>({
  ariaLabel,
  labels,
  onChange,
  values,
  value,
}: {
  ariaLabel: string;
  labels: Record<T, string>;
  onChange: (mode: T) => void;
  value: T;
  values: readonly T[];
}) {
  return (
    <RadioGroup
      aria-label={ariaLabel}
      /* `w-auto` 是必须的：基元自带 `w-full`，而这一行左边是文字、右边是两颗药丸 ——
         不把它收成内容宽，整行会被药丸占满、左侧文字被压成一字宽的竖列（实测截图）。 */
      className="flex w-auto shrink-0 gap-1"
      onValueChange={(raw) => {
        /* 基元的 `onValueChange` 出参是 `any`：先落 `unknown`，再按传入值域收窄。 */
        const v: unknown = raw;
        const hit = values.find((candidate) => candidate === v);
        if (hit !== undefined) {
          onChange(hit);
        }
      }}
      value={value}
    >
      {values.map((mode) => (
        <RadioGroupItem
          key={mode}
          nativeButton
          render={
            <Button
              className="data-checked:border-primary data-checked:bg-primary-soft data-checked:text-primary-strong data-checked:hover:border-primary data-checked:hover:bg-primary-soft data-checked:hover:text-primary-strong data-unchecked:border-border data-unchecked:bg-surface-row data-unchecked:text-muted-foreground data-unchecked:hover:border-border-strong data-unchecked:hover:text-ink aspect-auto! size-auto! rounded-lg border px-3 py-1.5 text-xs **:data-[slot=radio-group-indicator]:hidden"
              size="sm"
              variant="ghost"
            />
          }
          value={mode}
        >
          {labels[mode]}
        </RadioGroupItem>
      ))}
    </RadioGroup>
  );
}

/** 页签行为的两档单选（值域固定为 `SidebarTabMode`）。 */
function ModeChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  onChange: (mode: SidebarTabMode) => void;
  value: SidebarTabMode;
}) {
  return (
    <Choice
      ariaLabel={`${label}的页签行为`}
      labels={SIDEBAR_TAB_MODE_LABEL}
      onChange={onChange}
      value={value}
      values={["independent", "shared"]}
    />
  );
}
