"use client";

/**
 * 本地模型（Ollama）分区与任务温度配置（规范 17 §17.2 第③层）。
 * 视图自持两个纯交互态：温度配置展开态、任务温度输入的编辑期缓冲 —— 直接改受控值时「清空重输」会被推荐值顶回；
 * 缓冲兜住击键，blur 后丢弃、回落到「覆盖 ?? 推荐」。
 */

import { useState } from "react";
import { RotateCcw } from "lucide-react";

import { TEMPERATURE_TASKS, type ReadySettingsPageController } from "../hooks/use-settings-page";
import type { TaskType } from "~/lib/llm/types";
import { OLLAMA_DEFAULT_BASE_URL } from "~/lib/endpoints";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Hint } from "~/components/ui/hint";
import { Spinner } from "~/components/ui/spinner";
import { StepperInput } from "~/components/ui/stepper-input";
import { StatusDot } from "~/components/ui/status-dot";
import { Disclosure } from "~/components/ui/disclosure";

import {
  STATUS_ROW_CLASS,
  STATUS_TEXT_CLASS,
  StatusButton,
} from "~/components/ui/service-status-row";

import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { SelectMenu } from "~/components/ui/select-menu";
import { Toggle } from "~/components/ui/toggle";
import { Field } from "./SettingsPrimitives";
import { RuntimeLogBox } from "~/components/studio/logs/RuntimeLogBox";
import { omitKey } from "~/lib/omit-key";

type LlmLocalController = Pick<
  ReadySettingsPageController,
  | "commitLlm"
  | "drafts"
  | "ollamaLog"
  | "ollamaModels"
  | "ollamaStarting"
  | "ollamaStatus"
  | "ollamaStopping"
  | "patchLlm"
  | "saveLlm"
  | "setTaskTemperature"
  | "startOllama"
  | "stopOllama"
  | "testConnection"
  | "toggleExtraModel"
>;

/** 子分区标题：一行标题 + 一句作用范围，让用户先知道这一组改什么。 */
const GroupHeading = ({ title, description }: { description: string; title: string }) => {
  return (
    <div className="mb-3">
      <h3 className="text-ink text-sm font-semibold">{title}</h3>
      <p className="text-ink-soft mt-1 text-xs leading-relaxed">{description}</p>
    </div>
  );
};

