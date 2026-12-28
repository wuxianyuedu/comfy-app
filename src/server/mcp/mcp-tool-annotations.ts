import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

/** 本仓工具统一给出的三项布尔提示；三者必填，避免新增工具退回 MCP 规范缺省（只读=false、破坏性=true）。 */
export type McpToolAnnotations = ToolAnnotations & {
  destructiveHint: boolean;
  idempotentHint: boolean;
  readOnlyHint: boolean;
};

/** 纯读：不改库、不写文件、不排队（MCP 客户端可自动放行）。 */
export const READ_ONLY_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};

/** 破坏性写入：会删除、覆盖或中止已有内容；同参重复调用可能再次产生副作用。 */
export const DESTRUCTIVE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
};

/** 幂等的破坏性写入：覆盖 / 删除 / 取消类，但同参重复调用不再产生额外效果。 */
export const DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
};

/** 非破坏性写入：新增数据或改写单个字段，重复调用可能继续产生任务 / 版本。 */
export const WRITE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
};

/** 幂等的非破坏性写入：设置类，同参重复调用结果一致。 */
export const WRITE_IDEMPOTENT_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
};
