/**
 * 文案一致性候选层的自测（ISSUE #6169，规范 03 §3.16.2 第 12 条）。
 *
 * 测四样东西：
 *
 * ① **词表解析**（纯函数）—— 表格缺段 / 缺列 / 变体互相包含时必须报错。
 *    失效形态是「词表写坏了，工具静默返回 0 个候选」，比不报更坏。
 * ② **扫描**（临时目录）—— 命中禁用变体要给 `文件:行`；注释 / 测试 / Storybook、
 *    以及推荐词本身不能变成候选（误报会让读数没人看）。
 * ③ **验收**（真仓库）—— 词表仍把「新建画布项目 / 新建创作」收敛到「新建项目」；
 *    真仓库禁用量当前为 0（#6350 已清），报告渲染用夹具覆盖。
 * ④ **接入**—— `pnpm design:audit` 的人读报告要把文案那一节带出来。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);

type VocabularyRow = { banned: Array<string>; concept: string; note: string; preferred: string };
type CopyHit = { evidence: string; file: string; line: number; variant: string };
type CopyCandidate = {
  basis: string;
  concept: string;
  evidence: string;
  file: string;
  fix: string;
  level: "P2";
  line: number;
  rule: string;
  variant: string;
};
type CopyResult = {
  candidates: Array<CopyCandidate>;
  concepts: Array<
    VocabularyRow & {
      preferredHits: Array<{ evidence: string; file: string; line: number }>;
      variantHits: Array<CopyHit>;
    }
  >;
  scannedFiles: number;
  vocabulary: Array<VocabularyRow>;
};

type CopyModule = {
  collectCopyCandidates: (options?: { markdown?: string | null; root?: string }) => CopyResult;
  collectTsxFiles: (root: string) => Array<string>;
  parseVocabulary: (markdown: string) => Array<VocabularyRow>;
  renderCopyReport: (result: CopyResult) => string;
  splitBannedVariants: (raw: string) => Array<string>;
};

type AuditModule = {
  renderReport: (
    readings: Array<unknown>,
    shared: unknown,
    inventory: { drift: Array<string>; missing: Array<string> },
    copy?: CopyResult | null,
    copyError?: string | null,
  ) => string;
};

function isCopyModule(value: unknown): value is CopyModule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "collectCopyCandidates" in value &&
    typeof value.collectCopyCandidates === "function" &&
    "collectTsxFiles" in value &&
    typeof value.collectTsxFiles === "function" &&
    "parseVocabulary" in value &&
    typeof value.parseVocabulary === "function" &&
    "renderCopyReport" in value &&
    typeof value.renderCopyReport === "function" &&
    "splitBannedVariants" in value &&
    typeof value.splitBannedVariants === "function"
  );
}

function isAuditModule(value: unknown): value is AuditModule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return "renderReport" in value && typeof value.renderReport === "function";
}

const loadedCopy: unknown = requireCjs("../scripts/gates/screen-audit-copy.cjs");
if (!isCopyModule(loadedCopy)) {
  throw new Error("文案一致性候选层的出口形状不对（缺解析 / 扫描 / 报告面）");
}
const copy = loadedCopy;

const loadedAudit: unknown = requireCjs("../scripts/gates/screen-audit.cjs");
if (!isAuditModule(loadedAudit)) {
  throw new Error("逐界面设计审计入口的出口形状不对（缺 renderReport）");
}
const audit = loadedAudit;

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** 一份合法的最小词表（与 PRODUCT.md 的表头同形）。 */
const VOCAB = [
  "# PRODUCT",
  "",
  "## 界面文案词表（同一概念只用一个词）",
  "",
  "| 概念 | 推荐词 | 禁用变体 | 说明 |",
  "| ---- | ------ | -------- | ---- |",
  "| 开始一个新的画布项目 | 新建项目 | 新建画布项目、新建创作 | 测试夹具 |",
  "",
  "## 其它",
].join("\n");

/**
 * 建一个临时检出（docs/PRODUCT.md + 若干 src 文件），跑完删掉。
 * @param {Record<string, string>} files
 * @param {(root: string) => void} run
 */
