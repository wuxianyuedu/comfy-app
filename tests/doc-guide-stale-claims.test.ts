/**
 * 三份指南（`docs/guides/TESTING.md` / `docs/guides/DEV-QUERIES.md` /
 * `docs/guides/multi-checkout-collaboration.md`）与 `.githooks/pre-commit`
 * 的**过期口径钉子**：同一件事在指南里被写成两个互相矛盾的版本，读者照着旧句子做就会走错。
 *
 * 判两半，缺一半都会静默：
 *   ① **已被删掉的口径不许回来**（登记表逐条正则判「不出现」）—— 文档里的旧句子不会编译报错，
 *      它只会静静地告诉读者一条已经不存在的路（lint 判决是 eslint / DOM 档默认 jsdom /
 *      提交钩子跑 tsc + eslint / 像素基线在守视觉变形 / 钩子注释说 doc:check 在平台侧）；
 *   ② **当前入口必须在场**（正面钉）—— 只判「旧词不在」会退化成「把段落删空也绿」。
 *
 * 为什么不是 `doc:check`：那一半判的是「文档里的路径 / 裸值 / 命令与权威源一致」，
 * 判不了「这段话讲的还是不是现在这套门禁」—— 那属于措辞与服务面，机器只能钉**具体形态**。
 * 登记表里每一条都写清「为什么这句是错的」，新增一条时先把理由写明白，再写正则。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const TESTING = "docs/guides/TESTING.md";
const DEV_QUERIES = "docs/guides/DEV-QUERIES.md";
const HOOK = ".githooks/pre-commit";
const CROSS = "docs/standards/windows-and-cross-platform.md";
const MULTI_CHECKOUT = "docs/guides/multi-checkout-collaboration.md";

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

/** 过期口径：`[文件, 不许再出现的正则, 为什么它是错的]`。 */
const STALE_CLAIMS: ReadonlyArray<readonly [string, RegExp, string]> = [
  [
    TESTING,
    /eslint 零警告/,
    "lint 的唯一判决是 oxlint（`pnpm lint`）；eslint 已退役，包只作 jsPlugin 宿主",
  ],
  [
    TESTING,
    /最后校准[:：]\s*\d{4}-\d{2}-\d{2}|最后实测[:：]\s*\d{4}-\d{2}-\d{2}/,
    "会过期的日期读数：写一次就过时一次，要现读就跑命令",
  ],
  [
    TESTING,
    /\d{3,}\s*个文件\s*\/\s*\d{4,}\s*过/,
    "文件数 / 过测数快照每来一次提交就烂一行，本文件头部已明说不放这类清单",
  ],
  [
    TESTING,
    /视觉防退化统一走本节 Playwright 基线/,
    "页面级像素基线已整档撤掉（同一份文件「视觉回归」那一节就写着），这句与它直接冲突",
  ],
  [
    TESTING,
    /组件渲染用\s*jsdom/,
    "DOM 档默认 happy-dom，jsdom 只是逐文件例外（`// @vitest-environment jsdom`）",
  ],
  [
    DEV_QUERIES,
    /pnpm exec eslint\b/,
    "lint 判决是 oxlint（`pnpm lint`），eslint 不是执行器，照抄这条命令得到的是退役工具",
  ],
  [
    DEV_QUERIES,
    /^##\s*2\.\s*ESLint\s*$/m,
    "这一节教的是已退役的 lint 执行器，现在唯一判决口是 oxlint",
  ],
  [DEV_QUERIES, /最后实测[:：]\s*\d{4}-\d{2}-\d{2}/, "会过期的日期读数（同上一条口径）"],
  [
    HOOK,
    /check-doc-references[^\n]*\*\*已挪到平台侧\*\*|已挪到平台侧\*\*[^\n]*check-doc-references/,
    'D0 块里就执行着 `run "文档引用与权威源一致" node scripts/gates/check-doc-references.cjs`，注释说反了',
  ],
  [
    HOOK,
    /prettier 格式硬闸[^\n]*\*\*已挪到平台侧\*\*|已挪到平台侧\*\*[^\n]*prettier 格式/,
    "格式判据现名 oxfmt，钩子 D 组里就执行着 `node scripts/gates/check-format.cjs --staged`" +
      "（标签「oxfmt 格式（…）」）；平台侧第二层是 GA `.github/workflows/pr-gate.yml` 的两格「oxfmt 格式」" +
      "（`--changed` + 全量档），`.cnb.yml` 里没有「prettier 格式」这一格",
  ],
  [
    HOOK,
    /\.cnb\.yml` 的「prettier 格式」/,
    "那一格在 GA `pr-gate.yml`（旧名 prettier 起就抹掉了），不在 `.cnb.yml`；照旧名去翻会翻不到",
  ],
  [
    HOOK,
    /prettier 那一条判的只是|过一遍 prettier 就变成另一种/,
    "现役格式化器是 oxfmt（prettier 已退役），措辞留旧名会让读者以为还有一条 prettier 判据",
  ],
  [
    CROSS,
    /oxfmt 格式棘轮/,
    "格式判据早已翻成硬闸（无基线、无 --update），写成「棘轮」会让人去找那份不存在的基线",
  ],
  [
    CROSS,
    /执行者 2026-10 起在平台侧/,
    "执行者是钩子本地 D 组的 check-format.cjs --staged 加平台侧两层，不是只挂在平台侧",
  ],
  [
    CROSS,
    /\.cnb\.yml` 的「oxfmt 格式」/,
    "那一格在 GA .github/workflows/pr-gate.yml（两格：--changed 与全量档），.cnb.yml 里没有它",
  ],
  [
    MULTI_CHECKOUT,
    /缺少编辑锁（P2 未落地）|P2 未落地/,
    "活动流、旧版保存提示与评审状态已上线；并发编辑锁未做不等于 P2 整期未落地",
  ],
  [
    MULTI_CHECKOUT,
    /^- 登录、成员 \/ 角色、产物按用户鉴权$/,
    "无登录、不接成员 / 角色鉴权是多检出拓扑的刻意边界，不是整个应用没有团队能力",
  ],
];

