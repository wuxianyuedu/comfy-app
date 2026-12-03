/**
 * 应用内置模型标签注册表（#5695）：纯数据校验。
 * 不依赖数据库 / 文件系统。
 */
import { describe, expect, it } from "vitest";

import {
  BUILTIN_MODEL_TAG_NAMES,
  isBuiltinModelTagName,
  parseBuiltinModelTagRegistry,
} from "./builtin-model-tags";

describe("内置模型标签注册表", () => {
  it("仓库里的注册表能通过校验", () => {
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: BUILTIN_MODEL_TAG_NAMES })).toEqual({
      version: 1,
      tags: BUILTIN_MODEL_TAG_NAMES,
    });
  });

  it("空表合法（还没录入任何内置标签）", () => {
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: [] })).toEqual({
      version: 1,
      tags: [],
    });
  });

  it("版本 / 非字符串 / 空名 / 超长 / 大小写重名都判坏", () => {
    expect(parseBuiltinModelTagRegistry({ version: 2, tags: [] })).toBeNull();
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: [1] })).toBeNull();
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: ["  "] })).toBeNull();
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: ["x".repeat(65)] })).toBeNull();
    expect(parseBuiltinModelTagRegistry({ version: 1, tags: ["Same", "same"] })).toBeNull();
  });

  it("名称分类是精确匹配", () => {
    expect(isBuiltinModelTagName("MiniMax H3 Image")).toBe(true);
    expect(isBuiltinModelTagName("minimax h3 image")).toBe(false);
    expect(isBuiltinModelTagName("z-image")).toBe(false);
  });
});
