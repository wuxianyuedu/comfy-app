"use client";

import { useMemo } from "react";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { SelectMenu } from "~/components/ui/select-menu";
import { FormField } from "~/components/ui/form-field";
import type { Shot, Character, StyleRef } from "~/lib/workshop/types";
import { shotLabel } from "~/lib/workshop/shot-label";
import {
  CAMERA_ANGLES,
  CAMERA_ANGLE_LABELS,
  SHOT_TYPES,
  SHOT_TYPE_LABELS,
} from "~/lib/workshop/types";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { StatusBadge } from "~/components/ui/status-badge";

import { IndexDot } from "~/components/workshop/IndexDot";
import { Textarea } from "~/components/ui/textarea";
import { SHOT_STATUS_LABEL } from "./shot-status-config";

/* 镜头状态标签 —— 配色与文案都走与 ShotStudio 同一处（此前两处各写一份
 * 逐字相同的 map，改状态色要点两遍名；规范 16 §16.2.4.5）。 */
export const ShotStatusBadge = ({ status }: { status: Shot["status"] }) => {
  return (
    <StatusBadge
      className="text-3xs px-2 py-0.5"
      dot={false}
      label={SHOT_STATUS_LABEL[status]}
      status={status}
    />
  );
};

/** 左列的镜头行：镜号 / 场次标题 / 景别与提示词状态 / 审批状态。
 *  只负责「选哪一镜」与总览，可编辑字段全在右列检查器（ShotRow）。 */
export const ShotListRow = ({
  onSelect,
  selected,
  shot,
}: {
  onSelect: () => void;
  selected: boolean;
  shot: Shot;
}) => {
  const approvalLabel =
    shot.approved === false ? "已驳回" : shot.approved === true ? "已批准" : "待审";
  const approvalStatus =
    shot.approved === false ? "FAILED" : shot.approved === true ? "DONE" : "PENDING";
  const label = shotLabel(shot.index);
  return (
    <Button
      aria-current={selected ? "true" : undefined}
      aria-label={`选择镜头 ${label.padStart(2, "0")} ${shot.sceneHeading || ""}`.trim()}
      className={[
        "flex h-auto w-full items-center justify-start gap-2 rounded-lg border px-2 py-2 text-left font-normal transition-colors",
        selected
          ? "u-selection bg-surface hover:bg-subtle"
          : "border-transparent hover:bg-subtle focus-visible:border-border",
      ].join(" ")}
      onClick={onSelect}
      type="button"
      variant="ghost"
    >
      <span className="text-ink-muted bg-subtle text-2xs grid size-8 shrink-0 place-items-center rounded-md tabular-nums">
        {label.padStart(2, "0")}
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-ink block truncate text-xs font-medium">
          {shot.sceneHeading || `镜头 ${label}`}
        </span>
        <span className="text-ink-muted text-2xs block truncate">
          {SHOT_TYPE_LABELS[shot.shotType]}
          {shot.cameraAngle === undefined
            ? ""
            : ` · ${CAMERA_ANGLE_LABELS[shot.cameraAngle]}`} ·{" "}
          {shot.prompt.trim() ? "提示词已就绪" : "提示词待生成"}
        </span>
      </span>
      <StatusBadge
        className="text-3xs shrink-0 px-1.5 py-0.5"
        dot={false}
        label={approvalLabel}
        status={approvalStatus}
      />
    </Button>
  );
};

