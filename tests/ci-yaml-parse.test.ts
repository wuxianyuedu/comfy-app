/** 独立 YAML 解析校验的判据（脚本本体见 `scripts/gates/check-ci-yaml-parse.mjs` 头注）。
 * 守「真解析器能读下来」这层：仓库自带判据按文本形状解析 `.cnb.yml`，语法/锚点断掉时可能给出误导性的红
 * 或静默漏过；这里用 `yaml` 包独立复算。
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";

import { describe, expect, it } from "vitest";

import { checkYamlFile, localEnvProblems, main } from "../scripts/gates/check-ci-yaml-parse.mjs";

const ROOT = process.cwd();

describe("CI YAML 独立解析校验", () => {
  it("真仓：.cnb.yml 与 .github/workflows 全部可解析、锚点合法、stage 形态完整", () => {
    const problems = main(ROOT);
    expect(problems, `YAML 解析校验发现问题：\n${problems.join("\n")}`).toEqual([]);
  });

  it("负控制：断掉的别名引用 ⇒ 红（锚点解析不是空转）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ci-yaml-"));
    writeFileSync(path.join(dir, ".cnb.yml"), "base: &a 1\nuse: *missing\n", "utf8");
    expect(checkYamlFile(dir, ".cnb.yml").join("\n")).toContain("锚点 / 别名解析失败");
  });

  it("负控制：stage 缺 script ⇒ 红（基本形态不是空转）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ci-yaml-"));
    writeFileSync(path.join(dir, ".cnb.yml"), "main:\n  stages:\n    - name: 只有名字\n", "utf8");
    expect(checkYamlFile(dir, ".cnb.yml").join("\n")).toContain("缺非空 script");
  });

  it("负控制：活动行出现本机用户目录路径 ⇒ 红（Windows 与 POSIX 两种形状）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ci-yaml-"));
    for (const localPath of [
      String.raw`C:\Users\alice\.dev-sidecar\dev-sidecar.ca.crt`,
      "/Users/alice/.dev-sidecar/dev-sidecar.ca.crt",
      "/home/alice/.dev-sidecar/dev-sidecar.ca.crt",
    ]) {
      writeFileSync(
        path.join(dir, ".cnb.yml"),
        `main:\n  stages:\n    - name: 读证书\n      script: echo ${localPath}\n`,
        "utf8",
      );
      expect(checkYamlFile(dir, ".cnb.yml").join("\n")).toContain("本机用户目录路径");
    }
  });

  it("负控制：活动行关闭 TLS 校验 ⇒ 红（赋值为 false/0 不误报）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ci-yaml-"));
    for (const line of [
      `      script: GIT_SSL_NO_VERIFY='true' node scripts/ci/x.mjs`,
      `      env:\n        GIT_SSL_NO_VERIFY: "1"`,
      `      script: $env:GIT_SSL_NO_VERIFY='yes'; node scripts/ci/x.mjs`,
    ]) {
      writeFileSync(
        path.join(dir, ".cnb.yml"),
        `main:\n  stages:\n    - name: 关闭校验\n${line}\n      script: node scripts/ci/x.mjs\n`,
        "utf8",
      );
      expect(checkYamlFile(dir, ".cnb.yml").join("\n")).toContain("GIT_SSL_NO_VERIFY=true");
    }
    const safe = readFileSync(path.join(ROOT, ".cnb.yml"), "utf8");
    expect(localEnvProblems(safe)).toEqual([]);
    expect(
      localEnvProblems(`${safe}\n# C:\\Users\\alice\\ca.crt\n# GIT_SSL_NO_VERIFY=true\n`),
      "注释里的历史说明不是执行配置，不应误报",
    ).toEqual([]);
    expect(
      localEnvProblems(`${safe}\n      script: GIT_SSL_NO_VERIFY='false' node scripts/ci/x.mjs\n`),
      "显式赋 false 不算关闭 TLS 校验",
    ).toEqual([]);
  });
});
