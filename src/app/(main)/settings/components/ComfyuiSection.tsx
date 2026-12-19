"use client";

/**
 * 创作后端（ComfyUI）分区（规范 17 §17.2 第③层）—— 只配置路径。
 * 自 ISSUE #1900 起启动/关闭/打开与启动日志整块搬去侧栏「ComfyUI」页（`~/components/studio/comfyui`），
 * 本分区不再持运行态：controller 只给配置草稿与两份只读派生（安装形态 / 桌面实例存储目录）。
 */

import { ArrowRight } from "lucide-react";

import { emitAppEvent } from "~/lib/app-events";
import { Checkbox } from "~/components/ui/checkbox";
import { Button } from "~/components/ui/button";

import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { Field } from "./SettingsPrimitives";
import { FieldLabel } from "~/components/ui/field";
import { ComfyuiStoragePaths } from "./ComfyuiStoragePaths";
import { CpuLimitPicker } from "./CpuLimitPicker";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

/** 安装形态 → 设置页徽标文案。 */
const INSTANCE_KIND_LABEL: Record<"desktop" | "portable" | "venv" | "unknown", string> = {
  desktop: "桌面版（ComfyUI Desktop）",
  portable: "便携版",
  venv: "venv",
  unknown: "未知安装",
};

/** 子分区标题：一行标题 + 一句作用范围，让用户先知道这一组改什么。 */
const GroupHeading = ({ title, description }: { description: string; title: string }) => {
  return (
    <div className="mb-3">
      <h3 className="text-ink text-sm font-semibold">{title}</h3>
      <p className="text-ink-soft mt-1 text-xs leading-relaxed">{description}</p>
    </div>
  );
};

