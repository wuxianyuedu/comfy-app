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
  builtinProvidersToDoc,
  isBuiltinModelId,
  isBuiltinProviderId,
  parseBuiltinProvidersDoc,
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

  /* ISSUE #5880：注册表的数据住在 `builtin-providers.json`，而三种读者
   * （开发检出现读 / 桌包静态快照 / 界面上「保存为预置」写回）都过同一把尺。
   * 这一组钉住「写出去再读回来就是原来那一份」—— 漂移的表现是「界面上保存的
   * 东西重启后少了半截」。 */
  it("注册表 → 基线文件 → 注册表是恒等映射（差异字段一格不丢）", () => {
    const roundTripped = parseBuiltinProvidersDoc(
      JSON.parse(JSON.stringify(builtinProvidersToDoc(BUILTIN_PROVIDERS))) as unknown,
    );
    expect(roundTripped).toEqual(BUILTIN_PROVIDERS);
  });

  it("基线文件只写差异字段：与按名字推断逐字相同的格子不落盘", () => {
    const doc = builtinProvidersToDoc(BUILTIN_PROVIDERS);
    const agnes = doc.providers.find((entry) => entry.slug === "agnes");
    const flash = agnes?.models.find((model) => model.name === "agnes-2.5-flash");
    /* 推断得出来的窗口 / 输入类型不进文件 —— 否则上游推断规则一改，
     * 基线里那份陈旧副本就把它盖掉。`kind` 是例外：它决定基线形态，恒落盘。 */
    expect(flash).toEqual({ name: "agnes-2.5-flash", kind: "chat" });
    const o3 = doc.providers
      .find((entry) => entry.slug === "openai")
      ?.models.find((model) => model.name === "o3");
    expect(o3?.reasoningLevels).toEqual(["low", "medium", "high"]);
  });

  /* ISSUE #5880 现场读数：界面上点一次「保存为预置」，每条模型都长出一串
   * `"outputTypes": []` / `"reasoningLevels": []` —— 界面下发的是解析后的形状，
   * 而「没配」在那里就是 `[]`。空数组落进基线等于把「没配」写成「配成空」，
   * 还会把按名字推断出来的窗口 / 输入类型盖掉。 */
  it("空数组 / null 当「没配」：不落进基线，也不覆盖推断出来的值", () => {
    const doc = builtinProvidersToDoc([
      {
        id: builtinProviderId("t"),
        name: "T",
        baseUrl: "https://t.example",
        apiFormat: "chat-completions",
        models: [
          {
            id: builtinModelId("t", "m"),
            name: "m",
            kind: "chat",
            enabled: true,
            contextWindow: null,
            maxOutputTokens: null,
            inputTypes: ["text"],
            outputTypes: [],
            reasoningLevels: [],
          },
        ],
      },
    ]);
    const entry = doc.providers[0]?.models[0];
    expect(entry).toEqual({ name: "m", kind: "chat" });
    /* 读回来时推断值仍在（窗口按名字推断、输入类型是默认那份） —— 不是被空数组盖成空。 */
    const back = parseBuiltinProvidersDoc(JSON.parse(JSON.stringify(doc)) as unknown)[0]?.models[0];
    expect(back?.outputTypes).not.toEqual([]);
    expect(back?.inputTypes).toEqual(["text"]);
  });

  it("坏条目被丢弃而不是抛（半截文件不该打断整片预置）", () => {
    expect(parseBuiltinProvidersDoc(null)).toEqual([]);
    expect(parseBuiltinProvidersDoc({ providers: "nope" })).toEqual([]);
    expect(
      parseBuiltinProvidersDoc({
        providers: [
          { slug: "", name: "无名", baseUrl: "https://x.example", models: [{ name: "m" }] },
          { slug: "ok", name: "缺 models", baseUrl: "https://x.example", models: [] },
          { slug: "ok2", name: "好的一条", baseUrl: "https://x.example", models: [{ name: "m" }] },
        ],
      }).map((entry) => entry.id),
    ).toEqual(["builtin:provider:ok2"]);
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
