/**
 * 断链 import 判据（`scripts/gates/check-unreachable-imports.cjs`，规范 §12.7.1 / ISSUE #5441）的形状与行为。
 *
 * 它接替的是 `scripts/devtools/repair-imports.cjs` 的**判定**那一半 —— 那份脚本自称「一次性」，
 * 实际跑 tsc / 解析 `TS2307` / 改写 import，于是既不在类型判决面（自带 `@ts-nocheck`）也不在
 * 门禁链的盘点里。退役时留了两件事要守：① **判定这件事现在有执行者**（本判据在 D 组）；
 * ② **改写那件事没有执行者**，不许有人悄悄把它加回来（那会是一份新的、没人读的自动改写器）。
 *
 * 用例分三层：形状（怎么报、会不会误报）、行为（真断链是否阻断、`--report` 是否只报不判）、
 * 边界（外部包 / Node 内建不是断链，注释里的示例不是断链）。第三层是这个判据能不能当硬闸的前提：
 * 判到 `node_modules` 状态上去，红了会被读成「判据坏了」。
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import { defineGateRepo, describe } from "./helpers/gate-repo";

const SCRIPT = `${process.cwd()}/scripts/gates/check-unreachable-imports.cjs`;
/** 退役的那份一次性脚本：它的路径不该再出现在工作树里（`git ls-files` 为空）。 */
const RETIRED = `${process.cwd()}/scripts/devtools/repair-imports.cjs`;

const { test, expect } = defineGateRepo({
  script: "gates/check-unreachable-imports.cjs",
  dir: "root",
  dirs: ["src"],
  /* 共享模块图读取器整目录带上：它由判据用**动态** `import()` 引入（`.cjs` 拿 ESM 只能这样），
   * 而夹具的自动依赖补齐认的是静态 `require` / `import … from` —— 动态那一跳它看不见，
   * 缺件的读数是 `MODULE_NOT_FOUND`，看起来像判据坏了（ISSUE #4691 / #5441）。 */
  copy: [{ from: "scripts/gates/scan", to: "gates/scan" }],
});

describe("check-unreachable-imports.cjs（形状）", () => {
  test("说明符解析得到就放行", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./b";\nexport const a = b;\n');
    repo.write("src/b.ts", "export const b = 1;\n");
    const r = repo.run();
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("没有断链 import");
  });

  test("相对说明符没有落点即阻断，并指到 文件:行 与说明符", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./nope";\nexport const a = b;\n');
    const r = repo.run();
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/a.ts:1");
    expect(r.output).toContain('"./nope"');
  });

  test("别名说明符（@/ 与 ~/）按 src/ 解析", ({ repo }) => {
    repo.write("src/lib/a.ts", 'import { b } from "@/lib/b";\nexport const a = b;\n');
    repo.write("src/lib/b.ts", "export const b = 1;\n");
    repo.write("src/lib/c.ts", 'import { d } from "~/lib/d";\nexport const c = d;\n');
    repo.write("src/lib/d.ts", "export const d = 1;\n");
    expect(repo.run().code).toBe(0);
  });

  test("别名指到 .js 落点不算断链（`~/env` → `src/env.js` 这一族）", ({ repo }) => {
    repo.write("src/config.ts", 'import { env } from "~/env";\nexport const c = env;\n');
    repo.write("src/env.js", "export const env = {};\n");
    expect(repo.run().code).toBe(0);
  });

  test("`/index.ts` 目录导入解析得到", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./sub";\nexport const a = b;\n');
    repo.write("src/sub/index.ts", "export const b = 1;\n");
    expect(repo.run().code).toBe(0);
  });

  test("外部包与 Node 内建不是断链（判它们等于把 node_modules 状态拉进判据）", ({ repo }) => {
    repo.write(
      "src/a.ts",
      'import fs from "node:fs";\nimport x from "no-such-pkg";\nexport const a = [fs, x];\n',
    );
    const r = repo.run();
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("没有断链 import");
  });

  test("注释里的示例 import 不算断链", ({ repo }) => {
    repo.write(
      "src/a.ts",
      '// import x from "./nope";\n/* import y from "./gone"; */\nexport const a = 1;\n',
    );
    expect(repo.run().code).toBe(0);
  });
});

