"use client";

// 参考图职责与禁带分区内容体（ISSUE #5327）：每张参考图逐槽选职责，显示该职责默认禁带项，
// 并预览注入提示词的「槽位 ↔ 职责 ↔ 不采用」注解。纯展示 + 回调上抛。

import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import {
  MAX_REFERENCE_IMAGES,
  normalizeReferenceRoles,
  REFERENCE_ROLES,
  referenceRoleAnnotation,
  roleAvoidOf,
  type ReferenceRole,
} from "~/lib/workshop/reference-roles";
import { comfyImageUrl } from "~/lib/media/media-url";

const ROLE_LABELS: Record<ReferenceRole, string> = {
  background: "背景",
  identity: "身份",
  performance: "表演",
  prop: "道具",
  texture: "质感",
  wardrobe: "服装",
};

export type ShotReferenceRolesSectionProps = {
  /** 参考图文件名列表（与槽位顺序一致）。 */
  images: ReadonlyArray<string>;
  /** 写回 shot.referenceRoles。 */
  onChange: (roles: Array<ReferenceRole>) => void;
  /** 外来职责列表（缺项按 identity，多余截断）。 */
  rawRoles: unknown;
};

export const ShotReferenceRolesSection = ({
  images,
  onChange,
  rawRoles,
}: ShotReferenceRolesSectionProps) => {
  const slots = images.slice(0, MAX_REFERENCE_IMAGES);
  const roles = normalizeReferenceRoles(rawRoles, slots.length);
  if (slots.length === 0) {
    return (
      <p className="text-ink-soft text-2xs">
        还没有镜头级参考图；先在「参考图与职责」上传，再逐张指定职责。
      </p>
    );
  }

  const setRole = (index: number, role: ReferenceRole) => {
    const next = [...roles];
    next[index] = role;
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-soft text-2xs leading-relaxed">
        一张图只负责一件事；禁带项写明「不采用什么」，防素材污染。缺省按身份处理。
      </p>
      {slots.map((filename, index) => {
        const role = roles[index] ?? "identity";
        return (
          <div
            className="border-border bg-surface flex flex-col gap-1.5 rounded-lg border p-2"
            key={filename + index}
          >
            <div className="flex items-center gap-2">
              <span className="text-ink-bright text-3xs w-5 shrink-0 tabular-nums">
                #{index + 1}
              </span>
              <MediaThumbnail
                alt={`参考图 ${index + 1}`}
                className="border-border size-9 shrink-0 rounded object-cover"
                src={comfyImageUrl({ filename, type: "input" }) ?? null}
              />
              <div className="flex flex-wrap items-center gap-1">
                {REFERENCE_ROLES.map((value) => (
                  <SelectChip
                    className="text-3xs"
                    key={value}
                    onClick={() => {
                      setRole(index, value);
                    }}
                    selected={role === value}
                    shape="segment"
                  >
                    {ROLE_LABELS[value]}
                  </SelectChip>
                ))}
              </div>
            </div>
            <p className="text-faint text-3xs">不采用：{roleAvoidOf(role)}</p>
          </div>
        );
      })}
      <div className="bg-subtle rounded-md p-2">
        <p className="text-ink-muted text-3xs mb-1">提示词注解预览</p>
        <p className="text-ink/80 text-3xs leading-relaxed wrap-break-word">
          {referenceRoleAnnotation(roles, true)}
        </p>
      </div>
    </div>
  );
};
