"use client";

// ── 统一输入表单的只读预览（ISSUE #5748）──────────────────────────────
// 控件形态复用 `contractControlFor` → `modeContractEntries` 的派生结果，不在
// 这里另写一份映射；预览只呈现结构，不写数据，视角切换只决定「远端没承接的口
// 要不要显示」，不改变草稿。所有交互控件明确禁用 / 只读，避免看起来能点却没反应。

import { useMemo, useState } from "react";

import { Input } from "~/components/ui/input";
import { SectionLabel } from "~/components/ui/section-label";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  modeContractEntries,
  requiredInputsFor,
  type ModeContract,
} from "~/lib/workshop/model-mode-contract";
import { sizeSourceDerivedNote } from "~/lib/workflow/workflow-size-source";

/** 远端通道没承接的口：带序号参考图 + 自定义口（ISSUE #5747 / #5748）。 */
function remoteMissing(id: string): boolean {
  return id.startsWith("custom-") || /^reference-image-\d+$/.test(id);
}

function controlLabel(control: string): string {
  switch (control) {
    case "size": {
      return "尺寸（比例 + 分辨率）";
    }
    case "image": {
      return "图片选择";
    }
    case "number": {
      return "数字输入";
    }
    case "duration": {
      return "时长（秒）";
    }
    default: {
      return "文本输入";
    }
  }
}

/** 预览里的一条控件形态（只读示例）：选项枚举 / 尺寸 / 图片 / 文本数字四支。
 *  抽成组件是为了让预览主体的条件分支留在圈复杂度阈值内（规范 §19.2）。 */
const PreviewControl = ({
  entry,
  label,
}: {
  entry: ReturnType<typeof modeContractEntries>[number];
  label: string;
}) => {
  if (entry.config?.options && entry.config.options.length > 0) {
    return (
      <ToggleGroup
        aria-disabled="true"
        aria-label={`${label}（示例，不可操作）`}
        disabled
        multiple={false}
        value={[entry.config.defaultValue ?? ""]}
      >
        {entry.config.options.map((option) => (
          <ToggleGroupItem disabled key={option} value={option}>
            {option}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    );
  }
  if (entry.control === "size") {
    return entry.sizeSource === undefined ? (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap gap-2">
          <Input aria-disabled="true" aria-label={`${label} 比例`} readOnly value="16:9" />
          <Input aria-disabled="true" aria-label={`${label} 分辨率`} readOnly value="1k" />
        </div>
        <p className="text-ink-faint text-2xs">
          示例值：16:9 / 1k（仅示意控件形态，不是契约固定值）。
        </p>
      </div>
    ) : (
      <p className="text-ink-muted text-xs">{sizeSourceDerivedNote(entry.sizeSource)}</p>
    );
  }
  if (entry.control === "image") {
    return (
      <Input
        aria-disabled="true"
        aria-label={`${label}（示例，不可操作）`}
        placeholder="选择图片…"
        readOnly
      />
    );
  }
  return (
    <Input
      aria-disabled="true"
      aria-label={label}
      max={entry.control === "number" ? entry.config?.max : undefined}
      min={entry.control === "number" ? entry.config?.min : undefined}
      placeholder={entry.config?.placeholder ?? controlLabel(entry.control)}
      readOnly
      type={entry.control === "number" || entry.control === "duration" ? "number" : "text"}
      value={entry.config?.defaultValue ?? ""}
    />
  );
};

export const ContractFormPreview = ({ draft }: { draft: ModeContract }) => {
  const [view, setView] = useState<"local" | "remote">("local");
  const entries = useMemo(() => modeContractEntries(draft.mode, [draft]), [draft]);
  const required = useMemo(() => new Set<string>(requiredInputsFor(draft)), [draft]);
  const visible = view === "local" ? entries : entries.filter((e) => !remoteMissing(e.id));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel hint="以下控件均为示例，不可操作">表单预览（只读示例）</SectionLabel>
        <ToggleGroup
          aria-label="预览视角"
          multiple={false}
          onValueChange={(next) => {
            const selected = next[0];
            if (selected === "local" || selected === "remote") {
              setView(selected);
            }
          }}
          size="sm"
          value={[view]}
        >
          <ToggleGroupItem value="local">本地工作流</ToggleGroupItem>
          <ToggleGroupItem value="remote">远端模型</ToggleGroupItem>
        </ToggleGroup>
      </div>

      {visible.length === 0 ? (
        <p className="text-ink-soft text-xs">当前契约没有可预览的输入口。</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visible.map((entry, index) => (
            <div
              className="border-border-subtle bg-surface-1/60 flex flex-col gap-1.5 rounded-xl border p-3"
              key={entry.id}
            >
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-ink-faint text-2xs tabular-nums">第 {index + 1} 项</span>
                <span className="text-ink-bright text-xs font-medium">
                  {entry.label}
                  {required.has(entry.id) && (
                    <span className="text-danger-strong text-2xs ml-1">必填</span>
                  )}
                </span>
                <span className="text-ink-muted/60 text-2xs font-mono">{entry.id}</span>
                {remoteMissing(entry.id) && (
                  <span className="text-warning-strong text-2xs">仅本地工作流可用</span>
                )}
              </div>
              <PreviewControl entry={entry} label={entry.label} />
              {entry.config?.help && <p className="text-ink-faint text-2xs">{entry.config.help}</p>}
              {entry.control === "number" &&
                entry.config?.min !== undefined &&
                // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
                entry.config?.max !== undefined && (
                  <p className="text-ink-soft text-2xs">
                    范围 {entry.config.min}–{entry.config.max}
                  </p>
                )}
            </div>
          ))}
        </div>
      )}
      <p className="text-ink-faint text-2xs">
        预览按契约的输入口顺序排列（第 1 项在最前）；示例只呈现控件形态与必填标记，不写入任何数据；
        远端视角跳过没有承接的口。
      </p>
    </div>
  );
};