const ShotApprovalBar = ({
  onRemove,
  onToggleApproval,
  shot,
}: {
  onRemove: (id: string) => void;
  onToggleApproval?: ((id: string, approved: boolean) => void) | undefined;
  shot: Shot;
}) => {
  return (
    /* 镜头级人工审批（FR-QA-03 ⑤）：approved===false 不进正式生图；缺省视为已批准 */
    <div aria-label="镜头审批" className="ml-auto flex items-center gap-1.5" role="group">
      <StatusBadge
        className="text-3xs px-2 py-0.5"
        dot={false}
        label={shot.approved === false ? "已驳回" : shot.approved === true ? "已批准" : "待审"}
        status={shot.approved === false ? "FAILED" : shot.approved === true ? "DONE" : "PENDING"}
      />
      {onToggleApproval !== undefined && (
        <>
          <Button
            aria-label={`批准镜头 ${shotLabel(shot.index)}`}
            className="h-auto rounded-lg px-2 py-1"
            disabled={shot.approved === true}
            onClick={() => {
              onToggleApproval(shot.id, true);
            }}
            size="xs"
            variant="secondary"
          >
            批准
          </Button>
          <Button
            aria-label={`驳回镜头 ${shotLabel(shot.index)}`}
            className="h-auto rounded-lg px-2 py-1"
            disabled={shot.approved === false}
            onClick={() => {
              onToggleApproval(shot.id, false);
            }}
            size="xs"
            variant="secondary"
          >
            驳回
          </Button>
        </>
      )}
      <Button
        aria-label="删除镜头"
        className="text-ink-muted hover:text-danger-strong"
        onClick={() => {
          onRemove(shot.id);
        }}
        size="icon-sm"
        variant="ghost"
      >
        <Icon data-icon="inline-start" name="trash" size={16} />
      </Button>
    </div>
  );
};

