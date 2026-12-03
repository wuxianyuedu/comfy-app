"use client";

// ── 正式包首次使用引导（#5862）────────────────────────────────────────
// 目标：从「刚装好」走到「能生成第一张图」，把前置配置与入口摆成一条路径。
// 只读 useOnboarding 的状态；跳过不拦人，完成后本地持久化，不重复打扰。

import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, ExternalLink, RefreshCcw, Sparkles } from "lucide-react";

import { emitAppEvent } from "~/lib/app-events";
import { writeStorageItem } from "~/lib/browser-storage";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "~/components/ui/dialog";
import { StatusDot } from "~/components/ui/status-dot";
import { cn } from "~/lib/utils";

import {
  ONBOARDING_STORAGE_KEY,
  useOnboarding,
  type OnboardingStatus,
} from "./hooks/use-onboarding";

type StepId = "welcome" | "comfyui" | "models" | "workflows" | "done";

const STEPS: ReadonlyArray<{ id: StepId; label: string }> = [
  { id: "welcome", label: "开始" },
  { id: "comfyui", label: "创作后端" },
  { id: "models", label: "模型" },
  { id: "workflows", label: "工作流" },
  { id: "done", label: "完成" },
];

function StepStatus({ status }: { status: OnboardingStatus }) {
  return (
    <div className="border-border bg-subtle/40 mb-4 flex flex-col gap-2 rounded-xl border p-3 text-xs">
      <div className="flex items-center gap-2">
        <StatusDot state={status.comfyRunning ? "up" : status.comfyConfigured ? "idle" : "down"} />
        <span className="text-ink-soft">ComfyUI</span>
        <span className="ml-auto">
          <Badge size="pill-md" tone={status.comfyRunning ? "success" : "warning"}>
            {status.comfyRunning ? "运行中" : status.comfyConfigured ? "已配置，未运行" : "未配置"}
          </Badge>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Sparkles aria-hidden className="text-ink-fainter size-3.5" />
        <span className="text-ink-soft">模型</span>
        <span className="text-ink-faint text-2xs ml-auto">
          {status.modelCount > 0 ? `已配置 ${String(status.modelCount)} 个` : "未配置（可选）"}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <CheckCircle2 aria-hidden className="text-ink-fainter size-3.5" />
        <span className="text-ink-soft">工作流</span>
        <span className="text-ink-faint text-2xs ml-auto">
          {status.workflowCount > 0 ? `${String(status.workflowCount)} 个可用` : "还没有可用工作流"}
        </span>
      </div>
    </div>
  );
}

