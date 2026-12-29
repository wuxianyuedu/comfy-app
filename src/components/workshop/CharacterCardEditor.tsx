"use client";

/**
 * 角色卡的**编辑面板**（`CharacterDesigner` 的拆分件）。
 *
 * 纯展示 + 回调：不取数、不写库，所有改动经 `onUpdate` 交回主组件。
 * 从主组件切出（§12.13 函数长度闸）。
 */

import {
  attrSet,
  CharacterLoraBinding,
  Field,
  joinAttr,
  splitAttr,
} from "./CharacterDesignerParts";
import { Hint } from "~/components/ui/hint";
import { SelectMenu } from "~/components/ui/select-menu";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { AttributeMultiSelect } from "~/components/workshop/AttributeMultiSelect";
import type { Character, StyleRef } from "~/lib/workshop/types";
import {
  CharacterPortraitStudio,
  type CharacterPortraitContext,
} from "~/components/workshop/CharacterPortraitStudio";
import { CharacterReviewButton } from "~/components/workshop/CharacterReviewButton";
import { CharacterPerformanceRef } from "~/components/workshop/CharacterPerformanceRef";
import { IndexDot } from "~/components/workshop/IndexDot";

type CharacterCardEditorProps = {
  aiBusy: boolean;
  character: Character;
  genBusy: boolean;
  index: number;
  loraFiles: Array<string>;
  lorasLoading: boolean;
  onPolish: () => void;
  onRemove: () => void;
  onUpdate: (patch: Partial<Character>) => void;
  portrait?: CharacterPortraitContext | undefined;
  styles: Array<StyleRef>;
};

/** 右列的角色编辑器：只渲染当前选中的角色，字段按语义分组。

 *  从主组件切出（§12.13 函数长度闸），不取数、不写库。 */
