"use client";

/** 切点结构化编辑器（工作台）：只排版与转发事件，改合同走 `applyPatch`（规范 17 §17.2 第③层）。
 *
 * 切点只能落在切片边界（不含片尾）；硬切不收转场时长，软切必须给正数——
 * 这两条判据的权威实现是 `builtin-cuts` 与 `qa-cuts`，本组件只提供入口，不重抄校验。
 */
import { Plus, Trash2 } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { CUT_KIND_IDS, type CutSpec } from "~/lib/codefilm/builtin-cuts";

const KIND_LABEL: Record<(typeof CUT_KIND_IDS)[number], string> = {
  hard: "硬切",
  dissolve: "溶解",
  fade_black: "淡黑",
  fade_white: "闪白",
  wipe: "划像",
};

export type CodeFilmCutEditorProps = {
  /** 可选切点帧：时间轴切片边界，不含片尾。 */
  boundaries: Array<number>;
  busy: boolean;
  cuts: Array<CutSpec>;
  /** 按切点下标的 QA 提示。 */
  issuesByIndex: Map<number, Array<string>>;
  onRemove: (atFrame: number) => void;
  onUpsert: (cut: CutSpec) => void;
};

export const CodeFilmCutEditor = (props: CodeFilmCutEditorProps) => {
  const used = new Set(props.cuts.map((cut) => cut.atFrame));
  const free = props.boundaries.find((frame) => !used.has(frame));
  const options = (value: number): Array<number> =>
    props.boundaries.includes(value) ? props.boundaries : [...props.boundaries, value];

  return (
    <section className="border-border-subtle rounded-xl border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-ink text-sm font-medium">剪辑节奏（切点）</h3>
          <p className="text-ink-fainter text-2xs">
            切点落在切片边界；硬切无转场时长，软切必须给正数。
          </p>
        </div>
        <Button
          disabled={props.busy || free === undefined}
          onClick={() => {
            if (free !== undefined) {
              props.onUpsert({ atFrame: free, kind: "hard", duration: 0 });
            }
          }}
          size="xs"
          variant="outline"
        >
          <Plus aria-hidden data-icon="inline-start" size={14} />
          添加切点
        </Button>
      </div>

      {props.cuts.length === 0 ? (
        <p className="text-ink-soft mt-2 text-xs">目前全是硬切，没有额外切点。</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {props.cuts.map((cut, index) => {
            const issues = props.issuesByIndex.get(index) ?? [];
            const soft = cut.kind !== "hard";
            return (
              <li
                className="border-border-subtle flex flex-wrap items-center gap-2 rounded-lg border p-2"
                key={cut.atFrame}
              >
                <NativeSelect
                  aria-invalid={issues.length > 0}
                  aria-label={`切点 ${index + 1} 帧`}
                  disabled={props.busy}
                  onChange={(event) => {
                    props.onUpsert({
                      ...cut,
                      atFrame: Number(event.target.value),
                    });
                  }}
                  size="sm"
                  value={String(cut.atFrame)}
                >
                  {options(cut.atFrame).map((frame) => (
                    <NativeSelectOption key={frame} value={String(frame)}>
                      第 {frame} 帧
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <NativeSelect
                  aria-label={`切点 ${index + 1} 类型`}
                  disabled={props.busy}
                  onChange={(event) => {
                    const kind = CUT_KIND_IDS.find((id) => id === event.target.value);
                    if (kind === undefined) {
                      return;
                    }
                    props.onUpsert({
                      atFrame: cut.atFrame,
                      kind,
                      ...(kind === "hard" ? { duration: 0 } : { duration: cut.duration ?? 0.5 }),
                    });
                  }}
                  size="sm"
                  value={cut.kind}
                >
                  {CUT_KIND_IDS.map((kind) => (
                    <NativeSelectOption key={kind} value={kind}>
                      {KIND_LABEL[kind]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {soft && (
                  <Input
                    aria-label={`切点 ${index + 1} 转场时长`}
                    className="w-24"
                    disabled={props.busy}
                    min={0.1}
                    onChange={(event) => {
                      props.onUpsert({ ...cut, duration: Number(event.target.value) });
                    }}
                    step={0.1}
                    type="number"
                    value={String(cut.duration ?? "")}
                  />
                )}
                <Badge variant="outline">切点 {index + 1}</Badge>
                <Button
                  aria-label={`删除切点 ${index + 1}`}
                  disabled={props.busy}
                  onClick={() => {
                    props.onRemove(cut.atFrame);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  <Trash2 aria-hidden data-icon="inline-start" size={14} />
                </Button>
                {issues.length > 0 && (
                  <ul className="text-destructive text-2xs w-full">
                    {issues.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
