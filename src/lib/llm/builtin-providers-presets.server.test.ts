/**
 * 预置供应商基线的读写（ISSUE #5880）。
 *
 * 这一层的题目是「读到了哪一份、写回的是什么形状、什么时候大声失败」：
 *   ① 开发检出现读磁盘上的基线（界面上刚保存的那一条立刻生效，不必重启）；
 *   ② 坏文件 / 一条都不成立 ⇒ 回落编译进包的那份快照（预置整片消失是最坏的形态）；
 *   ③ 非开发检出**读快照、写大声失败**（正式包没有源码可写）；
 *   ④ 「保存为预置」只换这一条、其余供应商原样保留，且写回的是差异字段形状。
 *
 * 这里**真读写临时目录**（不 mock fs）：桩掉之后「读到了哪一份」就判不出来了。
 * `root` 参数就是为它留的；开发检出判据靠临时目录里的 `scripts/dev-launcher.mjs`。
 */
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BUILTIN_PROVIDERS,
  builtinModelId,
  builtinProviderId,
  parseBuiltinProvidersDoc,
} from "./builtin-providers";
import { BUILTIN_PROVIDERS_REL_PATH } from "./builtin-providers-path";
import {
  readBuiltinProviders,
  saveBuiltinProviderPreset,
} from "./builtin-providers-presets.server";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "builtin-providers-"));
  await fs.mkdir(path.join(root, "scripts"), { recursive: true });
  /* 开发检出判据是「检出里有启动编排器」，只判存在性。 */
  await fs.writeFile(path.join(root, "scripts", "dev-launcher.mjs"), "// stub\n", "utf8");
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

async function writeBaseline(text: string): Promise<string> {
  const file = path.join(root, BUILTIN_PROVIDERS_REL_PATH);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text, "utf8");
  return file;
}

describe("预置供应商基线读写（#5880）", () => {
  it("开发检出现读磁盘上的基线：改完立刻生效", async () => {
    await writeBaseline(
      JSON.stringify({
        version: 1,
        providers: [
          {
            slug: "one",
            name: "Only One",
            baseUrl: "https://one.example",
            apiFormat: "chat-completions",
            models: [{ name: "m1", kind: "chat" }],
          },
        ],
      }),
    );
    const providers = await readBuiltinProviders(root);
    expect(providers.map((entry) => entry.name)).toEqual(["Only One"]);
    expect(providers[0]?.id).toBe(builtinProviderId("one"));
  });

  it("坏文件 / 一条都不成立 ⇒ 回落编译进包的快照", async () => {
    await writeBaseline("{ 这不是 JSON");
    expect(await readBuiltinProviders(root)).toEqual(BUILTIN_PROVIDERS);
    await writeBaseline(JSON.stringify({ providers: [] }));
    expect(await readBuiltinProviders(root)).toEqual(BUILTIN_PROVIDERS);
  });

  it("非开发检出读快照、写大声失败", async () => {
    await fs.rm(path.join(root, "scripts", "dev-launcher.mjs"));
    expect(await readBuiltinProviders(root)).toEqual(BUILTIN_PROVIDERS);
    const first = BUILTIN_PROVIDERS[0];
    expect(first).toBeDefined();
    if (!first) {
      return;
    }
    await expect(saveBuiltinProviderPreset(first, root)).rejects.toThrow(/只在开发检出可用/);
  });

  it("保存为预置只换这一条，其余供应商原样保留；写回的是差异字段形状", async () => {
    await writeBaseline(`${JSON.stringify({ version: 1, providers: [] })}\n`);
    /* 盘上是空基线 ⇒ 读出来是快照；先整份写一次，造出「基线里有两条」的现场。 */
    const [first, second] = BUILTIN_PROVIDERS;
    expect(first && second).toBeTruthy();
    if (!first || !second) {
      return;
    }
    const file = path.join(root, BUILTIN_PROVIDERS_REL_PATH);
    await fs.writeFile(
      file,
      JSON.stringify({
        version: 1,
        providers: [
          {
            slug: "first",
            name: "First",
            baseUrl: "https://first.example",
            apiFormat: "chat-completions",
            models: [{ name: "m1", kind: "chat" }],
          },
          {
            slug: "second",
            name: "Second",
            baseUrl: "https://second.example",
            apiFormat: "chat-completions",
            models: [{ name: "m2", kind: "chat" }],
          },
        ],
      }),
      "utf8",
    );

    const renamed = {
      id: builtinProviderId("first"),
      name: "First Renamed",
      baseUrl: "https://first.example",
      apiFormat: first.apiFormat,
      models: [
        {
          id: builtinModelId("first", "m1-new"),
          name: "m1-new",
          kind: "chat" as const,
          enabled: true,
          contextWindow: null,
          maxOutputTokens: null,
          inputTypes: ["text" as const],
        },
      ],
    };
    const saved = await saveBuiltinProviderPreset(renamed, root);
    expect(saved.relPath).toBe(BUILTIN_PROVIDERS_REL_PATH);

    const after = parseBuiltinProvidersDoc(
      JSON.parse(await fs.readFile(path.join(root, BUILTIN_PROVIDERS_REL_PATH), "utf8")) as unknown,
    );
    expect(after.map((entry) => entry.name)).toEqual(["First Renamed", "Second"]);
    expect(after[0]?.models.map((model) => model.name)).toEqual(["m1-new"]);
  });

  it("不在基线里的 id 拒绝写入（只有预置供应商可写回）", async () => {
    await writeBaseline(
      JSON.stringify({
        version: 1,
        providers: [
          {
            slug: "first",
            name: "First",
            baseUrl: "https://first.example",
            apiFormat: "chat-completions",
            models: [{ name: "m1", kind: "chat" }],
          },
        ],
      }),
    );
    await expect(
      saveBuiltinProviderPreset(
        {
          id: builtinProviderId("not-there"),
          name: "Ghost",
          baseUrl: "https://ghost.example",
          apiFormat: "chat-completions",
          models: [],
        },
        root,
      ),
    ).rejects.toThrow(/不在预置基线里/);
  });
});
