"use client";

/**
 * 对比页签的节点改动列表（#6246）：先给「改了哪些字段」，再按字段展示值；
 * 长文本用真正的行级 LCS，只列改动行 + 少量上下文（`text-line-diff`）。
 */
import {
  inlineTextDiff,
  isLongText,
  textLineDiff,
  type TextInlineDiffPart,
  type TextLineDiff,
} from "~/lib/workflow/text-line-diff";
import { clampText } from "~/lib/text-clamp";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import type { RouterOutputs } from "~/trpc/react";

type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;
type AddedNode = Diff["added"][number];
type ChangedNode = Diff["changed"][number];
type RemovedNode = Diff["removed"][number];

/** widget 值 → 可展示文本：字符串原样，其余走 pretty JSON（结构化值也能按行比）。 */
function displayWidgetValue(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  try {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return "（无法序列化）";
  }
}

const LinkValue = ({ value }: { value: ReadonlyArray<unknown> | undefined }) => {
  if (value === undefined) {
    return <span className="text-ink-fainter">（无）</span>;
  }
  return <span className="break-all">{clampText(JSON.stringify(value), { maxLength: 160 })}</span>;
};

/** 行级差异的展示行：相邻的 removed + added 合成一行「改动」，用词级差异标出改动的词。 */
type DisplayRow =
  | { count: number; kind: "folded" }
  | { kind: "context" | "removed" | "added"; line: number; text: string }
  | { afterLine: number; beforeLine: number; kind: "changed"; parts: Array<TextInlineDiffPart> };

function displayRowsOf(diff: TextLineDiff): Array<DisplayRow> {
  const rows: Array<DisplayRow> = [];
  for (let index = 0; index < diff.rows.length; index++) {
    const row = diff.rows[index];
    const next = diff.rows[index + 1];
    if (row === undefined) {
      continue;
    }
    if (row.kind === "removed" && next?.kind === "added") {
      rows.push({
        afterLine: next.afterLine,
        beforeLine: row.beforeLine,
        kind: "changed",
        parts: inlineTextDiff(row.text, next.text),
      });
      index += 1;
      continue;
    }
    if (row.kind === "folded") {
      rows.push(row);
      continue;
    }
    rows.push({
      kind: row.kind,
      line: row.kind === "removed" ? row.beforeLine : row.afterLine,
      text: row.text,
    });
  }
  return rows;
}

const InlineParts = ({
  parts,
  side,
}: {
  parts: Array<TextInlineDiffPart>;
  side: "after" | "before";
}) => {
  return (
    <>
      {parts
        .filter((part) => (side === "before" ? part.kind !== "added" : part.kind !== "removed"))
        .map((part, index) => (
          <span
            className={
              part.kind === "context"
                ? ""
                : side === "before"
                  ? "bg-danger/20 text-danger-strong rounded-sm"
                  : "bg-success/20 text-success-strong rounded-sm"
            }
            key={`${part.kind}-${String(index)}`}
          >
            {part.text}
          </span>
        ))}
    </>
  );
};

const NodeWidgetDiff = ({
  after,
  before,
  slot,
}: {
  after: unknown;
  before: unknown;
  slot: string;
}) => {
  if (!isLongText(before) && !isLongText(after)) {
    return (
      <p className="text-2xs leading-tight">
        <span className="text-ink-faint">参数 {slot}：</span>
        <span className="text-danger-strong">
          {clampText(displayWidgetValue(before), { maxLength: 140 }) || "（无）"}
        </span>
        <span className="text-ink-fainter"> → </span>
        <span className="text-success-strong">
          {clampText(displayWidgetValue(after), { maxLength: 140 }) || "（无）"}
        </span>
      </p>
    );
  }

  const diff = textLineDiff(displayWidgetValue(before), displayWidgetValue(after));
  const displayRows = displayRowsOf(diff);
  return (
    <div
      className="border-border-subtle bg-canvas-deep min-w-0 rounded-md border"
      data-testid={`workflow-widget-diff-${slot}`}
    >
      <div className="text-ink-muted text-2xs flex flex-wrap items-baseline gap-x-2 px-1.5 py-0.5 leading-tight">
        <span className="text-ink-strong font-medium">参数 {slot}</span>
        <span>
          行级差异
          {diff.folded > 0 ? ` · 省略 ${String(diff.folded)} 行相同内容` : ""}
        </span>
        <span className="text-ink-fainter ml-auto">- 当前 / + 对比</span>
      </div>
      <div className="text-2xs font-mono leading-tight">
        {displayRows.map((row, index) => {
          if (row.kind === "folded") {
            return (
              <p className="text-ink-fainter px-1.5 py-px" key={`folded-${String(index)}`}>
                {`⋯ 省略 ${String(row.count)} 行相同内容`}
              </p>
            );
          }
          if (row.kind === "changed") {
            return (
              <div key={`changed-${String(row.beforeLine)}-${String(index)}`}>
                <div className="grid min-h-[1.4em] grid-cols-[2rem_minmax(0,1fr)]">
                  <span className="text-ink-fainter pr-1 text-right select-none">
                    {row.beforeLine}
                  </span>
                  <span className="text-danger-strong min-w-0 px-1 break-words whitespace-pre-wrap">
                    - <InlineParts parts={row.parts} side="before" />
                  </span>
                </div>
                <div className="grid min-h-[1.4em] grid-cols-[2rem_minmax(0,1fr)]">
                  <span className="text-ink-fainter pr-1 text-right select-none">
                    {row.afterLine}
                  </span>
                  <span className="text-success-strong min-w-0 px-1 break-words whitespace-pre-wrap">
                    + <InlineParts parts={row.parts} side="after" />
                  </span>
                </div>
              </div>
            );
          }
          return (
            <div
              className="grid min-h-[1.4em] grid-cols-[2rem_minmax(0,1fr)]"
              key={`${row.kind}-${String(row.line)}-${String(index)}`}
            >
              <span className="text-ink-fainter pr-1 text-right select-none">{row.line}</span>
              <span
                className={
                  row.kind === "added"
                    ? "text-success-strong min-w-0 px-1 break-words whitespace-pre-wrap"
                    : row.kind === "removed"
                      ? "text-danger-strong min-w-0 px-1 break-words whitespace-pre-wrap"
                      : "text-ink-faint min-w-0 px-1 break-words whitespace-pre-wrap"
                }
              >
                {row.kind === "added" ? "+ " : row.kind === "removed" ? "- " : "  "}
                {clampText(row.text, { maxLength: 600 })}
              </span>
            </div>
          );
        })}
        {displayRows.length === 0 && (
          <p className="text-ink-faint text-2xs px-1.5">（归一化换行后内容一致）</p>
        )}
      </div>
    </div>
  );
};

