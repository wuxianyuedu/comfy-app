import { isProjectType, PROJECT_TYPES, type ProjectType } from "./types";

/** 写侧严格校验：给定值不在词表时直接报错并列出可选值；读侧 / 解析侧回落仍走 `isProjectType`。 */
export function parseProjectType(v: string): ProjectType {
  if (isProjectType(v)) {
    return v;
  }
  throw new Error(
    `项目类型无效：${v === "" ? "（空值）" : v}（可选值：${PROJECT_TYPES.join(" / ")}）`,
  );
}
