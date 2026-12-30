import { z } from "zod";

/** 单条 note 译文（按原文 hash 持久化，随工作流行共享）。 */
export const workflowNoteTranslationEntrySchema = z.object({
  sourceHash: z.string().min(1),
  lang: z.literal("zh-CN"),
  text: z.string(),
  model: z.string().optional(),
  provider: z.enum(["local", "remote"]).optional(),
  translatedAt: z.string().optional(),
});

export type WorkflowNoteTranslationEntry = z.infer<typeof workflowNoteTranslationEntrySchema>;

/** 列里存的形状：hash -> entry。畸形按空处理。 */
export const workflowNoteTranslationsSchema = z.record(
  z.string(),
  workflowNoteTranslationEntrySchema,
);

export type WorkflowNoteTranslations = z.infer<typeof workflowNoteTranslationsSchema>;

/** 轻量稳定 hash（FNV-1a 32-bit，十六进制）——用于把 note 原文映射到译文槽位。 */
export function hashWorkflowNoteText(text: string): string {
  let hash = 0x81_1c_9d_c5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    // 乘以 FNV prime（32-bit）
    hash = Math.imul(hash, 0x01_00_01_93);
  }
  // 转无符号十六进制，固定长度
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** 解析 DB/JSON 里的译文列；畸形返回空对象（不抛）。 */
export function parseWorkflowNoteTranslations(value: unknown): WorkflowNoteTranslations {
  const parsed = workflowNoteTranslationsSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/** 按原文取已保存译文：hash 命中且正文 hash 一致才算有效。 */
export function getWorkflowNoteTranslation(
  value: unknown,
  text: string,
): WorkflowNoteTranslationEntry | null {
  const map = parseWorkflowNoteTranslations(value);
  const hash = hashWorkflowNoteText(text);
  const entry = map[hash];
  if (!entry) {
    return null;
  }
  // 双重校验：key 与记录里的 sourceHash 都要对上
  if (entry.sourceHash !== hash) {
    return null;
  }
  return entry;
}

/** 写入/覆盖一条译文（返回新 map，不改原对象）。 */
export function upsertWorkflowNoteTranslation(
  value: unknown,
  entry: WorkflowNoteTranslationEntry,
): WorkflowNoteTranslations {
  const map = parseWorkflowNoteTranslations(value);
  return { ...map, [entry.sourceHash]: entry };
}