export const ShotRow = ({
  shot,
  characters,
  styles,
  polishBusy,
  polishError,
  onPolish,
  onUpdate,
  onRemove,
  onToggleApproval,
}: {
  characters: Array<Character>;
  onPolish?: () => void;
  onRemove: (id: string) => void;
  /** 镜头级人工审批（FR-QA-03 ⑤）：`approved===false` 不进正式生图；缺省视为已批准。 */
  onToggleApproval?: ((id: string, approved: boolean) => void) | undefined;
  onUpdate: (id: string, patch: Partial<Shot>) => void;
  /** 该镜头的 AI 提示词润色进行中 */
  polishBusy?: boolean;
  /** 该镜头润色失败的文案（错误挂在**这一条**上，规范 16 §16.2.4.33）。 */
  polishError?: string | null;
  shot: Shot;
  styles: Array<StyleRef>;
}) => {
  const linkedChars = useMemo(() => {
    const characterIds = new Set(shot.characterIds);
    return characters.filter((character) => characterIds.has(character.id));
  }, [characters, shot.characterIds]);
  return (
    <div className="border-border bg-surface rounded-xl border p-4">
      <div className="mb-2 flex items-center gap-2">
        <IndexDot index={shotLabel(shot.index)} />
        <span className="text-ink-muted text-xs">{shot.sceneHeading}</span>
        <ShotStatusBadge status={shot.status} />
        <ShotApprovalBar onRemove={onRemove} onToggleApproval={onToggleApproval} shot={shot} />
      </div>

      {onToggleApproval !== undefined && (
        <p className="text-ink-muted text-2xs mb-2 leading-relaxed">
          草图与正式图同种子、同参考图；草图仅把清晰度降到 0.25M 档（vs 正式图目标清晰度），
          采样步数沿用工作流默认。
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {/* Shot type */}
        <FormField label="景别" labelClassName="text-ink-muted mb-1 text-xs">
          {(field) => (
            <SelectMenu
              {...field}
              className="bg-subtle! border-border! text-xs"
              /* SAFETY: 类型断言已复核 */
              labels={SHOT_TYPE_LABELS as Record<string, string>}
              onChange={(value) => {
                const shotType = SHOT_TYPES.find((item) => item === value);
                if (shotType !== undefined) {
                  onUpdate(shot.id, { shotType });
                }
              }}
              options={SHOT_TYPES}
              placeholder="选择景别"
              value={shot.shotType}
            />
          )}
        </FormField>

        {/* 机位角度（与景别正交）：与景别可组合成「低角度特写」 */}
        <FormField label="机位角度" labelClassName="text-ink-muted mb-1 text-xs">
          {(field) => (
            <SelectMenu
              {...field}
              className="bg-subtle! border-border! text-xs"
              /* SAFETY: 类型断言已复核 */
              labels={CAMERA_ANGLE_LABELS as Record<string, string>}
              onChange={(value) => {
                const cameraAngle = CAMERA_ANGLES.find((item) => item === value);
                if (cameraAngle !== undefined) {
                  onUpdate(shot.id, { cameraAngle });
                }
              }}
              options={CAMERA_ANGLES}
              placeholder="选择机位角度"
              value={shot.cameraAngle ?? ""}
            />
          )}
        </FormField>

        {/* Style */}
        <FormField label="风格 Skill" labelClassName="text-ink-muted mb-1 text-xs">
          {(field) => (
            <SelectMenu
              {...field}
              className="bg-subtle! border-border! text-xs"
              labels={Object.fromEntries(
                styles.map((style) => [style.slug, `${style.icon} ${style.name}`]),
              )}
              onChange={(value) => {
                onUpdate(shot.id, { skillSlug: value || undefined });
              }}
              options={styles.map((style) => style.slug)}
              placeholder="跟随角色/默认"
              value={shot.skillSlug ?? ""}
            />
          )}
        </FormField>
      </div>

      {/* Description */}
      <Textarea
        className="field-sizing-normal border-border bg-bg text-ink placeholder:text-ink-muted focus-visible:border-primary mt-2 min-h-0 rounded-md px-2 py-1.5 text-xs"
        onChange={(event) => {
          onUpdate(shot.id, { description: event.target.value });
        }}
        placeholder="画面描述（留空则使用场景动作描述）"
        rows={2}
        value={shot.description}
      />

      {/* 角色多选 */}
      {characters.length > 0 && (
        <div className="mt-2">
          <span className="text-ink-muted mb-1 block text-xs">出场角色</span>
          <div className="flex flex-wrap gap-1.5">
            {characters.map((character) => {
              const on = shot.characterIds.includes(character.id);
              return (
                <Button
                  className="h-auto min-h-6 min-w-6 rounded-full px-2 py-0.5"
                  key={character.id}
                  onClick={() => {
                    onUpdate(shot.id, {
                      characterIds: on
                        ? shot.characterIds.filter((id) => id !== character.id)
                        : [...shot.characterIds, character.id],
                    });
                  }}
                  size="xs"
                  variant={on ? "default" : "outline"}
                >
                  {character.name || "未命名"}
                </Button>
              );
            })}
          </div>
        </div>
      )}

      {/* Prompt preview：派生读数默认折叠，主编辑区留给描述与角色；润色入口放在
          触发行右侧（始终可见），错误与关联角色留在面板外。 */}
      <div className="bg-subtle mt-3 rounded-lg p-3">
        <Disclosure
          className="text-ink-muted text-xs font-medium"
          marker="caret"
          panelClassName="basis-full"
          rootClassName="flex flex-wrap items-center gap-2"
          trailing={
            onPolish && (
              <Hint label="用模型润色为更有画面感的提示词" wrap>
                <Button
                  className="text-primary-strong hover:bg-primary/10 text-3xs h-auto min-h-6 rounded px-1.5 py-0.5"
                  disabled={polishBusy}
                  onClick={onPolish}
                  size="xs"
                  variant="ghost"
                >
                  {polishBusy === true ? (
                    "润色中…"
                  ) : (
                    <>
                      <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={16} />
                      AI 润色
                    </>
                  )}
                </Button>
              </Hint>
            )
          }
          trigger="生图提示词（自动合成）"
        >
          <p className="text-ink/80 mt-1 text-xs leading-relaxed wrap-break-word">
            {shot.prompt || "填写描述后自动生成…"}
          </p>
        </Disclosure>
        {polishError !== undefined && polishError !== null && polishError !== "" && (
          <p className="text-danger-strong text-2xs mt-1">{polishError}</p>
        )}
        {linkedChars.length > 0 && (
          <p className="text-primary-strong/70 mt-1 text-xs">
            关联角色：
            {linkedChars.map((linkedChar) => linkedChar.name || "未命名").join("、")}
          </p>
        )}
      </div>

      {/* 分镜阶段只管提示词与编辑（#5528）：出图统一在「镜头生图」页签完成，
          这里不再渲染生成按钮 / 进度 / 图片，避免两处语义重复与画面挤占。 */}
    </div>
  );
};