describe("指南与钩子注释里的过期口径不许回来", () => {
  it.for(STALE_CLAIMS)("%s 里不出现「%s」", ([file, pattern, why]) => {
    const hit = read(file)
      .split("\n")
      .find((line) => pattern.test(line));
    expect(hit, `${file} 里又出现了过期口径：${why}`).toBeUndefined();
  });
});

describe("当前入口必须在场（只判「旧词不在」会退化成删空也绿）", () => {
  const anchors: ReadonlyArray<readonly [string, string]> = [
    [TESTING, "happy-dom"],
    [TESTING, "oxlint"],
    [TESTING, "verify:changed"],
    [TESTING, "D0"],
    [DEV_QUERIES, "oxlint"],
    [DEV_QUERIES, "verify:changed"],
    [DEV_QUERIES, "check:all"],
    [CROSS, "oxfmt 格式硬闸"],
    [CROSS, "pr-gate.yml"],
    [MULTI_CHECKOUT, "旧版保存提示与显式采纳"],
    [MULTI_CHECKOUT, "项目主页「最近活动」"],
    [MULTI_CHECKOUT, "镜头评审状态"],
    [MULTI_CHECKOUT, "仍未提供并发编辑锁（同一镜头同时编辑仍可能冲突）"],
    [MULTI_CHECKOUT, "多检出协作能做什么 / 不能做什么"],
    [MULTI_CHECKOUT, "team-architecture-roadmap.md"],
    [MULTI_CHECKOUT, "feature-catalog.md"],
    [MULTI_CHECKOUT, "2026-11-27-multi-checkout-series-collaboration.md"],
  ];

  it.for(anchors)("%s 里仍写着 `%s`", ([file, token]) => {
    expect(
      read(file).includes(token),
      `${file} 里找不到 \`${token}\` —— 当前门禁 / 测试分层的入口被删掉了，读者拿不到可执行的那一条`,
    ).toBe(true);
  });

  it("钩子 D0 那一步仍在（注释与执行面必须同向）", () => {
    const hook = read(HOOK);
    expect(
      hook.includes('  run "文档引用与权威源一致" node scripts/gates/check-doc-references.cjs'),
      '钩子里找不到 `run "文档引用与权威源一致" node scripts/gates/check-doc-references.cjs` —— ' +
        "判据说要回来却在执行面不见了",
    ).toBe(true);
  });

  it("钩子 D0 那两步 oxfmt 格式 / 格式化提交分离仍在（注释指向的执行面必须真在）", () => {
    const hook = read(HOOK);
    for (const token of [
      "node scripts/gates/check-format.cjs --staged",
      "node scripts/gates/check-reformat-only.cjs --staged",
    ]) {
      expect(
        hook.includes(token),
        `钩子里找不到 \`${token}\` —— 注释要求的格式判据执行面却不见了`,
      ).toBe(true);
    }
  });
});
