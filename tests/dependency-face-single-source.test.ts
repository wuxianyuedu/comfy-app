/**
 * 回归护栏：**依赖面只有一处出处**（`scripts/lib/dependency-face.mjs`）。
 *
 * 失效面是「四处各抄一份、条目还不一致」：三个只写声明三件、一个把 `next.config.js` 单列成
 * 第二条正则、YAML 的 `paths` 与用例再各抄一遍。抄的那份不会跟着长 —— 清单加第五件时，
 * 按三件判的那几处静默漏判，而账面与「真的判了」逐字同形。
 *
 * 这里钉三件事：
 *  1. 面本身带逐件理由，且两个子集的名字与内容自洽（整面四件、声明三件）；
 *  2. 四个消费点**都 import 它**、不再在源码里手写那份文件名清单；
 *  3. GA workflow 的 `paths` 断言从唯一出处派生（在 `tests/ci-ga-trigger-map.test.ts`，
 *     这里钉的是「它确实 import 了那份清单」，不替它判 YAML）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEPENDENCY_DECLARATION_FILES,
  DEPENDENCY_FACE,
  DEPENDENCY_FACE_FILES,
  NEXT_CONFIG_FILE_RE,
} from "../scripts/lib/dependency-face.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

/** 剥掉整行注释，只看真的写进代码里的字面量（注释里回顾清单是允许的）。 */
const code = (rel: string) =>
  read(rel)
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line))
    .join("\n");

const CONSUMERS = [
  "scripts/gates/check-deps-freshness.mjs",
  "scripts/gates/check-allow-builds.cjs",
  "scripts/launcher-core/sync-attribution.mjs",
  "scripts/ci/ci-deps-face.mjs",
];

describe("依赖面唯一出处：面本身自洽、每件带理由", () => {
  it("每一件都有 `file` / `kind` / `why`，且文件名不重复", () => {
    expect(DEPENDENCY_FACE.length, "面里一件都没有 —— 判据空转").toBeGreaterThan(0);
    for (const entry of DEPENDENCY_FACE) {
      expect(entry.file, `${entry.file}：文件名为空`).toMatch(/^[A-Za-z0-9_.-]+$/);
      expect(
        entry.why.replaceAll(/\s/g, "").length,
        `${entry.file}：理由太短，读不出为什么在面里`,
      ).toBeGreaterThan(8);
      expect(["declaration", "build-config"]).toContain(entry.kind);
    }
    const files = DEPENDENCY_FACE.map((entry) => entry.file);
    expect(new Set(files).size, "面里有重复文件名").toBe(files.length);
  });

  it("整面 = 声明子集 + 构建配置，且整面是四件（声明三件 + `next.config.js`）", () => {
    expect([...DEPENDENCY_FACE_FILES]).toEqual(DEPENDENCY_FACE.map((entry) => entry.file));
    expect([...DEPENDENCY_DECLARATION_FILES]).toEqual([
      "package.json",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
    ]);
    for (const file of DEPENDENCY_DECLARATION_FILES) {
      expect(DEPENDENCY_FACE_FILES, `${file} 在声明子集里却不在整面里`).toContain(file);
    }
    const buildConfig = DEPENDENCY_FACE_FILES.filter(
      (file) => !DEPENDENCY_DECLARATION_FILES.includes(file),
    );
    expect(buildConfig, "构建配置那一档不是只有 `next.config.js`").toEqual(["next.config.js"]);
  });

  it("`next.config.*` 正则从面里那一件派生（面改名字，正则跟着改）", () => {
    expect(NEXT_CONFIG_FILE_RE.test("next.config.js")).toBe(true);
    expect(NEXT_CONFIG_FILE_RE.test("next.config.ts")).toBe(true);
    expect(NEXT_CONFIG_FILE_RE.test("src/app/next.config.mjs")).toBe(true);
    expect(NEXT_CONFIG_FILE_RE.test("next.config.json")).toBe(false);
    expect(NEXT_CONFIG_FILE_RE.test("scripts/next.config.js.bak")).toBe(false);
  });
});

describe("消费点都 import 唯一出处，不再各自手抄文件名", () => {
  it("四个消费点都从 `dependency-face.mjs` 取", () => {
    for (const rel of CONSUMERS) {
      expect(code(rel), `${rel} 没从 dependency-face.mjs import —— 那就是又抄了一份`).toMatch(
        /(?:from|require\()\s*"(?:\.\.\/)+lib\/dependency-face\.mjs"/,
      );
    }
  });

  it("消费点源码里不再出现手写的文件名清单（三件并列那种形状）", () => {
    for (const rel of CONSUMERS) {
      const text = code(rel);
      const handCopied =
        /"package\.json"\s*(?:\|\||,|\])\s*\n?\s*"pnpm-lock\.yaml"/.test(text) ||
        text.includes('new Set(["package.json"');
      expect(handCopied, `${rel} 里又手写了一串依赖面文件名`).toBe(false);
    }
  });

  it("GA 桌包 workflow 的 `paths` 断言从唯一出处派生（不在用例里手抄一遍）", () => {
    const test = code("tests/ci-ga-trigger-map.test.ts");
    expect(test, "用例没 import 那份清单 —— paths 断言又是手抄的").toContain(
      'from "../scripts/lib/dependency-face.mjs"',
    );
    expect(test, "paths 期望清单没铺开它（`...DEPENDENCY_FACE_FILES`）").toContain(
      "...DEPENDENCY_FACE_FILES",
    );
  });
});