export const ComfyuiSection = ({ c }: { c: ReadySettingsPageController }) => {
  /* ComfyUI 安装形态（fs-only 的 comfyInstance，供路径徽标 + 是否隐藏端口/启动参数）。
   * 刻意不取自 comfyStatus：那份要等秒级运行态探测，徽标与输入框显隐会被一起拖着走。 */
  const instanceType = c.comfyInstance?.instanceType ?? null;
  const desktopManaged = c.comfyInstance?.desktopManaged === true;

  /* 路径填了无效内容时的行内提示（ISSUE #4138）：判据是**已保存**路径的 fs 结论
   * （comfyInstance 是它的函数，失焦保存即 refetch 重判）。「填了但判不出形态」
   * 按 pathExists 分两种说法——目录不存在去查盘符与目录名；目录在但不是
   * ComfyUI 安装，对照下面那句安装形态说明自查。 */
  const instance = c.comfyInstance;
  const pathInvalidHint =
    instance?.pathConfigured === true && instance.instanceType === null
      ? instance.pathExists
        ? "ComfyUI 路径无效：这里不是有效的 ComfyUI 安装（需要含 main.py 的源码根，或含 ComfyUI/ 子目录的桌面版实例根）。"
        : "ComfyUI 路径无效：磁盘上找不到这个目录，请检查盘符与目录名。"
      : null;

  /* comfy-cli 解释器的行内提示（ISSUE #4164，与 #4138 同形）：判据是**已保存**
   * 路径的 fs 结论（comfyInstance.interpreter，失焦保存即 refetch 重判）。
   * 留空是合法语义（退回默认落点）——只有「填了但文件不存在」才提示。 */
  const interpreter = c.comfyInstance?.interpreter ?? null;
  const interpreterInvalidHint =
    interpreter?.configured === true && interpreter.exists === false
      ? "comfy-cli 解释器无效：磁盘上找不到这个文件，请检查盘符与路径。"
      : null;

  return (
    <SettingsCard>
      <section className="border-border-subtle border-t pt-5 first:border-t-0 first:pt-0">
        <GroupHeading
          description="ComfyUI 安装在哪、用哪个 Python 解释器；自动识别失败时在这里手工指定。"
          title="安装路径"
        />
        <Field
          error={pathInvalidHint}
          label="ComfyUI 路径（源码根或桌面版实例根）"
          onBlur={() => {
            void c.savePrefs();
          }}
          onChange={(value) => {
            c.patchSettings({ comfyuiPath: value });
          }}
          placeholder="例如 D:\\ComfyUI 或 D:\\Comfy-Desktop\\ComfyUI-Installs\\ComfyUI2"
          value={c.drafts.settings.comfyuiPath}
        />
        <p className="text-ink-soft -mt-2 mb-3 text-xs">
          桌面版（ComfyUI Desktop）请直接配置实例根目录（含 ComfyUI/ 子目录与
          standalone-env/），便携版配置含 main.py 的源码根。自动识别 python_embeded / standalone-env
          / .venv 解释器，多个环境并存时优先选用装了依赖（torch）的那个。
          {c.comfyInstance?.pathConfigured === true && instanceType !== null
            ? "已配置——这里只管路径；启动 / 关闭与启动日志在侧栏「ComfyUI」页。"
            : "未配置——ComfyUI 未运行时任务会失败，侧栏「ComfyUI」页也启动不了它。"}
        </p>
        <Field
          error={interpreterInvalidHint}
          label="comfy-cli 解释器（Python 绝对路径）"
          onBlur={() => {
            void c.savePrefs();
          }}
          onChange={(value) => {
            c.patchSettings({ comfyCliPython: value });
          }}
          placeholder="例如 D:\\tools\\python-venv\\comfy-cli\\Scripts\\python.exe"
          value={c.drafts.settings.comfyCliPython}
        />
        <p className="text-ink-soft -mt-2 mb-3 text-xs">
          任务是通过 comfy-cli 提交给 ComfyUI 的，需要一个装好 comfy-cli 的 Python
          解释器。桌面版不随包 Python：请自备后把解释器的绝对路径填在这里；留空则退回 项目目录下的
          python-venv/comfy-cli（开发检出的默认落点）。
          {c.drafts.settings.comfyCliPython.trim()
            ? interpreterInvalidHint
              ? "已配置——但这个解释器文件不存在，执行链会失败。"
              : "已配置——执行链会用这个解释器。"
            : "未配置——开发检出里若已有 python-venv/comfy-cli 可留空，桌面版任务会失败。"}
        </p>
        {instanceType && (
          <div className="-mt-2 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-ink-muted">安装形态</span>
            <span
              className={`text-2xs inline-flex items-center rounded-full px-2 py-0.5 font-medium ${
                desktopManaged ? "bg-primary/15 text-primary-strong" : "bg-subtle text-ink/70"
              }`}
            >
              {INSTANCE_KIND_LABEL[instanceType]}
            </span>
            {desktopManaged && (
              <span className="text-ink-soft">
                端口与启动参数由 Comfy Desktop 实例元数据决定，无需在此配置。
              </span>
            )}
          </div>
        )}
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="端口、启动参数与出图负载的 CPU 档位；桌面版实例会隐藏由它托管的端口与启动参数。"
          title="运行偏好"
        />
        {!desktopManaged && (
          <>
            <Field
              label="ComfyUI 端口"
              onBlur={() => {
                void c.savePrefs();
              }}
              onChange={(value) => {
                c.patchSettings({
                  comfyuiPort: Math.max(0, Number(value) || 0),
                });
              }}
              placeholder={`留空使用默认 ${c.comfyDefaultPort}`}
              value={c.drafts.settings.comfyuiPort > 0 ? String(c.drafts.settings.comfyuiPort) : ""}
            />
            <p className="text-ink-soft -mt-2 mb-3 text-xs">
              填了别的端口，启动时会自动传 --port。这里填的是默认端口：实例已经 由别的方式（Comfy
              Desktop、你自己的终端）跑起来时，应用会直接按
              实例进程实际监听的端口连——端口不一致也不需要改这里。
            </p>
            <Field
              label="ComfyUI 启动参数（可选）"
              onBlur={() => {
                void c.savePrefs();
              }}
              onChange={(value) => {
                c.patchSettings({ comfyuiExtraArgs: value });
              }}
              placeholder="例如 --input-directory D:\\ComfyUI-Shared\\input"
              value={c.drafts.settings.comfyuiExtraArgs}
            />
          </>
        )}
        {/* CPU 档位（ISSUE #1959）：出图是可长跑的后台负载，占满机器时用户在
          同一个窗口里的编辑器 / 浏览器 / 画布拖拽都在抢核。三档语义与「用
          什么系统手段实现」见 `~/lib/comfyui/cpu-limit`；这里只让人选。
          放在端口 / 启动参数之后、自动启动之前 —— 它是运行偏好，不是安装配置。 */}
        <CpuLimitPicker c={c} />
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="代码成片的生产渲染由 Blender 完成；桌包不随包 Blender，请自备后在下方指路径。"
          title="代码成片（Blender）"
        />
        <Field
          label="Blender 可执行文件（绝对路径）"
          onBlur={() => {
            void c.savePrefs();
          }}
          onChange={(value) => {
            c.patchSettings({ blenderPath: value });
          }}
          placeholder="例如 D:\Program Files\Blender Foundation\Blender 5.3\blender.exe"
          value={c.drafts.settings.blenderPath ?? ""}
        />
        <p className="text-ink-soft -mt-2 mb-3 text-xs">
          渲染器要求 Blender 主版本 ≥ 5（引擎按 5.x 的合成器与 AOV API 写成）。留空则读环境变量
          COMFYAPP_BLENDER；两处都没有时，「代码成片」的逐镜渲染会返回可执行指引，不会静默失败。
        </p>
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="提交任务时是否自动拉起 ComfyUI，以及本地文件工作流是否自动同步。"
          title="自动行为"
        />
        <div className="mb-4 flex items-center gap-2">
          <Checkbox
            checked={c.drafts.settings.comfyuiAutoStart}
            id="comfyui-autostart"
            onCheckedChange={(next) => {
              void c.commitPrefs({ comfyuiAutoStart: next === true });
            }}
          />
          <FieldLabel className="text-ink/80 text-sm" htmlFor="comfyui-autostart">
            提交任务时 ComfyUI 未运行则自动启动
          </FieldLabel>
        </div>
        <div className="mb-4 flex items-center gap-2">
          <Checkbox
            checked={c.drafts.settings.autoSyncLocalWorkflow}
            id="auto-sync-local-workflow"
            onCheckedChange={(next) => {
              void c.commitPrefs({ autoSyncLocalWorkflow: next === true });
            }}
          />
          <FieldLabel className="text-ink/80 text-sm" htmlFor="auto-sync-local-workflow">
            查看本地文件工作流时自动同步最新内容
          </FieldLabel>
        </div>
        <p className="text-ink-soft -mt-2 mb-4 text-xs">
          关（默认）：进详情只提示「磁盘文件有更新」，需回工作流库点「同步」按钮才更新，
          更新前内容不会变。开：进详情即把磁盘最新内容同步回库（相当于自动点一次「同步」）。
          仅对「绑定到本地文件」的工作流生效。
        </p>
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="实例目录只读；启动、关闭与日志在侧栏「ComfyUI」页。"
          title="只读诊断与出口"
        />
        {/* 实例目录：只有桌面实例有「实例根 + 共享目录」这套布局可读（服务端对
          其它形态返回 null）。只读，不提供编辑 —— 改目录属于 ComfyUI Desktop
          自己的配置面，写回那边的文件会与本应用下次启动用的参数打架。 */}
        {desktopManaged && (
          <div className="mb-4">
            <ComfyuiStoragePaths storage={c.comfyStorage} />
          </div>
        )}
        {/* 运行态与启动日志**不在这里**了：这一段此前是一整块「状态圆点 + 四颗
          按钮 + 日志框」，它让「改路径」这件小事要穿过一屏运行操作。现在这里只
          留一句指路 —— 它不是装饰，是这一分区撤掉四个动作之后**必须**给的出口
          （用户按老位置找「启动 ComfyUI」时会先看到这句，而不是以为功能没了）。 */}
        <div className={`${SETTINGS_ROW_CLASS} mb-4`}>
          <p className="text-ink-muted text-xs leading-relaxed">
            路径配好并保存之后，到侧栏的「ComfyUI」页启动它 —— 那里有运行状态、启动 /
            关闭、打开查看，以及每一次启动的日志。
          </p>
          <Button
            className="border-border text-ink-muted hover:text-ink mt-2 gap-1 rounded-lg px-2.5"
            onClick={() => {
              emitAppEvent("workspace:navigate", { view: "comfyui" });
            }}
            size="xs"
            variant="outline"
          >
            去启动与查看日志
            <ArrowRight aria-hidden data-icon="inline-end" size={16} />
          </Button>
        </div>
      </section>
    </SettingsCard>
  );
};