const BeforeAfter = ({
  after,
  before,
}: {
  after?: string | undefined;
  before?: string | undefined;
}) => {
  return (
    <>
      <span className="text-danger-strong">{before ?? "（无）"}</span>
      <span className="text-ink-fainter"> → </span>
      <span className="text-success-strong">{after ?? "（无）"}</span>
    </>
  );
};

const ChangedNodeCard = ({ node }: { node: ChangedNode }) => {
  const title = node.titleAfter ?? node.titleBefore;
  const type = node.afterType ?? node.beforeType;
  const metaItems = [
    ...(node.titleBefore === node.titleAfter
      ? []
      : [
          {
            key: "标题",
            value: <BeforeAfter after={node.titleAfter} before={node.titleBefore} />,
          },
        ]),
    ...(node.beforeType === node.afterType
      ? []
      : [
          {
            key: "类型",
            value: <BeforeAfter after={node.afterType} before={node.beforeType} />,
          },
        ]),
  ];
  const fieldLabels = [
    ...node.widgets.map((widget) => `参数 ${widget.slot}`),
    ...node.links.map((link) => `连线 ${String(link.id)}`),
  ];
  return (
    <div className="border-border flex min-w-0 flex-col gap-1 rounded-lg border p-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-ink-strong text-xs font-medium">
          <span className="text-warning-strong">~</span> {title ?? `节点 ${node.id}`}
        </span>
        <span className="text-ink-faint text-2xs">
          #{node.id}
          {type === undefined ? "" : ` · ${type}`}
        </span>
      </div>
      {metaItems.length > 0 && (
        <KeyValueRows
          className="text-2xs flex-wrap"
          items={metaItems}
          keyClassName="text-ink-faint"
          layout="inline"
          mono={false}
        />
      )}
      {fieldLabels.length > 0 && (
        <p className="text-ink-muted text-2xs leading-tight">
          改动 {fieldLabels.length} 项：{fieldLabels.join("、")}
        </p>
      )}
      {node.widgets.map((widget) => (
        <NodeWidgetDiff
          after={widget.after}
          before={widget.before}
          key={widget.slot}
          slot={widget.slot}
        />
      ))}
      {node.links.map((link) => (
        <p className="text-2xs leading-tight" key={`${String(link.id)}-${link.kind}`}>
          <span className="text-ink-faint">连线 {String(link.id)} </span>
          <span className="text-ink-muted">
            {link.kind === "added" ? "新增" : link.kind === "removed" ? "删除" : "改动"}
          </span>
          {link.kind === "removed" ? (
            <>
              <span className="text-ink-fainter"> · 前：</span>
              <LinkValue value={link.before} />
            </>
          ) : link.kind === "added" ? (
            <>
              <span className="text-ink-fainter"> · 后：</span>
              <LinkValue value={link.after} />
            </>
          ) : (
            <>
              <span className="text-ink-fainter"> · 前：</span>
              <LinkValue value={link.before} />
              <span className="text-ink-fainter"> → </span>
              <LinkValue value={link.after} />
            </>
          )}
        </p>
      ))}
    </div>
  );
};

const NodeBriefRow = ({ node, sign }: { node: AddedNode | RemovedNode; sign: "+" | "−" }) => {
  return (
    <p className="text-ink-muted text-xs leading-tight">
      <span className={sign === "+" ? "text-success-strong" : "text-danger-strong"}>{sign}</span>{" "}
      <span className="text-ink-strong">{node.title ?? node.type ?? `节点 ${node.id}`}</span>
      <span className="text-ink-faint">
        {" "}
        #{node.id}
        {node.type ? ` · ${node.type}` : ""}
      </span>
    </p>
  );
};

export const WorkflowNodeChanges = ({
  added,
  changed,
  removed,
}: {
  added: Array<AddedNode>;
  changed: Array<ChangedNode>;
  removed: Array<RemovedNode>;
}) => {
  return (
    <div className="flex flex-col gap-2">
      {added.map((node) => (
        <NodeBriefRow key={`a-${node.id}`} node={node} sign="+" />
      ))}
      {removed.map((node) => (
        <NodeBriefRow key={`r-${node.id}`} node={node} sign="−" />
      ))}
      {changed.map((node) => (
        <ChangedNodeCard key={`c-${node.id}`} node={node} />
      ))}
      {added.length === 0 && removed.length === 0 && changed.length === 0 && (
        <p className="text-ink-faint text-xs">当前筛选下无节点差异。</p>
      )}
    </div>
  );
};