function withFixture(files: Record<string, string>, run: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "comfy-copy-audit-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const abs = join(root, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, "utf8");
    }
    run(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

describe("词表解析：形态问题必须报错，不静默返回 0 个候选", () => {
  it("合法表格 → 概念 / 推荐词 / 禁用变体逐列读出", () => {
    expect(copy.parseVocabulary(VOCAB)).toEqual([
      {
        concept: "开始一个新的画布项目",
        preferred: "新建项目",
        banned: ["新建画布项目", "新建创作"],
        note: "测试夹具",
      },
    ]);
  });

  it("禁用变体支持顿号 / 中英文逗号 / 分号混写", () => {
    expect(copy.splitBannedVariants("新建画布项目、新建创作，新建设计;新项目")).toEqual([
      "新建画布项目",
      "新建创作",
      "新建设计",
      "新项目",
    ]);
  });

  it("缺「界面文案词表」小节 ⇒ 抛错", () => {
    expect(() => copy.parseVocabulary("# PRODUCT\n\n## 别的\n")).toThrow(/界面文案词表/);
  });

  it("缺「禁用变体」列 ⇒ 抛错", () => {
    const markdown = [
      "## 界面文案词表",
      "| 概念 | 推荐词 |",
      "| ---- | ------ |",
      "| 开始新项目 | 新建项目 |",
    ].join("\n");
    expect(() => copy.parseVocabulary(markdown)).toThrow(/禁用变体/);
  });

  it("禁用变体互相包含 ⇒ 抛错（命中会重复计数）", () => {
    const markdown = VOCAB.replace("新建画布项目、新建创作", "新建画布、新建画布项目");
    expect(() => copy.parseVocabulary(markdown)).toThrow(/互相包含/);
  });

  it("同一个禁用变体挂在两个概念下 ⇒ 抛错", () => {
    const markdown = [
      "## 界面文案词表",
      "| 概念 | 推荐词 | 禁用变体 |",
      "| ---- | ------ | -------- |",
      "| 概念甲 | 甲 | 共用词 |",
      "| 概念乙 | 乙 | 共用词 |",
    ].join("\n");
    expect(() => copy.parseVocabulary(markdown)).toThrow(/同时挂在/);
  });
});

describe("扫描：禁用变体给候选，推荐词只计出现率", () => {
  const KEEP = [
    "export function Keep() {",
    "  return (",
    "    <div>",
    "      <button>新建画布项目</button>",
    '      <button title="新建创作">ok</button>',
    "      {/* 新建画布项目：注释里的不算 */}",
    "      <span>新建项目</span>",
    "    </div>",
    "  );",
    "}",
  ].join("\n");

  it("命中给文件:行 + 证据；注释 / 测试 / Storybook 不算；推荐词不产生候选", () => {
    withFixture(
      {
        "docs/PRODUCT.md": VOCAB,
        "src/Keep.tsx": KEEP,
        "src/Skip.test.tsx": "export const a = <span>新建画布项目</span>;",
        "src/Skip.stories.tsx": "export const b = <span>新建创作</span>;",
        "src/Plain.tsx": "export const c = <span>保存</span>;",
      },
      (root) => {
        expect(copy.collectTsxFiles(root)).toEqual(["src/Keep.tsx", "src/Plain.tsx"]);
        const result = copy.collectCopyCandidates({ root });
        expect(result.scannedFiles).toBe(2);
        expect(result.candidates.map((c) => `${c.file}:${c.line}:${c.variant}`)).toEqual([
          "src/Keep.tsx:4:新建画布项目",
          "src/Keep.tsx:5:新建创作",
        ]);
        expect(result.candidates[0]?.level).toBe("P2");
        expect(result.candidates[0]?.basis).toContain("3.16.2");
        expect(result.candidates[0]?.evidence).toContain("新建画布项目");
        expect(result.concepts[0]?.preferredHits.map((h) => h.line)).toEqual([7]);
      },
    );
  });

  it("词表源文件读不到 ⇒ 抛错（不冒充「没有命中」）", () => {
    withFixture({ "src/Keep.tsx": KEEP }, (root) => {
      expect(() => copy.collectCopyCandidates({ root })).toThrow(/PRODUCT\.md/);
    });
  });
});

describe("验收：词表仍收敛「新建项目」，真仓库已清零（#6350）", () => {
  it("「新建画布项目 / 新建创作」都落在「新建项目」这个概念下；真仓库候选为 0", () => {
    const result = copy.collectCopyCandidates({ root: REPO_ROOT });
    const row = result.concepts.find((concept) => concept.preferred === "新建项目");
    expect(row, "PRODUCT.md 词表里没有「新建项目」这一行").toBeTruthy();
    expect(row?.banned).toEqual(expect.arrayContaining(["新建画布项目", "新建创作"]));
    /* #6350 已把真仓库里的禁用变体清零；这里钉住「词表仍在、命中已归零」两件事。 */
    expect(result.candidates).toEqual([]);
  });

  it("人读报告把两个变体都念出来，并声明「候选不是判决」（夹具）", () => {
    withFixture(
      {
        "docs/PRODUCT.md": VOCAB,
        "src/components/studio/panels/HomePage.tsx": "export const a = <span>新建画布项目</span>;",
        "src/components/studio/shell/WorksGallery.tsx": "export const b = <span>新建创作</span>;",
      },
      (root) => {
        const result = copy.collectCopyCandidates({ root });
        const report = copy.renderCopyReport(result);
        expect(report).toContain("候选不是判决");
        expect(report).toContain("新建画布项目");
        expect(report).toContain("新建创作");
        expect(report).toContain("src/components/studio/panels/HomePage.tsx:");
      },
    );
  });

  it("design:audit 的人读报告接入文案那一节（传第 4 参才出现）", () => {
    const result = copy.collectCopyCandidates({ root: REPO_ROOT });
    const shared = {
      candidates: [],
      files: [],
      machine: {
        ctaFiles: 0,
        ctaOverBudget: 0,
        gradientText: 0,
        paletteHits: 0,
        paletteOverBaseline: 0,
        spacingSites: 0,
        spacingUnregistered: 0,
      },
      usage: new Map(),
    };
    const withCopy = audit.renderReport([], shared, { drift: [], missing: [] }, result);
    expect(withCopy).toContain("[screen-audit:copy]");
    /* 真仓库已清零（#6350）：接入仍然在，读数落在「候选：无」。 */
    expect(withCopy).toContain("禁用变体命中 0 处");
    expect(withCopy).toContain("候选：无");
    const withoutCopy = audit.renderReport([], shared, { drift: [], missing: [] });
    expect(withoutCopy).not.toContain("[screen-audit:copy]");
  });
});
