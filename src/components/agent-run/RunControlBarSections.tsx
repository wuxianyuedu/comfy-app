"use client";

// AI 自主成片操纵台的分段展示件：状态行 / 执行日志 / 启动表单。
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import { Textarea } from "~/components/ui/textarea";
import { textHandler } from "~/lib/form-props";
import { formatClock } from "~/lib/time-format";
import type { ApprovalMode, RunAction, RunStep } from "~/lib/production/run-types";
import type { AgentRunController } from "./use-agent-run";

const SOURCE_LABEL: Record<string, string> = {
  ui: "界面",
  cli: "CLI",
  mcp: "MCP",
};

/** 动作 kind → 人读标签（状态行里的「下一步」与日志摘要共用）。 */
function actionLabel(action: RunAction): string {
  switch (action.kind) {
    case "generate_script": {
      return "生成剧本";
    }
    case "extract_characters": {
      return "提取角色";
    }
    case "plan_storyboard": {
      return "规划分镜";
    }
    case "render_images": {
      return `逐镜生图（${action.shotIds.length} 个镜头）`;
    }
    case "render_videos": {
      return `逐镜生成视频（${action.shotIds.length} 个镜头）`;
    }
    case "render_film": {
      return "合成成片";
    }
    case "await_approval": {
      return "等待你确认这一步";
    }
    case "done": {
      return "全部完成";
    }
    default: {
      return "待启动";
    }
  }
}

function stepProgressText(step: NonNullable<AgentRunController["run"]["currentStep"]>): string {
  if (!step.progress) {
    return "";
  }
  return `（${step.progress.done}/${step.progress.total}${step.progress.unit ?? "项"}）`;
}

/** 状态徽标右侧的一行：驱动来源 + 正在执行步骤 / 下一步动作。 */
export const RunStatusLine = ({ c }: { c: AgentRunController }) => {
  const { run } = c;
  const liveSource = run.source ?? run.liveActivity?.source ?? null;
  const liveStep =
    run.status === "running" ? run.currentStep : (run.liveActivity?.currentStep ?? null);
  const liveLabel = run.status === "running" ? "正在执行" : "MCP 正在执行";
  return (
    <>
      {liveSource ? (
        <Badge className="text-2xs px-1.5 py-0" variant="outline">
          由 {SOURCE_LABEL[liveSource] ?? liveSource} 驱动
        </Badge>
      ) : null}
      {liveStep ? (
        <span className="text-ink-fainter text-xs">
          {liveLabel}：{liveStep.label}
          {stepProgressText(liveStep)}
          {liveStep.detail ? ` · ${liveStep.detail}` : ""}
        </span>
      ) : run.status === "running" || run.status === "awaiting_approval" ? (
        <span className="text-ink-fainter text-xs">下一步：{actionLabel(c.action)}</span>
      ) : null}
    </>
  );
};

/** 日志时间戳 → 本地时分秒；解析失败给空串。 */
function formatStepTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) {
    return "";
  }
  return formatClock(d);
}

export const RunLogList = ({ log }: { log: Array<RunStep> }) => {
  if (log.length === 0) {
    return null;
  }
  return (
    <ul
      aria-label="执行日志"
      className="border-border-subtle bg-canvas/50 flex max-h-32 flex-col gap-0.5 overflow-y-auto rounded-md border px-2.5 py-1.5"
    >
      {[...log].reverse().map((step) => (
        <li className="text-ink-fainter text-2xs flex items-baseline gap-1.5" key={step.ts}>
          <span aria-hidden className={step.ok ? "text-success-strong" : "text-destructive"}>
            {step.ok ? "✓" : "✗"}
          </span>
          <span className="text-ink-fainter shrink-0 tabular-nums">{formatStepTime(step.ts)}</span>
          <span className="min-w-0">{step.detail}</span>
        </li>
      ))}
    </ul>
  );
};

const SKILL_NONE = "__project_default__";

/** Skill 选项 → 触发器显示文案（不用 Object.fromEntries 避免无类型 any）。 */
function skillLabelsOf(skills: AgentRunController["skills"]): Record<string, string> {
  const labels: Record<string, string> = { [SKILL_NONE]: "无（项目默认）" };
  for (const skill of skills) {
    labels[skill.slug] = skill.name;
  }
  return labels;
}

const APPROVAL_OPTIONS: Array<{ label: string; value: ApprovalMode }> = [
  { value: "stage", label: "每阶段确认" },
  { value: "shot", label: "逐镜确认" },
  { value: "auto", label: "全自动跑完" },
];

/** 下拉框给回的是 string；只认选项里列出的档位（与上面同一份白名单）。 */
function isApprovalMode(v: string): v is ApprovalMode {
  return APPROVAL_OPTIONS.some((o) => o.value === v);
}

/** 待启动 / 完成 / 失败 / 取消之后的启动表单：目标 + 确认粒度 + 预算上限。 */
export const RunStartPanel = ({
  actionVariant,
  c,
}: {
  actionVariant: "default" | "primary";
  c: AgentRunController;
}) => {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Textarea
        className="border-border bg-subtle text-ink-field max-w-md min-w-55 flex-1 resize-none text-xs"
        onChange={textHandler(c.setGoal)}
        placeholder="想拍什么？一句话创意即可（留空则用项目标题）"
        rows={2}
        value={c.goal}
      />
      <FieldLabel className="text-2xs flex flex-col gap-1">
        <span className="text-ink-faint">确认粒度</span>
        <SelectMenu
          labels={Object.fromEntries(APPROVAL_OPTIONS.map((o) => [o.value, o.label]))}
          onChange={(v) => {
            if (isApprovalMode(v)) {
              c.setApprovalMode(v);
            }
          }}
          options={APPROVAL_OPTIONS.map((o) => o.value)}
          value={c.approvalMode}
        />
      </FieldLabel>
      <FieldLabel className="text-2xs flex flex-col gap-1">
        <span className="text-ink-faint">Skill 策略</span>
        <SelectMenu
          aria-label="Skill 策略"
          labels={skillLabelsOf(c.skills)}
          onChange={(v) => {
            c.setSkillSlug(v === SKILL_NONE ? "" : v);
          }}
          options={[SKILL_NONE, ...c.skills.map((skill) => skill.slug)]}
          placeholder="无（项目默认）"
          value={c.skillSlug === "" ? SKILL_NONE : c.skillSlug}
        />
      </FieldLabel>
      <FieldLabel className="border-border bg-subtle text-ink-field flex h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs">
        <Checkbox
          checked={c.autoReview}
          onCheckedChange={(checked) => {
            c.setAutoReview(checked === true);
          }}
        />
        <span>生图后自动评审</span>
      </FieldLabel>
      <FieldLabel className="text-2xs flex flex-col gap-1">
        <span className="text-ink-faint">花费上限（可选）</span>
        <Input
          aria-label="花费上限"
          className="h-9 w-24"
          inputMode="decimal"
          onChange={textHandler(c.setBudgetCap)}
          placeholder="元 / GPU 秒"
          value={c.budgetCap}
        />
      </FieldLabel>
      <Button
        className="h-9"
        disabled={c.busy}
        onClick={() => {
          void c.start();
        }}
        size="sm"
        type="button"
        variant={actionVariant}
      >
        {c.run.status === "idle" ? "启动" : "重新开始"}
      </Button>
    </div>
  );
};
