"use client";

/* 项目设置「默认工作流」区（展示件）：四类默认值各一个下拉；空值表示未设置。
 * 当前值不在可选列表里时仍保留在选项中并显式标注「已失效」，避免静默吞掉旧值。 */
import { fireAndForget } from "~/lib/async/async-action";
import { SelectMenu } from "~/components/ui/select-menu";
import type { ProjectWorkflowDefaults } from "~/lib/production/workflow-defaults";
import type { useProjectWorkflowDefaults } from "./hooks/use-project-workflow-defaults";

type SectionState = ReturnType<typeof useProjectWorkflowDefaults>;

const FIELDS: ReadonlyArray<{
  field: keyof ProjectWorkflowDefaults;
  hint: string;
  label: string;
  placeholder: string;
}> = [
  {
    field: "imageWorkflowId",
    label: "图像工作流",
    placeholder: "选择图类工作流（定妆照 / 分镜生图）",
    hint: "自主执行出定妆照与逐镜生图时使用。",
  },
  {
    field: "videoWorkflowId",
    label: "视频工作流",
    placeholder: "选择视频类工作流（图生视频）",
    hint: "逐镜生成视频与成片渲染时使用。",
  },
  {
    field: "lipSyncWorkflowId",
    label: "对口型工作流",
    placeholder: "选择口型同步工作流（可选）",
    hint: "有对白音轨时优先走口型通道；未设置则回落普通视频工作流。",
  },
  {
    field: "ttsWorkflowId",
    label: "TTS 工作流",
    placeholder: "选择配音 / TTS 工作流（可选）",
    hint: "逐镜对白配音时使用。",
  },
];

const Row = ({
  field,
  hint,
  label,
  placeholder,
  state,
}: {
  field: keyof ProjectWorkflowDefaults;
  hint: string;
  label: string;
  placeholder: string;
  state: SectionState;
}) => {
  const current = state.defaults[field];
  const baseOptions = state.optionsByField[field];
  const options = baseOptions.map((item) => item.id);
  const labels: Record<string, string> = { __none__: "未设置" };
  for (const item of baseOptions) {
    labels[item.id] = item.label;
  }
  if (current !== "" && !options.includes(current)) {
    options.push(current);
    labels[current] = `${current}（当前已失效，请重新选择）`;
  }
  options.unshift("__none__");
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-ink-bright text-xs font-medium">{label}</div>
      <SelectMenu
        aria-label={label}
        disabled={state.savingField === field}
        fullWidth
        labels={labels}
        onChange={(value) => {
          fireAndForget(
            state.saveDefault(field, value === "__none__" ? "" : value),
            () => undefined,
          );
        }}
        options={options}
        placeholder={placeholder}
        value={current === "" ? "__none__" : current}
      />
      <div className="text-ink-muted text-2xs">{hint}</div>
    </div>
  );
};

export const ProjectWorkflowDefaultsSection = ({ state }: { state: SectionState }) => {
  return (
    <div className="mb-5">
      <h3 className="text-ink-soft text-2xs px-1 font-semibold tracking-wider uppercase">
        默认工作流
      </h3>
      <p className="text-ink-muted mb-3 px-1 text-xs leading-relaxed">
        run.start / agent:film 未显式传工作流 id
        时按这里的设置启动；缺图类或视频类会在启动前直接报错，不再跑到一半才失败。
      </p>
      {state.error !== null && (
        <div className="text-destructive mb-2 px-1 text-xs" role="alert">
          {state.error}
        </div>
      )}
      {state.isLoading ? (
        <div className="text-ink-muted px-1 text-xs">读取工作流列表…</div>
      ) : (
        <div className="flex flex-col gap-4">
          {FIELDS.map((item) => (
            <Row
              field={item.field}
              hint={item.hint}
              key={item.field}
              label={item.label}
              placeholder={item.placeholder}
              state={state}
            />
          ))}
        </div>
      )}
    </div>
  );
};
