"use client";

/**
 * 角色设计器里三件**纯展示件**与两条属性字符串小工具
 * （`CharacterDesigner` 的拆分件）。
 *
 * 从主文件切出的理由：主组件是「列表 + 卡编辑 + 生成/提取编排」三段合一，
 * 顶到行数与函数长度两条硬口径；这三件各自只吃 props、回调往外抛，与编排无关，
 * 且属性字符串的拆并要在卡编辑与列表摘要两处同口径。
 */

import { clamp } from "~/lib/clamp";
import { numberHandler, textHandler } from "~/lib/form-props";
import { SelectMenu } from "~/components/ui/select-menu";
import { Skeleton } from "~/components/ui/skeleton";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { CHARACTER_ATTRIBUTES, type AttributeOptionSet } from "~/lib/workshop/character-options";
import type { Character } from "~/lib/workshop/types";

export function splitAttr(text: string | undefined | null): Array<string> {
  return (text ?? "")
    .split(/[、,，，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}
/** 把下拉选项数组合并回角色描述字符串 */
export function joinAttr(items: Array<string>): string {
  return items.join("、");
}

/** 取某属性维度的配置（服装/外貌/性格/气质/风格） */
export function attrSet(id: string): AttributeOptionSet {
  /* 「找不到就用首项」：首项与表的非空性是同一件事，
   * 抽取一次即可（`CHARACTER_ATTRIBUTES` 是常量，必有首项）。 */
  const fallback = CHARACTER_ATTRIBUTES[0];
  return CHARACTER_ATTRIBUTES.find((a) => a.id === id) ?? fallback;
}

/** 角色的 LoRA 绑定块（绑定下拉 + 强度输入）：从主组件切出（函数长度硬闸，§12.13）。 */
export const CharacterLoraBinding = ({
  character,
  loraFiles,
  lorasLoading,
  update,
}: {
  character: Character;
  loraFiles: Array<string>;
  lorasLoading: boolean;
  update: (id: string, patch: Partial<Character>) => void;
}) => {
  return (
    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_96px]">
      <div>
        <span className="text-ink-muted mb-1 block text-xs">绑定 LoRA（可选）</span>
        {lorasLoading ? (
          /* 骨架条（ISSUE #4749）：LoRA 清单加载中的触发器占位；文案与另两处
           * 「进行中」同用 primary（#5950）。 */
          <div className="flex flex-col gap-1.5">
            <span className="text-primary-strong text-2xs">正在读取 LoRA 清单…</span>
            <Skeleton className="h-9 w-full rounded-md" />
          </div>
        ) : (
          <SelectMenu
            className="border-border! bg-subtle! text-sm"
            onChange={(value) => {
              update(character.id, {
                loraName: value || undefined,
                ...(value ? {} : { loraStrength: undefined }),
              });
            }}
            options={loraFiles}
            placeholder="不绑定（用工作流图内配置）"
            value={character.loraName ?? ""}
          />
        )}
      </div>
      {character.loraName !== undefined && character.loraName !== "" && (
        <div>
          <span className="text-ink-muted mb-1 block text-xs">强度</span>
          <Input
            disabled={!character.loraName}
            inputMode="decimal"
            onChange={numberHandler((v) => {
              update(character.id, {
                loraStrength: clamp(v, 0, 2),
              });
            }, 1)}
            value={character.loraStrength === undefined ? "1" : String(character.loraStrength)}
          />
        </div>
      )}
    </div>
  );
};

/** 左列的角色行：缩略图 / 名字 / 一句描述，负责「当前在编辑谁」与快速切换。

 *  纯展示 + 回调，不取数。 */
export const CharacterListRow = ({
  character,
  index,
  onSelect,
  selected,
}: {
  character: Character;
  index: number;
  onSelect: () => void;
  selected: boolean;
}) => {
  /* 先滤掉空项再 trim：`Character` 的这两个字段在类型上是必有串，但旧项目里
   * 保存的角色可能没有它们（同 `splitAttr` 上面那条注释），所以按「缺失即跳过」
   * 处理，而不是在 `?.` 上打防御。 */
  const summary = [character.ageGender, character.costume]
    .filter((part): part is string => Boolean(part))
    .map((part) => part.trim())
    .join(" · ");
  const portraitUrl = character.portraitUrl?.trim() ?? "";
  return (
    <Button
      aria-current={selected ? "true" : undefined}
      aria-label={`选择角色 ${character.name || "未命名角色"}`}
      className={[
        "flex h-auto w-full items-center justify-start gap-2.5 rounded-lg border px-2 py-2 text-left font-normal transition-colors",
        selected
          ? "u-selection bg-surface hover:bg-subtle"
          : "border-transparent hover:bg-subtle focus-visible:border-border",
      ].join(" ")}
      onClick={onSelect}
      type="button"
      variant="ghost"
    >
      {portraitUrl === "" ? (
        <span className="bg-subtle text-ink-faint text-2xs grid size-10 shrink-0 place-items-center rounded-md tabular-nums">
          {String(index).padStart(2, "0")}
        </span>
      ) : (
        <MediaThumbnail
          alt=""
          className="border-border size-10 shrink-0 rounded-md border object-cover"
          src={portraitUrl}
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="text-ink block truncate text-xs font-medium">
          {character.name || "未命名角色"}
        </span>
        <span className="text-ink-muted text-2xs block truncate">
          {summary || "待补充角色描述"}
        </span>
      </span>
    </Button>
  );
};

export const Field = ({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  onChange: (v: string) => void;
  placeholder?: string;
  value: string;
}) => {
  return (
    <FormField label={label} labelClassName="text-ink-muted mb-1 text-xs">
      {(a11y) => (
        <input
          {...a11y}
          className="border-border bg-bg focus:border-primary w-full rounded-md border px-2 py-1.5 text-xs outline-none"
          onChange={textHandler(onChange)}
          placeholder={placeholder}
          value={value}
        />
      )}
    </FormField>
  );
};