export const LlmLocalSection = ({ c }: { c: LlmLocalController }) => {
  /* 本地 Ollama 下任务温度是主配置区，默认展开。 */
  const [showTaskTemps, setShowTaskTemps] = useState(true);
  const [taskTempEdits, setTaskTempEdits] = useState<Partial<Record<TaskType, string>>>({});
  const setTaskEdit = (task: TaskType, raw: string) => {
    setTaskTempEdits((prev) => ({ ...prev, [task]: raw }));
  };
  const clearTaskEdit = (task: TaskType) => {
    setTaskTempEdits((prev) => omitKey(prev, task));
  };

  return (
    <SettingsCard>
      <section className="border-border-subtle border-t pt-5 first:border-t-0 first:pt-0">
        <GroupHeading
          description="本机 Ollama 地址；测试成功后列出可用模型，不要求由本应用启动。"
          title="连接"
        />
        {/* Base URL 仅本地 Ollama 需要；远端的连接参数由模型条目各自携带 */}
        <Field
          label="Base URL"
          onBlur={() => {
            void c.saveLlm();
          }}
          onChange={(value) => {
            c.patchLlm({ baseUrl: value });
          }}
          placeholder={OLLAMA_DEFAULT_BASE_URL}
          value={c.drafts.llm.baseUrl}
        />
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button
            disabled={c.ollamaStatus === "checking"}
            onClick={() => {
              void c.testConnection(c.drafts.llm.baseUrl);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            {c.ollamaStatus === "checking" ? "测试中…" : "测试连接"}
          </Button>
          <span className="text-ink-fainter text-2xs">
            填好地址后点测试；成功即列出可用模型，不要求 Ollama 由本应用启动。
          </span>
        </div>
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="启动或关闭本机 Ollama，并查看最近一次启动过程与退出状态。"
          title="服务"
        />
        {/* Ollama 状态行 */}
        <div className={`${SETTINGS_ROW_CLASS} mb-4 ${STATUS_ROW_CLASS}`}>
          {c.ollamaStatus === "checking" && (
            <>
              <Spinner />
              <span className={`text-ink-muted ${STATUS_TEXT_CLASS}`}>检测 Ollama 服务…</span>
            </>
          )}
          {c.ollamaStatus === "starting" && (
            <>
              <Spinner />
              <span className={`text-ink-muted ${STATUS_TEXT_CLASS}`}>
                Ollama 启动中，正在等待服务就绪…
              </span>
            </>
          )}
          {c.ollamaStatus === "up" && (
            <>
              <StatusDot state="up" />
              <span className={`text-ink/80 ${STATUS_TEXT_CLASS}`}>
                Ollama 运行中（{c.ollamaModels.length} 个模型可用）
              </span>
              <StatusButton
                className="ml-auto"
                disabled={c.ollamaStopping}
                onClick={() => {
                  void c.stopOllama();
                }}
                /* 运行中 → 「关闭」是这一态的主行动，实心。与 ComfyUI /
                 Drizzle Studio 两条状态行同一口径。 */
                variant="primary-solid"
              >
                {c.ollamaStopping ? "关闭中…" : "关闭 Ollama"}
              </StatusButton>
            </>
          )}
          {c.ollamaStatus === "down" && (
            <>
              <StatusDot state="down" />
              <span className={`text-ink/80 ${STATUS_TEXT_CLASS}`}>Ollama 未运行</span>
              <StatusButton
                className="ml-auto"
                disabled={c.ollamaStarting}
                onClick={() => {
                  void c.startOllama();
                }}
                variant="primary-solid"
              >
                {c.ollamaStarting ? "启动中…" : "启动 Ollama"}
              </StatusButton>
            </>
          )}
        </div>

        {/* Ollama 启动日志：启动期间每秒跟随 log/services/ollama-runtime.log，
 让「启动中…」不再是黑盒（同 ComfyUI / Drizzle Studio 的用户
 可见出口）。下拉按「每次启动」切换、可全屏，见 RuntimeLogBox。 */}
        <RuntimeLogBox
          emptyHint={
            <>
              暂无日志 —— 点「启动 Ollama」后这里会实时输出拉起过程（spawn
              参数、启动输出与退出状态）；也可点「刷新」查看 最近一次运行日志。
            </>
          }
          fileName="ollama-runtime.log"
          log={c.ollamaLog}
        />
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading description="选择当前模型；多选候选后，工坊各阶段可直接切换。" title="模型" />
        {/* Model area — 探测到模型时用下拉 + 候选多选；否则退化为手填 */}
        {c.ollamaStatus === "up" && c.ollamaModels.length > 0 ? (
          <div className="mb-3">
            <FormField id="ollama-current-model" label="当前模型">
              {(a11y) => (
                <SelectMenu
                  fullWidth
                  onChange={(model: string) => {
                    void c.commitLlm({ model });
                  }}
                  options={c.ollamaModels.map((m) => m.name)}
                  value={c.drafts.llm.model}
                  {...a11y}
                />
              )}
            </FormField>
            {c.ollamaModels.length > 1 && (
              <>
                {/* 多选组：没有单一控件，标签行 + 下方候选按钮组。 */}
                <FormField className="mt-3" label="工坊候选模型（可多选）" />
                <div className="flex flex-wrap gap-2">
                  {c.ollamaModels.map((model) => {
                    const checked =
                      model.name === c.drafts.llm.model ||
                      c.drafts.llm.localCandidates.includes(model.name);
                    return (
                      <Hint
                        key={model.name}
                        label={
                          model.name === c.drafts.llm.model
                            ? "当前模型（始终可用）"
                            : "勾选后工坊各阶段可直接切换"
                        }
                      >
                        <Toggle
                          className="h-auto rounded-lg border px-2.5 py-1 text-xs"
                          onPressedChange={() => {
                            void c.toggleExtraModel(model.name);
                          }}
                          pressed={checked}
                          size="sm"
                        >
                          {checked ? "✓" : ""}
                          {model.name}
                        </Toggle>
                      </Hint>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <Field
              label="模型"
              onBlur={() => {
                void c.saveLlm();
              }}
              onChange={(value) => {
                c.patchLlm({ model: value });
              }}
              placeholder="请填写要使用的模型名，如 qwen3:14b"
              value={c.drafts.llm.model}
            />
            <p className="text-ink-fainter text-2xs mb-3">
              手填模型名未经校验；先点「测试连接」列出可用模型，避免填错后保存成不可用配置。
            </p>
          </>
        )}
      </section>

      <section className="border-border-subtle mt-5 border-t pt-5">
        <GroupHeading
          description="全局默认温度与最大 Token；需要时可按任务类型单独覆盖。"
          title="温度"
        />
        <div className="mb-4 grid grid-cols-2 gap-3">
          <Field
            label="全局默认温度"
            onBlur={() => {
              void c.saveLlm();
            }}
            onChange={(value) => {
              c.patchLlm({ temperature: Number(value) || 0 });
            }}
            value={String(c.drafts.llm.temperature)}
          />
          <Field
            label="最大 Token"
            onBlur={() => {
              void c.saveLlm();
            }}
            onChange={(value) => {
              c.patchLlm({ maxTokens: Number(value) || 0 });
            }}
            value={String(c.drafts.llm.maxTokens)}
          />
        </div>

        {/* 按任务类型配置温度 —— 远端调用同样按这套推荐默认取温度，
 但不在此暴露配置项 */}
        {/* 分组只用一条分隔线（#5909）：卡片已有外框，再套一层描边 + 内距就是
          「卡片套卡片」；内里的行靠 `bg-surface-row` 自己分层。 */}
        <div className="border-border-subtle mb-4 border-t pt-4">
          {/* 折叠开关 + 面板：`▸/▾` 与`aria-expanded` 都由基元给
 （规范 16 §16.2.4.13）。基元默认 marker 在标题**左侧**，这里标题
 在左、marker 在右 —— 用`flex-row-reverse` 把 marker 换到右侧，
 标题自身以`flex-1` 撑开，于是两端对齐的观感不变。 */}
          <Disclosure
            className="text-ink/80 hover:text-ink mb-3 flex-row-reverse items-center justify-between text-sm font-medium"
            marker="caret"
            onOpenChange={setShowTaskTemps}
            open={showTaskTemps}
            panelClassName="flex-col gap-3"
            trigger={
              <span className="flex-1 text-left">
                按任务类型配置温度
                <span className="text-ink-soft text-2xs ml-2 font-normal">
                  未覆盖的任务按推荐默认生效
                </span>
              </span>
            }
          >
            <div className="flex flex-col gap-3">
              {TEMPERATURE_TASKS.map(([key, meta]) => {
                const override = c.drafts.llm.temperatureByTask?.[key];
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
                const isOverridden = override !== undefined && override !== null;
                const shown =
                  taskTempEdits[key] ?? String(isOverridden ? override : meta.defaultTemperature);
                return (
                  <div className={`${SETTINGS_ROW_CLASS} flex items-center gap-3`} key={key}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-ink text-sm font-medium">{meta.label}</span>
                        {isOverridden ? (
                          <Badge size="pill-sm" tone="primary">
                            已覆盖
                          </Badge>
                        ) : (
                          <Badge size="pill-sm" tone="success">
                            推荐
                          </Badge>
                        )}
                      </div>
                      <p className="text-ink-soft text-2xs">
                        {meta.desc}（推荐 {meta.hint}）
                      </p>
                    </div>
                    {isOverridden && (
                      <Hint accessibleName label="恢复推荐默认">
                        <Button
                          className="text-ink-muted dark:text-ink dark:bg-ink/25 dark:border-ink/40 text-2xs rounded px-1.5"
                          onClick={() => {
                            clearTaskEdit(key);
                            c.setTaskTemperature(key, "");
                          }}
                          size="xs"
                          variant="outline"
                        >
                          <RotateCcw aria-hidden className="size-4" />
                        </Button>
                      </Hint>
                    )}
                    {/* 箭头悬浮框内、悬停浮现（ISSUE #3495）：原生 number spinner 的
                      浅色按钮底压在字段上，这里换自绘步进。 */}
                    <StepperInput
                      ariaLabel={meta.label}
                      className="w-24"
                      inputClassName="border-border bg-surface-2 text-ink focus-visible:border-primary h-auto rounded-lg py-1.5 pl-2 text-right text-sm"
                      max={2}
                      min={0}
                      onCommit={() => {
                        clearTaskEdit(key);
                        void c.saveLlm();
                      }}
                      onValueChange={(next) => {
                        setTaskEdit(key, next);
                        c.setTaskTemperature(key, next);
                      }}
                      step={0.05}
                      value={shown}
                    />
                  </div>
                );
              })}
            </div>
          </Disclosure>
        </div>
      </section>
    </SettingsCard>
  );
};