describe("check-unreachable-imports.cjs（行为）", () => {
  test("`--report` 只出清单不判失败（盘点档）", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./nope";\nexport const a = b;\n');
    const r = repo.run(["--report"]);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("./nope");
  });

  test("多文件多处断链一次报全", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./nope1";\nexport const a = b;\n');
    repo.write("src/b.ts", 'import { c } from "./nope2";\nexport const b = c;\n');
    const r = repo.run();
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("./nope1");
    expect(r.output).toContain("./nope2");
  });

  /* 反向验证（「判据真会红」）：把落点补上，红就消失 —— 否则上面那条可能只是
   * 恒红的形状（恒红的判据与恒绿的判据一样没用）。 */
  test("反向：把落点文件补上，红转绿", ({ repo }) => {
    repo.write("src/a.ts", 'import { b } from "./nope";\nexport const a = b;\n');
    expect(repo.run().code).toBe(1);
    repo.write("src/nope.ts", "export const b = 1;\n");
    expect(repo.run().code).toBe(0);
  });

  test("`src/` 不在场 ⇒ exit 2（判据没跑成，不是「没有断链」）", ({ repo }) => {
    repo.remove("src");
    const r = repo.run();
    expect(r.code, r.output).toBe(2);
    expect(r.output).toContain("判据没跑成");
  });
});

describe("退役的那份一次性脚本（ISSUE #5441）", () => {
  test("`repair-imports.cjs` 已不在工作树", () => {
    expect(existsSync(RETIRED)).toBe(false);
  });

  test("判定那一半有执行者：本判据在门禁链里按名字调起", () => {
    /* 读**工作区**那份（`git show HEAD` 看不到未提交的本批改动）：这一条守的正是
     * 「它现在有人跑」，而「现在」= 工作区。 */
    const hook = execFileSync(
      process.execPath,
      [
        "-e",
        "process.stdout.write(require('node:fs').readFileSync('.githooks/pre-commit','utf8'))",
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    expect(hook).toContain("scripts/gates/check-unreachable-imports.cjs");
  });

  test("改写那一半没有执行者：门禁链里没有第二个「按 tsc 输出批量改写」的入口", () => {
    /* 判据自己那条 `run` 行里当然会提到它接替的那个名字（注释在讲为什么），
     * 所以这一条判的是「步骤行」而不是全文：`  run "<标签>" node …` 那几行。 */
    const hook = execFileSync(
      process.execPath,
      [
        "-e",
        "process.stdout.write(require('node:fs').readFileSync('.githooks/pre-commit','utf8'))",
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    const stepLines = hook.split("\n").filter((line) => /^ {2}run "/.test(line));
    expect(stepLines.some((line) => /repair|--apply/.test(line))).toBe(false);
  });

  test("判据只报不改：`--apply` 不是它的旗标", () => {
    const src = execFileSync(
      process.execPath,
      [
        "-e",
        "process.stdout.write(require('node:fs').readFileSync(process.argv[1],'utf8'))",
        SCRIPT,
      ],
      { cwd: process.cwd(), encoding: "utf8" },
    );
    expect(src).not.toContain("writeFileSync");
  });

  test("再导出 `export … from` 指向不存在落点 ⇒ 退 1（识别面补齐）", ({ repo }) => {
    repo.write("src/a.ts", 'export { b } from "./nope";\n');
    repo.write("src/b.ts", "export const b = 1;\n");
    const r = repo.run();
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain('"./nope"');
  });

  test("字面量动态 import()/require() 指向不存在落点 ⇒ 退 1（识别面补齐）", ({ repo }) => {
    repo.write("src/a.ts", 'export const load = () => import("./nope-dyn");\n');
    repo.write("src/b.ts", 'export const req = () => require("./nope-cjs");\n');
    const r = repo.run();
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("./nope-dyn");
    expect(r.output).toContain("./nope-cjs");
  });

  test("模板串动态说明符算不出落点 ⇒ 退 2 并念「需人工确认」，不冒充绿", ({ repo }) => {
    repo.write("src/a.ts", "export const load = (name: string) => import(`./dir/${name}`);\n");
    const r = repo.run();
    expect(r.code, r.output).toBe(2);
    expect(r.output).toContain("需人工确认");
  });
});
