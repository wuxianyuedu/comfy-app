/**
 * 应用内置模型标签注册表（#5695）：纯数据 + 校验，不碰 DB。
 *
 * 与用户编辑的标签同一张 `workflowModelTag` 表，靠**名称**分类：注册表里有的名字
 * 就是「应用内置」（随应用发布、不可改名 / 删除），其余都是用户标签。
 * 不新增数据库列 —— 注册表是分类的唯一出处，升级时同一名字自动归入内置组。
 *
 * 开发检出的「增加内置模型」会写 JSON 文件；读取侧走 `builtin-model-tags.server`
 * （现读磁盘、正式包回落编译进包的这份）。
 */
import { isPlainRecord, isUnknownArray } from "~/lib/is-record";

import fallbackRegistry from "./builtin-model-tags.json";

export type BuiltinModelTagRegistry = {
  tags: Array<string>;
  version: 1;
};

/** 标签名长度上限与用户标签一致（`workflowModel.create` 的 zod 校验）。 */
const NAME_MAX = 64;

/** 把 JSON 值收窄成注册表；任何一条不合法整份返回 null（坏文件不静默降级）。 */
export function parseBuiltinModelTagRegistry(value: unknown): BuiltinModelTagRegistry | null {
  if (!isPlainRecord(value) || value["version"] !== 1 || !isUnknownArray(value["tags"])) {
    return null;
  }
  const tags: Array<string> = [];
  const seen = new Set<string>();
  for (const entry of value["tags"]) {
    if (typeof entry !== "string") {
      return null;
    }
    const name = entry.trim();
    if (name === "" || name.length > NAME_MAX) {
      return null;
    }
    /* 注册表里同名（大小写不敏感）会让「哪一条是内置」说不清，直接判坏。 */
    const key = name.toLowerCase();
    if (seen.has(key)) {
      return null;
    }
    seen.add(key);
    tags.push(name);
  }
  return { version: 1, tags };
}

/** 编译进包的备份（正式包读不到 `src/` 时用它）。数据坏 = 仓库问题，模块加载即报。 */
const FALLBACK: BuiltinModelTagRegistry = (() => {
  const parsed = parseBuiltinModelTagRegistry(fallbackRegistry);
  if (parsed === null) {
    throw new Error("内置模型标签注册表（builtin-model-tags.json）不合法");
  }
  return parsed;
})();

/** 内置标签名清单（无顺序语义；界面按名称排序渲染）。 */
export const BUILTIN_MODEL_TAG_NAMES: ReadonlyArray<string> = FALLBACK.tags;

/** 这个名字是不是应用内置标签（精确匹配；大小写不同视为两个名字）。 */
export function isBuiltinModelTagName(name: string): boolean {
  return BUILTIN_MODEL_TAG_NAMES.includes(name);
}
