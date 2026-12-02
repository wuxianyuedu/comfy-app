/**
 * 预置供应商注册表（ISSUE #5660）：数据自检 + 稳定 id 判据。
 * 种子入口在 `builtin-providers.server.ts`；本文件只判「写进库之前就能确定会坏」
 * 的形状，不依赖数据库。
 */
import { describe, expect, it } from "vitest";

import {
  BUILTIN_PROVIDERS,
  builtinModelId,
  builtinProviderId,
  builtinProviderProblems,
  isBuiltinModelId,
  isBuiltinProviderId,
} from "./builtin-providers";

describe("预置供应商注册表", () => {
  it("自检通过（id / 重名 / URL / 格式 / 用途）", () => {
    expect(builtinProviderProblems()).toEqual([]);
  });

  it("稳定 id 前缀是「预置」的唯一判据", () => {
    expect(builtinProviderId("agnes")).toBe("builtin:provider:agnes");
    expect(builtinModelId("agnes", "x")).toBe("builtin:model:agnes:x");
    expect(isBuiltinProviderId("builtin:provider:agnes")).toBe(true);
    expect(isBuiltinProviderId("user-provider")).toBe(false);
    expect(isBuiltinModelId("builtin:model:agnes:x")).toBe(true);
    expect(isBuiltinModelId("model-x")).toBe(false);
  });

  it("每个预置供应商至少有一个模型，且模型 id 都以供应商为前缀", () => {
    for (const provider of BUILTIN_PROVIDERS) {
      expect(provider.models.length).toBeGreaterThan(0);
      for (const model of provider.models) {
        expect(model.id.startsWith("builtin:model:")).toBe(true);
        expect(model.id).toContain(`:${model.name}`);
      }
    }
  });

  it("重名 / 非法 URL / 非法用途会被自检点名", () => {
    const problems = builtinProviderProblems([
      {
        id: "builtin:provider:a",
        name: "Same",
        baseUrl: "ftp://example.com",
        apiFormat: "chat-completions",
        models: [
          {
            id: "builtin:model:a:m",
            name: "m",
            kind: "chat",
            enabled: true,
            contextWindow: null,
            maxOutputTokens: null,
            inputTypes: ["text"],
          },
        ],
      },
      {
        id: "builtin:provider:b",
        name: "same",
        baseUrl: "https://example.com",
        apiFormat: "chat-completions",
        models: [
          {
            id: "builtin:model:b:m",
            name: "m",
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 故意喂非法 kind，判注册表自检能点名
            kind: "audio" as never,
            enabled: true,
            contextWindow: null,
            maxOutputTokens: null,
            inputTypes: ["text"],
          },
        ],
      },
    ]);
    expect(problems.join("\n")).toContain("Base URL 必须是 http/https");
    expect(problems.join("\n")).toContain("供应商名重复");
    expect(problems.join("\n")).toContain("模型名重复");
    expect(problems.join("\n")).toContain("模型用途不在白名单");
  });
});
