import { Hint } from "~/components/ui/hint";
import { simpleKeyHandler } from "~/components/ui/simple-key-handler";
import { SourceTag } from "~/components/ui/source-tag";
import { TaskTypeChip } from "~/components/ui/task-type-chip";
import { cn } from "~/lib/utils";
import { useWorkflowEncapsulationFromContracts } from "./hooks/use-workflow-encapsulation";
import type { ModeContract } from "~/lib/workshop/mode-contract-shape";
import {
  deriveFormatFlags,
  deriveSyncFlags,
  isTechnicalName,
  type WorkflowRow,
} from "./workflow-library-config";
import { workflowListReadiness } from "./workflow-list-readiness";
import type { WorkflowTreeLayoutId } from "./workflow-tree";
import { WorkflowRowControls, WorkflowRowStatusBadges } from "./WorkflowRowParts";

function leafIndentClass(level: number): string {
  if (level >= 3) {
    return "ml-9";
  }
  if (level === 2) {
    return "ml-6";
  }
  return "";
}

type WorkflowListItemProps = {
  batchSelected?: boolean;
  favorite?: boolean;
  /** 当前树按哪个维度分组：分组标题已经说明的维度，行内不再重复徽标。
   *  缺省（快捷区平铺列表）= 不分组，两枚徽标都保留。 */
  layout?: WorkflowTreeLayoutId;
  level?: number;
  modeContracts: Array<ModeContract>;
  onClick: () => void;
  onToggleBatch?: () => void;
  onToggleFavorite?: () => void;
  onTogglePin?: () => void;
  pinned?: boolean;
  selected: boolean;
  selectionMode?: boolean;
  tabIndex?: number;
  workflow: WorkflowRow;
};

/**
 * 树叶子行：名称 + 类型 + 状态徽标 + 来源，全部同一行。徽标一律 `shrink-0`，
 * 名称占剩余宽度（`flex-1` + `min-w-0` + `truncate`）。
 */
export const WorkflowListItem = (props: WorkflowListItemProps) => {
  const {
    workflow,
    selected,
    onClick,
    tabIndex = -1,
    level = 1,
    favorite = false,
    batchSelected = false,
    onToggleBatch,
    selectionMode = false,
    onToggleFavorite,
    pinned = false,
    onTogglePin,
    layout,
    modeContracts,
  } = props;
  const { usable } = deriveFormatFlags(workflow);
  const { missing, canResync } = deriveSyncFlags(workflow);
  const isTech = isTechnicalName(workflow.name);
  const { status: encapsulation } = useWorkflowEncapsulationFromContracts(
    {
      io: workflow.workflowIO ?? null,
      paramMap: workflow.paramMap ?? null,
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      mode: workflow.defaultMode ?? workflow.taskType ?? null,
    },
    modeContracts,
  );
  /* 绿 ✓ 要两个条件同时成立：对外参数配好了**且**模型挂上了。
   * 只判前者会让没挂模型的行也打对号，看起来可以直接用。 */
  const readiness = workflowListReadiness({ encapsulation, modelTags: workflow.modelTags });
  /* 分组标题已经说过的维度，行内不再重复：
   * - 按来源：一级=来源、二级=用途，两枚都已在标题里 → 都不显；
   * - 按用途：一级=用途 → 类型徽标不显，来源徽标仍有信息量 → 留；
   * - 按模型：一级=模型标签，与来源/用途都不同维 → 都留。 */
  const hideSourceTag = layout === "source";
  const hideTaskTypeChip = layout === "source" || layout === "kind";
  /* 叶子卡片的层级靠整张卡片左移表达（不是只把文字右移，否则卡片左缘仍齐平）。
   * 有缩进时改用 `w-auto`：块级元素宽度自动扣掉左外边距，右缘仍贴住列表右边界；
   * 继续保留 `w-full` 会连同外边距一起撑宽、把行尾推出可视区。 */
  const indent = leafIndentClass(level);
  const width = indent === "" ? "w-full" : "w-auto";

  return (
    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- 可访问名来自可见文字（工作流名 + 徽标）；显式 aria-label 会与可见文字不一致
    <div
      aria-level={level}
      aria-selected={selected}
      className={cn(
        "group flex h-auto min-w-0 cursor-pointer flex-col rounded-lg border px-2 py-1.5 text-left font-normal",
        width,
        indent,
        selected
          ? "border-primary/40 from-primary/15 to-accent/10 bg-linear-to-br"
          : "bg-subtle hover:border-border hover:bg-subtle-hover border-transparent",
      )}
      onClick={onClick}
      onKeyDown={
        simpleKeyHandler(["Enter", "Space"], () => {
          onClick();
        }).onKeyDown
      }
      role="treeitem"
      tabIndex={tabIndex}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <WorkflowRowControls
            batchSelected={batchSelected}
            favorite={favorite}
            onToggleBatch={onToggleBatch}
            onToggleFavorite={onToggleFavorite}
            onTogglePin={onTogglePin}
            pinned={pinned}
            selected={selected}
            selectionMode={selectionMode}
            workflowName={workflow.name}
          />
          <Hint label={workflow.name}>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-xs leading-tight font-medium",
                isTech ? "text-ink-strong font-mono" : "text-ink-bright",
              )}
            >
              {workflow.name}
            </span>
          </Hint>
          {workflow.taskType && !hideTaskTypeChip && (
            <span className="shrink-0">
              <TaskTypeChip taskType={workflow.taskType} />
            </span>
          )}
          <WorkflowRowStatusBadges
            canResync={canResync}
            missing={missing}
            readiness={readiness}
            usable={usable}
          />
          {!hideSourceTag && <SourceTag source={workflow.source} />}
        </div>
      </div>
    </div>
  );
};