export const CharacterCardEditor = ({
  aiBusy,
  character,
  genBusy,
  index,
  loraFiles,
  lorasLoading,
  onPolish,
  onRemove,
  onUpdate,
  portrait,
  styles,
}: CharacterCardEditorProps) => {
  return (
    <section className="border-border bg-surface min-w-0 rounded-xl border">
      <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <IndexDot index={index} />
        <input
          aria-label="角色名"
          className="text-ink hover:border-border focus:border-primary min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold outline-none"
          onChange={(event) => {
            onUpdate({ name: event.target.value });
          }}
          placeholder="角色名"
          value={character.name}
        />
        <Hint label="用 LLM 补全外貌/服装/性格" wrap>
          <Button
            className="border-primary/40 text-primary-strong hover:bg-primary-soft h-auto rounded-md px-2 py-1"
            disabled={aiBusy || genBusy}
            onClick={onPolish}
            size="xs"
            variant="outline"
          >
            {aiBusy ? (
              "…"
            ) : (
              <>
                <Icon className="mr-1" data-icon="inline-start" name="sparkles" size={16} />
                AI 润色
              </>
            )}
          </Button>
        </Hint>
        <CharacterReviewButton character={character} />
        <Button
          aria-label="删除角色"
          className="text-ink-muted hover:text-danger-strong"
          onClick={onRemove}
          size="icon-sm"
          variant="ghost"
        >
          <Icon data-icon="inline-start" name="trash" size={16} />
        </Button>
      </div>

      <div className="p-4">
        {/* 角色卡 = 角色描述 + 定妆照（#4834）：描述字段统一在「角色描述」一组，
            生成出的提示词与定妆照在下面各自成块。 */}
        <p className="text-ink-muted text-2xs">角色描述</p>
        <div className="mt-1.5 grid gap-3 sm:grid-cols-2">
          <Field
            label="年龄/性别"
            onChange={(value) => {
              onUpdate({ ageGender: value });
            }}
            placeholder="25岁 女性"
            value={character.ageGender}
          />

          {/* 服装 / 外貌特征 / 性格 / 气质 / 风格 —— 穷举式多选下拉 */}
          <AttributeMultiSelect
            groups={attrSet("costume").groups}
            label={attrSet("costume").label}
            onChange={(items) => {
              onUpdate({ costume: joinAttr(items) });
            }}
            placeholder="如：唐装、风衣…"
            value={splitAttr(character.costume)}
          />
          <AttributeMultiSelect
            groups={attrSet("appearance").groups}
            label={attrSet("appearance").label}
            onChange={(items) => {
              onUpdate({ appearance: joinAttr(items) });
            }}
            placeholder="如：短发、双眼皮…"
            value={splitAttr(character.appearance)}
          />
          <AttributeMultiSelect
            groups={attrSet("personality").groups}
            label={attrSet("personality").label}
            onChange={(items) => {
              onUpdate({ personality: joinAttr(items) });
            }}
            placeholder="如：冷静、开朗…"
            value={splitAttr(character.personality)}
          />
          <AttributeMultiSelect
            groups={attrSet("temperament").groups}
            label={attrSet("temperament").label}
            onChange={(items) => {
              onUpdate({ temperament: joinAttr(items) });
            }}
            placeholder="如：清冷孤傲、知性…"
            value={splitAttr(character.temperament)}
          />
          <AttributeMultiSelect
            groups={attrSet("styleTags").groups}
            label={attrSet("styleTags").label}
            onChange={(items) => {
              onUpdate({ styleTags: items });
            }}
            placeholder="如：厚涂、国风…"
            /* 旧项目里保存的角色可能没有 `styleTags`（同 `splitAttr` 上面那条注释）：
             * 类型上它是必有数组，读侧仍按「缺就给空」兜底。 */
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
            value={character.styleTags ?? []}
          />
        </div>

        {/* 关联的风格技能 */}
        <div className="mt-3">
          <span className="text-ink-muted mb-1 block text-xs">艺术风格（Skill）</span>
          <SelectMenu
            className="border-border! bg-subtle! text-sm"
            labels={Object.fromEntries(
              styles.map((style) => [style.slug, `${style.icon} ${style.name}`]),
            )}
            onChange={(value) => {
              onUpdate({ skillSlug: value || undefined });
            }}
            options={styles.map((style) => style.slug)}
            placeholder="不指定（使用风格标签）"
            value={character.skillSlug ?? ""}
          />
        </div>

        {/* 绑定 LoRA（FR-QA-02③ · #2622）：值在提交时落到工作流的
            「lora-name」契约口（LoraLoader 的 lora_name）；工作流没连
            该口 → unmatched 提示，用其图内 LoRA 配置。 */}
        <CharacterLoraBinding
          character={character}
          loraFiles={loraFiles}
          lorasLoading={lorasLoading}
          update={(id, patch) => {
            if (id === character.id) {
              onUpdate(patch);
            }
          }}
        />

        {/* 生成出的提示词预览：默认折叠 —— 它是派生读数，不占主编辑区；
            展开后能看到正向与负向两份最终提示词。 */}
        <Disclosure
          className="text-ink-muted mt-3 text-xs font-medium"
          marker="caret"
          trigger="生成提示词预览（自动合成）"
        >
          <div className="bg-subtle mt-1.5 rounded-lg p-3">
            <p className="text-ink-muted text-2xs mb-1">正向提示词</p>
            <p className="text-ink/80 text-xs leading-relaxed wrap-break-word">
              {character.positivePrompt || "填写角色信息后自动生成…"}
            </p>
            {character.negativePrompt && (
              <p className="text-ink-muted/70 mt-2 text-xs leading-relaxed wrap-break-word">
                <span className="font-medium">负向：</span>
                {character.negativePrompt}
              </p>
            )}
          </div>
        </Disclosure>

        {/* 定妆照：按上方提示词生成 / 导入，多次结果留作候选供挑选 */}
        {portrait && <CharacterPortraitStudio character={character} portrait={portrait} />}

        {/* 表演参考（ISSUE #5325）：视频类参照，AI run 也会生成；人可在界面看 / 替换 / 清空 */}
        <CharacterPerformanceRef
          character={character}
          onUpdate={(id, patch) => {
            if (id === character.id) {
              onUpdate(patch);
            }
          }}
        />
      </div>
    </section>
  );
};
