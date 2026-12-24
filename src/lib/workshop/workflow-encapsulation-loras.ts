/* ── 角色 LoRA 对外值 → 契约口值（纯函数，封装层的拆分件）──
 *
 * 多角色镜头支持多 LoRA：首槽沿用 `lora-name` / `lora-strength`，后续依次使用
 * `lora-name-2` / `lora-strength-2`…（与参考图的多槽口径一致）。工作流只提供了
 * 若干槽位时按出场顺序截断，并把截断结果写进 warnings（不静默丢）。
 */
import { loraSlotIndex } from "~/lib/workflow/workflow-exposed-params";
import type { WorkshopExposedValues } from "./workflow-encapsulation-types";

type LoraValue = {
  name: string;
  strength?: number;
};

function explicitLoras(values: WorkshopExposedValues): Array<LoraValue> {
  const raw = values.loras ?? [];
  const out: Array<LoraValue> = [];
  for (const item of raw) {
    const name = item.name.trim();
    if (name === "") {
      continue;
    }
    const strength =
      typeof item.strength === "number" && Number.isFinite(item.strength) ? item.strength : 1;
    out.push({ name, strength });
  }
  return out;
}

function legacyLora(values: WorkshopExposedValues): Array<LoraValue> {
  const name = values.loraName?.trim() ?? "";
  if (name === "") {
    return [];
  }
  return [
    {
      name,
      ...(values.loraStrength === undefined ? {} : { strength: values.loraStrength }),
    },
  ];
}

function loraSlotsOf(entries: ReadonlyArray<{ cls: string; id: string }>): {
  names: Array<number>;
  strengths: Set<number>;
} {
  const nameSlots = new Set<number>();
  const strengthSlots = new Set<number>();
  for (const entry of entries) {
    if (entry.cls !== "lora-name" && entry.cls !== "lora-strength") {
      continue;
    }
    const slot = loraSlotIndex(entry.id);
    if (slot === 0) {
      continue;
    }
    if (entry.cls === "lora-name") {
      nameSlots.add(slot);
    } else {
      strengthSlots.add(slot);
    }
  }
  return {
    names: [...nameSlots].sort((left, right) => left - right),
    strengths: strengthSlots,
  };
}

function loraWarning(loras: ReadonlyArray<LoraValue>, slots: ReadonlyArray<number>): string | null {
  if (loras.length <= slots.length) {
    return null;
  }
  const dropped = loras.slice(slots.length).map((item) => item.name);
  if (slots.length === 0) {
    return `工作流没有可用的角色 LoRA 槽位，已忽略 ${dropped.length} 个角色 LoRA：${dropped.join("、")}`;
  }
  return `工作流只提供 ${slots.length} 个角色 LoRA 槽位，已按出场顺序应用前 ${slots.length} 个，忽略 ${dropped.length} 个：${dropped.join("、")}`;
}

/** 把 LoRA 值写入 `toContractValues` 的结果对象；契约槽不足时追加 warning。 */
export function assignLoraContractValues(
  out: Record<string, unknown>,
  values: WorkshopExposedValues,
  entries: ReadonlyArray<{ cls: string; id: string }>,
  warnings: Array<string>,
): void {
  const hasExplicit = values.loras !== undefined && values.loras.length > 0;
  const loras = hasExplicit ? explicitLoras(values) : legacyLora(values);
  if (loras.length === 0) {
    return;
  }
  if (!hasExplicit) {
    /* 旧单值调用方的精确兼容：未给强度时不下发 lora-strength（用工作流图内值）。 */
    const legacy = loras[0];
    if (legacy === undefined) {
      return;
    }
    out["lora-name"] = legacy.name;
    if (legacy.strength !== undefined) {
      out["lora-strength"] = legacy.strength;
    }
    return;
  }
  const slots = loraSlotsOf(entries);
  const applied = loras.slice(0, slots.names.length);
  applied.forEach((lora, index) => {
    const slot = slots.names[index];
    if (slot === undefined) {
      return;
    }
    const suffix = slot === 1 ? "" : `-${slot}`;
    out[`lora-name${suffix}`] = lora.name;
    if (slots.strengths.has(slot) && lora.strength !== undefined) {
      out[`lora-strength${suffix}`] = lora.strength;
    }
  });
  const warning = loraWarning(loras, slots.names);
  if (warning !== null) {
    warnings.push(warning);
  }
}
