/**
 * e2e 首页锚点的文案漂移判据（ISSUE #6397）。
 *
 * 现场：#6367 按 `docs/PRODUCT.md` 词表把首页入口从禁用变体「新建画布项目」收敛成推荐词
 * 「新建项目」，同批只改了 `src` 与单测，`e2e/support/home-anchors.ts` 还钉着旧字面量
 * ⇒ 每日全量档 7 条首页用例一起红（`waiting for getByRole('button', { name: '新建画布项目' })`
 * 到超时，单跑同样红 —— 不是 flake）。锚点本身已由 #6400 校正；**这条判据补的是「为什么会无声漂」**：
 * 全量 E2E 只在每日档跑，而文案清理那一笔的「受影响用例」里不含 e2e spec，PR 档抓不到。
 * 所以判据落在单测档：下一次改首页文案而没同步锚点，当场红。
 *
 * 判四件事（都复用既有执行者，不新写词表解析）：
 * ① 锚点常量必须是词表里的**推荐词**；
 * ② 它**仍然逐字存在于它所锚的那一屏的产品源码里**（字符串级归属，一处一个出处）；
 * ③ 选择器位上不许出现任何**禁用变体**（注释里讲历史不算，只看真会去匹配屏幕的位置）；
 * ④ 取入口一律从 `getByRole("main")` 起，不许在页面上裸取 —— 裸取会把「首页坏了」与
 *    「别处坏了」混成同一条红（#6390 撤掉侧栏入口前，全页 `.first()` 会先命中侧栏那一枚）。
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { stripComments } from "./helpers/strip-comments";

const requireCjs = createRequire(import.meta.url);

type VocabularyRow = { banned: Array<string>; concept: string; note: string; preferred: string };
type CopyModule = { parseVocabulary: (markdown: string) => Array<VocabularyRow> };

/** cjs 出口的窄化沿用 `tests/screen-audit-copy.test.ts` 那一套：先 unknown，再守卫。 */
function isCopyModule(value: unknown): value is CopyModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "parseVocabulary" in value &&
    typeof value.parseVocabulary === "function"
  );
}

const loadedCopy: unknown = requireCjs("../scripts/gates/screen-audit-copy.cjs");
if (!isCopyModule(loadedCopy)) {
  throw new Error("文案一致性模块的出口形状不对（缺 parseVocabulary）");
}

const ROOT = path.resolve(import.meta.dirname, "..");
const ANCHORS_FILE = "e2e/support/home-anchors.ts";

/** 锚点常量 → 它锚的那一屏的产品源码（字符串级归属，一处一个出处）。 */
const LABEL_TO_PRODUCT_SOURCE: Record<string, string> = {
  HOME_ENTRY_CARD_LABEL: "src/components/studio/panels/HomePage.tsx",
};

const anchorsSource = readFileSync(path.join(ROOT, ANCHORS_FILE), "utf8");
const code = stripComments(anchorsSource);
const vocabulary = loadedCopy.parseVocabulary(
  readFileSync(path.join(ROOT, "docs/PRODUCT.md"), "utf8"),
);
const banned = new Set(vocabulary.flatMap((row) => row.banned));

/** 取 `export const <名字> = "<字面量>"` 的值。 */
function exportedLabel(name: string): string {
  const matched = new RegExp(`export const ${name} = "(?<value>[^"]+)"`, "u").exec(code);
  const label = matched?.groups?.["value"];
  if (!label) {
    throw new Error(`${ANCHORS_FILE} 里应当有 export const ${name} = "…"`);
  }
  return label;
}

/** 选择器位上的字面量：真会拿去匹配屏幕的那几个串。 */
function selectorLiterals(): Array<string> {
  const found = [
    ...code.matchAll(/(?:name|hasText):\s*"(?<label>[^"]+)"/gu),
    ...code.matchAll(/getByText\(\s*"(?<label>[^"]+)"/gu),
  ];
  return found.flatMap((match) => (match.groups?.["label"] ? [match.groups["label"]] : []));
}

describe("e2e 首页锚点与文案词表同源（ISSUE #6397）", () => {
  /* 参数化一律 `test.for`（§11.15 硬闸：`it.each` 新增一处即阻断）；
     一行是一个参数，回调自己解构。 */
  test.for(Object.keys(LABEL_TO_PRODUCT_SOURCE).map((name) => [name] as const))(
    "%s 仍是词表推荐词",
    ([name]) => {
      const label = exportedLabel(name);
      expect(
        vocabulary.some((row) => row.preferred === label),
        `锚点「${label}」不是任何概念的推荐词（可能已被收敛或改名）`,
      ).toBe(true);
      expect(banned.has(label), `锚点「${label}」是词表里的禁用变体`).toBe(false);
    },
  );

  test.for(Object.entries(LABEL_TO_PRODUCT_SOURCE).map(([name, file]) => [name, file] as const))(
    "%s 仍逐字出现在它所锚的那一屏里",
    ([name, file]) => {
      const label = exportedLabel(name);
      const product = readFileSync(path.join(ROOT, file), "utf8");
      expect(
        product.includes(label),
        `锚点「${label}」在 ${file} 里已经找不到 —— 改文案那一笔没同步 e2e 锚点（#6397 的形状）`,
      ).toBe(true);
    },
  );

  test("选择器位上不许出现禁用变体", () => {
    const literals = selectorLiterals();
    expect(literals.length, "锚点文件里应当能扫到选择器文案（扫不到说明写法变了）").toBeGreaterThan(
      0,
    );
    for (const literal of literals) {
      expect(banned.has(literal), `锚点选择器用了禁用变体「${literal}」`).toBe(false);
    }
  });

  test("取首页入口从 main 起，不在页面上裸取", () => {
    expect(code).toContain(`page.getByRole("main")`);
    expect(code).not.toMatch(/page\.getByRole\("button"/u);
    expect(code).not.toMatch(/page\.getByText\(/u);
  });
});
