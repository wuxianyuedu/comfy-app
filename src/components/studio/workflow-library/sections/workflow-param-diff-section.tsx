"use client";

/* 「对比」页签里「对外参数对比」那一整块（折叠头 + 视图）。单独成文件，把画布懒加载与
 * 折叠装配都收在这里，`WorkflowDiffTab` 本体只留一行调用（它已接近行数上限）。 */

import { AccordionContent, AccordionItem, AccordionTrigger } from "~/components/ui/accordion";

import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { SOURCE_LABELS } from "../workflow-library-config";
import type { WorkflowDiffMeta } from "./WorkflowMetaChanges";
import { SECTION_TRIGGER_CLASS } from "./WorkflowMetaChanges";
import { WorkflowParamDiffView } from "./workflow-param-diff-view";

/** 原版（当前行）侧的对外参数配置 + id / 名，喂只读画布。 */
export type SelfMeta = {
  defaultMode: string | null;
  id?: string;
  io: WorkflowIOMap | null | undefined;
  modes: ReadonlyArray<string>;
  name?: string;
  paramMap: unknown;
};

export const WorkflowParamDiffSection = ({
  metaDiff,
  selfMeta,
  target,
}: {
  metaDiff: WorkflowDiffMeta;
  selfMeta: SelfMeta;
  target: { name: string; source: keyof typeof SOURCE_LABELS } | null | undefined;
}) => (
  <AccordionItem
    className="border-border-subtle bg-canvas-base rounded-lg border not-last:border-b-0"
    value="paramDiff"
  >
    <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
      <span className="text-ink-strong text-xs font-medium">对外参数对比</span>
      <span className="text-ink-faint text-2xs">按模式 · 连线 / 必填 / 可见 / 默认值</span>
    </AccordionTrigger>
    <AccordionContent className="px-3 pb-3">
      <WorkflowParamDiffView
        compareLabel={
          target === null || target === undefined
            ? "对比目标"
            : `${target.name}（${SOURCE_LABELS[target.source]}）`
        }
        metaDiff={metaDiff}
        selfDefaultMode={selfMeta.defaultMode}
        selfId={selfMeta.id}
        selfIo={selfMeta.io}
        selfModes={selfMeta.modes}
        selfName={selfMeta.name}
        selfParamMap={selfMeta.paramMap}
      />
    </AccordionContent>
  </AccordionItem>
);
