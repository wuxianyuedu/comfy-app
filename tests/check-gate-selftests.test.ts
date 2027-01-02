/**
 * 判据自测覆盖闸（19 章 §19.3 第 9 条）的正反样本：
 * 新门禁有自测放行、无自测且未登记判红、存量清单登记放行、过期 / 孤立 / 非法登记判红。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  createGateRepo,
  expectGateRan,
  type GateRepo,
  type GateRepoHandle,
} from "./helpers/gate-repo";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(REPO_ROOT, "scripts/gates/check-gate-selftests.cjs");

let handle: GateRepoHandle | undefined;
let repo: GateRepo;

beforeEach(() => {
  handle = createGateRepo({
    script: "gates/check-gate-selftests.cjs",
    workdir: "gate-selftests",
    dirs: ["tests"],
    setup: (fixture) => {
      /* 闸自己也要算在扫描面里：夹具里给它一份「有测试引用」的基线，测试只加被测的新门禁。 */
      fixture.write(
        "tests/selftest-gate.test.ts",
        'const scripts = ["gates/check-gate-selftests.cjs", "gates/gate-scan-read.cjs"];\n',
      );
    },
  });
  repo = handle.repo;
});

afterEach(() => {
  handle?.dispose();
  handle = undefined;
});

function inventory(entries: Record<string, { status: string; why: string }>): string {
  return JSON.stringify({ version: 1, entries });
}

describe("门禁自测覆盖闸（19 章 §19.3 第 9 条）", () => {
  test("正样本：新门禁带测试引用 ⇒ 放行", () => {
    repo.write("scripts/gates/check-new.cjs", "process.exit(0);\n");
    repo.write("tests/new-gate.test.ts", 'const script = "gates/check-new.cjs";\n');
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(0);
    expect(r.output).toContain("清单外无自测 0");
  });

  test("反样本：新门禁没有测试引用、也没登记 ⇒ 判红并点名", () => {
    repo.write("scripts/gates/check-orphan.cjs", "process.exit(0);\n");
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(1);
    expect(r.output).toContain("check-orphan.cjs");
    expect(r.output).toContain("必须带正反样本自测");
  });

  test("正样本：存量门禁在清单登记「仅间接覆盖」+ 理由 ⇒ 放行", () => {
    repo.write("scripts/gates/check-legacy.cjs", "process.exit(0);\n");
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-legacy.cjs": {
          status: "仅间接覆盖",
          why: "由父判据测试带着跑，本身无独立入口",
        },
      }),
    );
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(0);
    expect(r.output).toContain("仅间接覆盖 1");
  });

  test("反样本：清单状态非法或理由为空 ⇒ 判红", () => {
    repo.write("scripts/gates/check-legacy.cjs", "process.exit(0);\n");
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-legacy.cjs": { status: "差不多", why: "" },
      }),
    );
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(1);
    expect(r.output).toContain("状态「差不多」不合法");
    expect(r.output).toContain("没有写理由");
  });

  test("反样本：清单标「已有测试」但测试里查不到 ⇒ 判红", () => {
    repo.write("scripts/gates/check-legacy.cjs", "process.exit(0);\n");
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-legacy.cjs": { status: "已有测试", why: "误标" },
      }),
    );
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(1);
    expect(r.output).toContain("标「已有测试」，但 tests/ 下");
  });

  test("反样本：清单标「仅间接覆盖」但脚本已有测试引用 ⇒ 清单过期判红", () => {
    repo.write("scripts/gates/check-legacy.cjs", "process.exit(0);\n");
    repo.write("tests/legacy.test.ts", 'const script = "gates/check-legacy.cjs";\n');
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-legacy.cjs": { status: "仅间接覆盖", why: "旧登记" },
      }),
    );
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(1);
    expect(r.output).toContain("清单已过期");
  });

  test("反样本：清单登记了不存在的脚本 ⇒ 判红", () => {
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-gone.cjs": { status: "无测试", why: "已删除但忘摘" },
      }),
    );
    const r = repo.run();
    expectGateRan(r);
    expect(r.code).toBe(1);
    expect(r.output).toContain("没有这个脚本");
  });

  test("读数命令：--report 输出可复算的计数与逐条状态", () => {
    repo.write("scripts/gates/check-legacy.cjs", "process.exit(0);\n");
    repo.write(
      "scripts/gates/.gate-selftest-inventory.json",
      inventory({
        "scripts/gates/check-legacy.cjs": { status: "无测试", why: "暂缓补测" },
      }),
    );
    const r = repo.run(["--report"]);
    expectGateRan(r);
    expect(r.code).toBe(0);
    expect(r.output).toContain("门禁自测覆盖：");
    expect(r.output).toContain("无测试 1");
    expect(r.output).toMatch(/无测试\s+scripts\/gates\/check-legacy\.cjs/);
  });

  test("真仓库：默认检查退 0，--report 输出可复算读数", () => {
    const check = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(check.status, `stdout:\n${check.stdout}\nstderr:\n${check.stderr}`).toBe(0);
    expect(check.stdout).toContain("清单外无自测 0");
    const report = spawnSync(process.execPath, [SCRIPT, "--report"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(report.status, `stdout:\n${report.stdout}\nstderr:\n${report.stderr}`).toBe(0);
    expect(report.stdout).toMatch(/门禁自测覆盖：\d+ 份门禁脚本/);
  });
});
