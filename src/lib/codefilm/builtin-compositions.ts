/** 构图模板（P4-D / L3）：内置枚举，合同只引 id。驱动按下述规则调整主体在画框中的位置。 */
import { z } from "zod";

export const COMPOSITION_IDS = [
  "rule_of_thirds",
  "center",
  "low_angle",
  "over_shoulder",
  "symmetry",
  "diagonal",
] as const;

export const compositionIdSchema = z.enum(COMPOSITION_IDS);
export type CompositionId = z.output<typeof compositionIdSchema>;