export function OnboardingWizard({
  onClose,
  onNewProject,
  open,
}: {
  onClose: () => void;
  onNewProject: () => void;
  open: boolean;
}) {
  const { loading, refresh, status } = useOnboarding();
  const [step, setStep] = useState<StepId>("welcome");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (open) {
      // oxlint-disable-next-line react/set-state-in-effect -- 每次打开回到第一步（#5862）
      setStep("welcome");
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const index = STEPS.findIndex((item) => item.id === step);
  const finish = () => {
    writeStorageItem(ONBOARDING_STORAGE_KEY, "done");
    onClose();
  };
  const goConfigure = (view: string, section?: string) => {
    emitAppEvent("workspace:navigate", section === undefined ? { view } : { section, view });
    onClose();
  };
  const refreshAll = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };
  const next = () => {
    const target = STEPS[index + 1];
    if (target !== undefined) {
      setStep(target.id);
    }
  };
  const prev = () => {
    const target = STEPS[index - 1];
    if (target !== undefined) {
      setStep(target.id);
    }
  };

  return (
    <Dialog
      onOpenChange={(value) => {
        if (!value) {
          onClose();
        }
      }}
      open
    >
      <DialogContent className="max-w-xl">
        <DialogTitle>开始使用 Comfy App</DialogTitle>
        <DialogDescription>
          用三分钟把「能出图」需要的配置过一遍；都可以稍后再说，不影响先看看界面。
        </DialogDescription>

        <div aria-label="引导步骤" className="mb-4 flex flex-wrap gap-1.5" role="list">
          {STEPS.map((item, itemIndex) => (
            <span
              aria-current={item.id === step ? "step" : undefined}
              className={cn(
                "text-2xs rounded-full px-2 py-0.5",
                item.id === step
                  ? "bg-selection-tone text-primary-strong font-semibold"
                  : "text-ink-fainter bg-subtle",
              )}
              key={item.id}
              role="listitem"
            >
              {itemIndex + 1}. {item.label}
            </span>
          ))}
        </div>

        {step === "welcome" ? (
          <div className="flex flex-col gap-3">
            <StepStatus status={status} />
            <p className="text-ink-muted text-sm leading-relaxed">
              本应用在本机生成图片 / 视频，需要两样东西：
            </p>
            <ol className="text-ink-muted flex list-decimal flex-col gap-1 pl-5 text-sm leading-relaxed">
              <li>
                <strong>ComfyUI</strong>：创作后端。到「设置 →
                创作后端」填安装路径或已在运行的地址。
              </li>
              <li>
                <strong>至少一个可用的工作流</strong>：到「工作流库」导入现成的，或从模板创建。
              </li>
            </ol>
            <p className="text-ink-faint text-2xs leading-relaxed">
              本地 / 远程模型是可选项：影响「测试模型」与对话能力；只用本机工作流出图可以先不配。
            </p>
            {loading ? <p className="text-ink-faint text-2xs">正在读取本机配置…</p> : null}
          </div>
        ) : null}

        {step === "comfyui" ? (
          <div className="flex flex-col gap-3">
            <StepStatus status={status} />
            <p className="text-ink-muted text-sm leading-relaxed">
              {status.comfyRunning
                ? "已检测到 ComfyUI 在运行。如果这是你第一次使用，建议点「刷新检测」确认地址与端口。"
                : status.comfyConfigured
                  ? "路径已配置，但当前没有运行中的实例。可以到 ComfyUI 页启动，或确认已有实例的地址。"
                  : "还没有配置 ComfyUI：到「设置 → 创作后端」选择安装目录，或填写已在运行的地址 / 端口。"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  goConfigure("settings", "comfyui");
                }}
                size="sm"
                type="button"
              >
                <ExternalLink className="size-3.5" data-icon="inline-start" />
                去配置创作后端
              </Button>
              <Button
                onClick={() => {
                  goConfigure("comfyui");
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                打开 ComfyUI 页
              </Button>
              <Button
                disabled={refreshing}
                onClick={() => {
                  void refreshAll();
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <RefreshCcw className="size-3.5" data-icon="inline-start" />
                {refreshing ? "检测中…" : "刷新检测"}
              </Button>
            </div>
          </div>
        ) : null}

        {step === "models" ? (
          <div className="flex flex-col gap-3">
            <StepStatus status={status} />
            <p className="text-ink-muted text-sm leading-relaxed">
              {status.modelCount > 0
                ? `已读到 ${String(status.modelCount)} 个模型配置。要用「测试模型」或对话能力，可以到设置里测试连接。`
                : "还没有模型配置。只用本机工作流出图时这一步可以跳过；需要对话 / 模型对比时，到「设置 → 本地模型」测试连接，或到「远程模型」添加条目。"}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  goConfigure("settings", "llmLocal");
                }}
                size="sm"
                type="button"
              >
                配置本地模型（Ollama）
              </Button>
              <Button
                onClick={() => {
                  goConfigure("settings", "llmRemote");
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                配置远程模型
              </Button>
            </div>
            <p className="text-ink-faint text-2xs">本步可选，直接点「下一步」即可。</p>
          </div>
        ) : null}

        {step === "workflows" ? (
          <div className="flex flex-col gap-3">
            <StepStatus status={status} />
            <p className="text-ink-muted text-sm leading-relaxed">
              {status.workflowCount > 0
                ? `工作流库里已有 ${String(status.workflowCount)} 个可用工作流，可以开始创作了。`
                : "工作流库还是空的。到「工作流库」导入 ComfyUI 工作流，或从模板创建一个；封装好对外参数后，工坊才能用它生图。"}
            </p>
            <Button
              onClick={() => {
                goConfigure("workflows");
              }}
              size="sm"
              type="button"
            >
              <ExternalLink className="size-3.5" data-icon="inline-start" />
              打开工作流库
            </Button>
          </div>
        ) : null}

        {step === "done" ? (
          <div className="flex flex-col gap-3">
            <StepStatus status={status} />
            {status.comfyRunning && status.workflowCount > 0 ? (
              <p className="text-success-strong flex items-center gap-2 text-sm">
                <CheckCircle2 className="size-4" />
                前置条件看起来齐了，可以直接新建项目开始创作。
              </p>
            ) : (
              <p className="text-warning-strong flex items-start gap-2 text-sm leading-relaxed">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                还有未完成的项：仍可以进入工作区，但生成前需要补齐上面的配置；随时可从首页「使用引导」回来。
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  finish();
                  onNewProject();
                }}
                size="sm"
                type="button"
              >
                新建项目
              </Button>
              <Button
                onClick={() => {
                  finish();
                  emitAppEvent("workspace:navigate", { view: "history" });
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                去历史页看看
              </Button>
            </div>
          </div>
        ) : null}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button disabled={index === 0} onClick={prev} size="sm" type="button" variant="ghost">
            上一步
          </Button>
          <Button className="ml-auto" onClick={finish} size="sm" type="button" variant="ghost">
            跳过引导
          </Button>
          {step === "done" ? (
            <Button onClick={finish} size="sm" type="button">
              完成
            </Button>
          ) : (
            <Button onClick={next} size="sm" type="button">
              下一步
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
