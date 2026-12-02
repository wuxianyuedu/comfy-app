/**
 * 内置模型标签的服务端入口（#5695）：现读注册表、按用户补种、开发版写回。
 *
 * 分类口径见 `builtin-model-tags.ts`：注册表里的**名称**就是内置标签。
 * 补种只补缺：用户已有同名标签（大小写不敏感）时不再插第二条，那个名字直接
 * 归入内置组 —— 已有标签不会因为升级多出一行重复项。
 */
import "server-only";

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { workflowModelTagRepository } from "~/lib/core/repository";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";
import { atomicWriteTextIfChanged } from "~/lib/workshop/atomic-write.server";

import {
  BUILTIN_MODEL_TAG_NAMES,
  parseBuiltinModelTagRegistry,
  type BuiltinModelTagRegistry,
} from "./builtin-model-tags";

/** 注册表相对仓库根的路径（开发版写这里；正式包读不到时回落编译进包的那份）。 */
export const BUILTIN_MODEL_TAGS_REL_PATH = "src/lib/workflow/builtin-model-tags.json";

/** 读当前生效的内置标签名：开发检出现读磁盘，正式包 / 文件坏都回落编译快照。 */
export async function readBuiltinModelTagNames(
  root: string = process.cwd(),
): Promise<Array<string>> {
  const file = path.join(/*turbopackIgnore: true*/ root, BUILTIN_MODEL_TAGS_REL_PATH);
  try {
    const parsed = parseBuiltinModelTagRegistry(JSON.parse(await readFile(file, "utf8")));
    if (parsed !== null) {
      return parsed.tags;
    }
  } catch {
    /* 文件不在（正式包）/ 读不了 / 不是合法注册表 ⇒ 回落编译快照。 */
  }
  return [...BUILTIN_MODEL_TAG_NAMES];
}

/** 按用户补种内置标签。`names` 由调用方传入时跳过磁盘读（测试 / 同一请求复用）。 */
export async function ensureBuiltinModelTags(
  userId: string,
  names?: ReadonlyArray<string>,
): Promise<void> {
  const wanted = names ?? (await readBuiltinModelTagNames());
  if (wanted.length === 0) {
    return;
  }
  const existing = await workflowModelTagRepository.listByUser(userId);
  const existingNames = new Set(existing.map((tag) => tag.name.toLowerCase()));
  for (const name of wanted) {
    const key = name.toLowerCase();
    if (existingNames.has(key)) {
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- 补种是顺序补缺（数量少）；撞名即停，不并发写表
    const inserted = await workflowModelTagRepository.insertBuiltIn({
      id: `builtin:model-tag:${randomUUID()}`,
      userId,
      name,
    });
    if (inserted) {
      existingNames.add(key);
    }
  }
}

/**
 * 开发版专用：把一个名字写进入库的内置注册表，并为当前用户补种。
 *
 * 已有同名用户标签（精确同名）时不重复插行，那个名字直接归入内置组；
 * 大小写不同的同名会拒绝（否则界面上会出现两个看着一样的标签）。
 */
export async function addBuiltinModelTag(input: {
  name: string;
  root?: string;
  userId: string;
}): Promise<{ added: boolean; names: Array<string>; relPath: string }> {
  const root = input.root ?? process.cwd();
  if (!isDevCheckout(root)) {
    throw new Error(
      "增加内置模型只在开发检出可用（这份检出里没有 scripts/dev-launcher.mjs）；" +
        "正式包里的标签请走用户标签（只落本机数据库）。",
    );
  }
  const name = input.name.trim();
  const current = await readBuiltinModelTagNames(root);
  if (current.includes(name)) {
    await ensureBuiltinModelTags(input.userId, current);
    return { added: false, names: current, relPath: BUILTIN_MODEL_TAGS_REL_PATH };
  }
  const caseTwin = current.find((tag) => tag.toLowerCase() === name.toLowerCase());
  if (caseTwin !== undefined) {
    throw new Error(`内置标签已有同名（大小写不同）的「${caseTwin}」`);
  }
  const existing = await workflowModelTagRepository.listByUser(input.userId);
  const userTwin = existing.find(
    (tag) => tag.name !== name && tag.name.toLowerCase() === name.toLowerCase(),
  );
  if (userTwin !== undefined) {
    throw new Error(`已有同名（大小写不同）的用户标签「${userTwin.name}」，请先改名或删除`);
  }
  const registry: BuiltinModelTagRegistry = {
    version: 1,
    tags: [...current, name],
  };
  const parsed = parseBuiltinModelTagRegistry(registry);
  if (parsed === null) {
    throw new Error(`内置标签名不合法：${name}`);
  }
  const text = `${JSON.stringify(parsed, null, 2)}\n`;
  await atomicWriteTextIfChanged(
    path.join(/*turbopackIgnore: true*/ root, BUILTIN_MODEL_TAGS_REL_PATH),
    text,
  );
  await ensureBuiltinModelTags(input.userId, parsed.tags);
  return { added: true, names: parsed.tags, relPath: BUILTIN_MODEL_TAGS_REL_PATH };
}
