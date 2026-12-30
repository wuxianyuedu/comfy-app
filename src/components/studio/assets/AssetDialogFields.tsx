"use client";

/**
 * 资产入库弹窗共用的归属 / 项目 / 分类与子目录字段。
 * `AssetUploadDialog` 与 `AddToAssetLibraryDialog` 复用同一组表单控件，
 * 子目录错误文案同源（与服务端 `normalizeFolderPath` 同规则）。
 */
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "~/components/ui/radio-group";
import { SelectChip } from "~/components/ui/select-chip";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import {
  ASSET_CATEGORIES,
  ASSET_SCOPES,
  assetCategoryLabel,
  isAssetScopeKey,
  type AssetCategoryKey,
  type AssetScopeKey,
} from "./asset-categories";

export const ASSET_SUBDIR_ERROR_TEXT =
  "子目录路径不合法：每段不能为空、不能是 . 或 ..、不能含控制字符、单段不超过 60 字、总长不超过 120 字";

export type AssetProjectOption = { id: string; name: string };

export const AssetScopeField = ({
  idPrefix,
  onChange,
  value,
}: {
  idPrefix: string;
  onChange: (scope: AssetScopeKey) => void;
  value: AssetScopeKey;
}) => (
  <div className="flex flex-col gap-2">
    <p className="text-ink-soft text-sm font-semibold">① 选择归属</p>
    <RadioGroup
      className="grid grid-cols-2 gap-3"
      onValueChange={(next) => {
        const nextValue = String(next);
        if (isAssetScopeKey(nextValue)) {
          onChange(nextValue);
        }
      }}
      value={value}
    >
      {ASSET_SCOPES.map((option) => {
        const active = value === option.key;
        return (
          <Label
            className={cn(
              "flex cursor-pointer flex-col gap-1.5 rounded-xl border p-3 text-left transition-colors",
              active
                ? "border-selection-edge bg-selection-tone"
                : "border-border-subtle hover:bg-subtle",
            )}
            htmlFor={`${idPrefix}-scope-${option.key}`}
            key={option.key}
          >
            <span className="flex items-center gap-2">
              <RadioGroupItem id={`${idPrefix}-scope-${option.key}`} value={option.key} />
              <span className="text-ink-strong text-sm font-medium">{option.label}</span>
            </span>
            <span className="text-ink-fainter text-xs">{option.hint}</span>
          </Label>
        );
      })}
    </RadioGroup>
  </div>
);

export const AssetProjectField = ({
  activeProject,
  onChangeProject,
  onUsePublic,
  projectId,
  projects,
}: {
  activeProject: AssetProjectOption | null;
  onChangeProject: (projectId: string) => void;
  onUsePublic: () => void;
  projectId: string;
  projects: ReadonlyArray<AssetProjectOption>;
}) => (
  <div className="flex flex-col gap-2">
    <p className="text-ink-soft text-sm font-semibold">② 选择项目</p>
    <NativeSelect
      aria-label="选择所属项目"
      className="w-full"
      onChange={(event) => {
        onChangeProject(event.target.value);
      }}
      value={projectId}
    >
      <NativeSelectOption value="">请选择项目…</NativeSelectOption>
      {projects.map((project) => (
        <NativeSelectOption key={project.id} value={project.id}>
          {project.name}
        </NativeSelectOption>
      ))}
    </NativeSelect>
    {projects.length === 0 ? (
      /* 「项目资产」在没有可用项目时本是一条死路（canSubmit 因 projectId 为空恒
         false、主按钮 disabled 却无解释）——给原因与替代出口。 */
      <div className="border-warning/30 bg-warning/10 text-warning-strong flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
        <span>当前没有可选项目；可先创建并推送项目，或改选「公共资产」。</span>
        <Button onClick={onUsePublic} size="xs" variant="outline">
          改选公共资产
        </Button>
      </div>
    ) : (
      projectId !== "" &&
      activeProject !== null && (
        <p className="text-ink-fainter text-2xs">已选：{activeProject.name}</p>
      )
    )}
  </div>
);

export const AssetCategorySubdirField = ({
  category,
  idPrefix,
  onCategoryChange,
  onSubdirChange,
  subdirInvalid,
  subdirValue,
  title,
}: {
  category: AssetCategoryKey;
  idPrefix: string;
  onCategoryChange: (category: AssetCategoryKey) => void;
  onSubdirChange: (value: string) => void;
  subdirInvalid: boolean;
  subdirValue: string;
  title: string;
}) => (
  <div className="flex flex-col gap-2">
    <p className="text-ink-soft text-sm font-semibold">{title}</p>
    <div aria-label="选择分类" className="flex flex-wrap gap-2" role="radiogroup">
      {ASSET_CATEGORIES.map((option) => (
        <SelectChip
          key={option.key}
          onClick={() => {
            onCategoryChange(option.key);
          }}
          selected={category === option.key}
          shape="pill"
        >
          <span>{assetCategoryLabel(option.key)}</span>
        </SelectChip>
      ))}
    </div>
    <FieldLabel className="text-ink-fainter text-2xs" htmlFor={`${idPrefix}-subdir`}>
      子目录（可选）
    </FieldLabel>
    <Input
      aria-invalid={subdirInvalid}
      id={`${idPrefix}-subdir`}
      onChange={(event) => {
        onSubdirChange(event.target.value);
      }}
      placeholder="例如：街景 / 雨夜（留空存入分类根目录）"
      value={subdirValue}
    />
    {subdirInvalid && (
      <p className="text-destructive text-2xs" role="alert">
        {ASSET_SUBDIR_ERROR_TEXT}
      </p>
    )}
  </div>
);
