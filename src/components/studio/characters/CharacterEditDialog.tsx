"use client";

/**
 * `CharacterEditDialog` — 手工创建 / 编辑角色档案（ISSUE #5009）：
 * `characterLibrary.create` / `characterLibrary.update` 的界面消费方。
 * 新建走**两步**（#6107，规范 03 §3.16.2 第 6 条：表单先问元信息）：
 * 第一步只问用途 / 风格方向，第二步才是名字与详细描述；
 * 编辑时名字锁定（名字是 (用户, 名字) 唯一键，改名走单独诉求），
 * 描述改动后标签由服务端重提。
 */
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";

import { CharacterDialogShell } from "./CharacterDialogShell";

/** 手工建档的表单值（create / update 共用一份形状）。 */
export type CharacterFormValues = {
  archetype: string;
  description: string;
  gender: string;
  name: string;
};

export type CharacterEditDialogProps = {
  /** 编辑目标（详情行）；null / 缺省 = 新建。 */
  initial?: { archetype: string; description: string; gender: string; name: string } | null;
  onClose: () => void;
  /** 提交（create 或 update 由调用方按 initial 有无分流）；成功返回 true 以关弹窗。 */
  onSubmit: (values: CharacterFormValues) => Promise<boolean>;
  open: boolean;
  pending: boolean;
};

const GENDER_OPTIONS = ["女", "男", "不公开"] as const;
/** 第一步的元信息：这个角色是干什么用的 / 走哪种画风。 */
const PURPOSE_OPTIONS = ["主角", "配角", "场景用"] as const;
const STYLE_OPTIONS = ["日系动漫", "国风", "欧美卡通", "写实"] as const;

type Purpose = (typeof PURPOSE_OPTIONS)[number];
type StyleDirection = (typeof STYLE_OPTIONS)[number];

/** 用途 → 原型建议（第二步预填，可改）。 */
const ARCHETYPE_SUGGESTION: Record<Purpose, string> = {
  主角: "主角",
  配角: "配角",
  场景用: "场景 NPC",
};

/** 风格方向 → 描述框占位例（第二步的写作提示，随第一步的选择变）。 */
const DESCRIPTION_PLACEHOLDER: Record<StyleDirection, string> = {
  日系动漫:
    "例：银白色的长发梳成双马尾，金色的瞳孔，头顶猫耳；性格傲娇，穿水手服；能召唤星光护盾……",
  国风: "例：乌发挽髻，丹凤眼；襦裙广袖；性格清冷；擅抚琴驭风，剑穗随身……",
  欧美卡通: "例：夸张圆脸大眼睛，戴棒球帽；背带裤；性格开朗；用巨型棒棒糖当武器……",
  写实: "例：短发，棕色眼睛，脸上有雀斑；工装夹克；性格沉稳；擅长机械维修……",
};

export const CharacterEditDialog = ({
  initial = null,
  onClose,
  onSubmit,
  open,
  pending,
}: CharacterEditDialogProps) => {
  const [name, setName] = useState(initial?.name ?? "");
  const [archetype, setArchetype] = useState(initial?.archetype ?? "");
  const [gender, setGender] = useState(initial?.gender ?? GENDER_OPTIONS[0]);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [purpose, setPurpose] = useState<Purpose>(PURPOSE_OPTIONS[0]);
  const [styleDirection, setStyleDirection] = useState<StyleDirection>(STYLE_OPTIONS[0]);
  /* 编辑没有「第一步」：已有档案直接看全文；新建先问元信息。 */
  const editing = initial !== null;
  const [step, setStep] = useState<"meta" | "detail">(editing ? "detail" : "meta");
  const metaStep = !editing && step === "meta";

  const submitDisabled = metaStep
    ? pending
    : pending || name.trim() === "" || description.trim() === "";

  return (
    <CharacterDialogShell
      description={
        metaStep
          ? "先说说这个角色是干什么用的、走哪种画风；下一步再填名字与详细描述。"
          : "描述越具体，提取出的特征标签越准，生成的立绘也越贴设定（外形 / 发色发型 / 瞳色 / 服饰 / 配饰 / 性格 / 能力 / 背景）。"
      }
      onClose={onClose}
      onSubmit={() => {
        if (metaStep) {
          /* 元信息 → 第二步的预填：原型留空才写建议，不覆盖用户已经写过的值。 */
          if (archetype.trim() === "") {
            setArchetype(ARCHETYPE_SUGGESTION[purpose]);
          }
          setStep("detail");
          return;
        }
        void onSubmit({
          archetype: archetype.trim(),
          description: description.trim(),
          gender,
          name: name.trim(),
        });
      }}
      open={open}
      pending={pending}
      submitDisabled={submitDisabled}
      submitLabel={metaStep ? "下一步：填写档案" : editing ? "保存修改" : "创建角色"}
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      title={editing ? `编辑角色「${initial?.name ?? ""}」` : "新建角色"}
      width="max-w-xl"
    >
      {metaStep ? (
        <div className="flex flex-col gap-3">
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">这个角色是干什么用的</p>
            <div aria-label="角色用途" className="flex flex-wrap gap-1.5" role="radiogroup">
              {PURPOSE_OPTIONS.map((option) => (
                <SelectChip
                  key={option}
                  onClick={() => {
                    setPurpose(option);
                  }}
                  selected={purpose === option}
                  shape="pill"
                >
                  <span>{option}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">风格方向</p>
            <div aria-label="风格方向" className="flex flex-wrap gap-1.5" role="radiogroup">
              {STYLE_OPTIONS.map((option) => (
                <SelectChip
                  key={option}
                  onClick={() => {
                    setStyleDirection(option);
                  }}
                  selected={styleDirection === option}
                  shape="pill"
                >
                  <span>{option}</span>
                </SelectChip>
              ))}
            </div>
            <p className="text-ink-fainter text-2xs mt-1.5">
              决定下一步描述框的写作示例；档案字段不因它改动。
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {!editing && (
            <Button
              className="text-ink-fainter self-start"
              onClick={() => {
                setStep("meta");
              }}
              size="xs"
              type="button"
              variant="ghost"
            >
              ← 上一步
            </Button>
          )}
          <FieldLabel className="flex flex-col gap-1">
            <span className="text-ink-strong text-xs font-medium">名字</span>
            <Input
              aria-label="角色名"
              className="h-8 text-xs"
              disabled={editing}
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="如：樱井小樱"
              value={name}
            />
          </FieldLabel>
          <FieldLabel className="flex flex-col gap-1">
            <span className="text-ink-strong text-xs font-medium">原型 / 职业</span>
            <Input
              aria-label="原型或职业"
              className="h-8 text-xs"
              onChange={(event) => {
                setArchetype(event.target.value);
              }}
              placeholder="如：魔法少女 / 机甲驾驶员 / 巫女"
              value={archetype}
            />
          </FieldLabel>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">性别</p>
            <div className="flex flex-wrap gap-1.5">
              {GENDER_OPTIONS.map((option) => (
                <SelectChip
                  key={option}
                  onClick={() => {
                    setGender(option);
                  }}
                  selected={gender === option}
                  shape="pill"
                >
                  <span>{option}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <FieldLabel className="flex flex-col gap-1">
            <span className="text-ink-strong text-xs font-medium">详细描述</span>
            <Textarea
              aria-label="角色详细描述"
              className="custom-scrollbar min-h-28 text-xs"
              onChange={(event) => {
                setDescription(event.target.value);
              }}
              placeholder={DESCRIPTION_PLACEHOLDER[styleDirection]}
              value={description}
            />
          </FieldLabel>
        </div>
      )}
    </CharacterDialogShell>
  );
};
