/**
 * license-sbom（#5409）纯判据用例：许可证分类、Cargo.lock 解析、pnpm 输出收窄、
 * SBOM 去重与门禁结论。CLI 只做取数与落盘，判据全在这里，避免两套口径漂移。
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  buildSbom,
  classifyLicense,
  evaluateSbom,
  flattenNpmLicenses,
  parseCargoLock,
} from "../scripts/devtools/license-sbom.mjs";

const CLI = fileURLToPath(new URL("../scripts/devtools/license-sbom.mjs", import.meta.url));

function cli(args: Array<string>) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  if (result.error !== undefined) {
    throw result.error;
  }
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

function parseJsonDocument(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("期望 JSON 对象");
  }
  if (!("ok" in value) || !("denied" in value)) {
    throw new Error("JSON 缺少许可证结论字段");
  }
  return value;
}

function fixtureSbom(license = "MIT") {
  return {
    bomFormat: "CycloneDX",
    components: [
      {
        purl: `pkg:npm/example@1.0.0`,
        licenses: [{ license: { id: license } }],
      },
    ],
    specVersion: "1.5",
    version: 1,
  };
}

describe("许可证分类", () => {
  it("明确宽松许可判 allow", () => {
    for (const license of ["MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "MPL-2.0", "0BSD"]) {
      expect(classifyLicense(license)).toBe("allow");
    }
  });

  it("强 copyleft / 非商业 / 专有判 deny", () => {
    for (const license of [
      "AGPL-3.0-only",
      "GPL-3.0",
      "GPLv2+",
      "SSPL-1.0",
      "BSL-1.1",
      "CC-BY-NC-4.0",
      "Proprietary",
    ]) {
      expect(classifyLicense(license)).toBe("deny");
    }
  });

  it("复合表达式里任一段命中 deny 即 deny", () => {
    expect(classifyLicense("MIT OR GPL-3.0-only")).toBe("deny");
    expect(classifyLicense("(MIT OR Apache-2.0) WITH Classpath-exception-2.0")).toBe("allow");
  });

  it("缺字段 / 不认识 / 自定义名字一律 unknown（不猜）", () => {
    expect(classifyLicense("")).toBe("unknown");
    expect(classifyLicense(null)).toBe("unknown");
    expect(classifyLicense("SEE LICENSE IN LICENSE.md")).toBe("unknown");
    expect(classifyLicense("SomeCompany-1.0")).toBe("unknown");
  });
});

describe("Cargo.lock 解析", () => {
  const lock = `# generated
version = 3

[[package]]
name = "serde"
version = "1.0.228"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "abc"

[[package]]
name = "app"
version = "0.1.0"

[[package]]
name = "local-lib"
version = "0.1.0"
source = "path+file:///tmp/local-lib"
`;

  it("只收 registry / git 来源，跳过本地 path 与无 source 的根包", () => {
    expect(parseCargoLock(lock)).toEqual([
      {
        name: "serde",
        source: "registry+https://github.com/rust-lang/crates.io-index",
        version: "1.0.228",
      },
    ]);
  });
});

describe("pnpm licenses 输出收窄", () => {
  it("按 license 桶展开成扁平组件，缺 versions 时给占位版本", () => {
    const rows = flattenNpmLicenses({
      MIT: [
        { license: "MIT", name: "a", versions: ["1.0.0", "2.0.0"] },
        { license: "MIT", name: "b", versions: [] },
      ],
      UNKNOWN: [{ name: "c", versions: ["3.0.0"] }],
    });
    expect(rows).toEqual([
      { ecosystem: "npm", license: "MIT", name: "a", version: "1.0.0" },
      { ecosystem: "npm", license: "MIT", name: "a", version: "2.0.0" },
      { ecosystem: "npm", license: "MIT", name: "b", version: "unknown" },
      { ecosystem: "npm", license: "UNKNOWN", name: "c", version: "3.0.0" },
    ]);
  });
});

describe("SBOM 与门禁", () => {
  const rows = [
    { ecosystem: "npm", license: "MIT", name: "a", version: "1.0.0" },
    { ecosystem: "npm", license: "MIT", name: "a", version: "1.0.0" },
    { ecosystem: "cargo", license: "GPL-3.0", name: "bad", version: "2.0.0" },
    { ecosystem: "cargo", license: "unknown", name: "mystery", version: "3.0.0" },
  ];

  it("去重后组件唯一，purl 标出生态", () => {
    const sbom = buildSbom(rows);
    expect(sbom.bomFormat).toBe("CycloneDX");
    expect(sbom.components).toHaveLength(3);
    expect(sbom.components[0]?.purl).toBe("pkg:npm/a@1.0.0");
  });

  it("deny 即红并点名组件；unknown 只记账不阻断", () => {
    const result = evaluateSbom(buildSbom(rows));
    expect(result.ok).toBe(false);
    expect(result.denied).toEqual([{ license: "GPL-3.0", purl: "pkg:cargo/bad@2.0.0" }]);
    expect(result.unknown).toEqual([{ license: "NOASSERTION", purl: "pkg:cargo/mystery@3.0.0" }]);
  });

  it("全绿清单通过（含 NOASSERTION 不误判为 deny）", () => {
    expect(
      evaluateSbom(
        buildSbom([
          { ecosystem: "npm", license: "Apache-2.0", name: "ok", version: "1.0.0" },
          { ecosystem: "npm", license: "unknown", name: "noassert", version: "1.0.0" },
        ]),
      ).ok,
    ).toBe(true);
  });
});

describe("CLI 参数与输出契约（#5905）", () => {
  function withInput(license: string, run: (input: string) => void) {
    const dir = mkdtempSync(join(tmpdir(), "license-sbom-cli-"));
    const input = join(dir, "sbom.json");
    try {
      writeFileSync(input, JSON.stringify(fixtureSbom(license)), "utf8");
      run(input);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("裸 --json 是布尔开关，stdout 只有一份可解析 JSON 且含 componentCount", () => {
    withInput("MIT", (input) => {
      const result = cli(["check", "--in", input, "--json"]);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout.startsWith("{")).toBe(true);
      const parsed = parseJsonDocument(result.stdout);
      expect(parsed).toEqual({ componentCount: 1, ok: true, denied: [], unknown: [] });
      expect(result.stdout).not.toContain("[license-sbom]");

      const implicitCheck = cli(["--in", input, "--json"]);
      expect(implicitCheck.status).toBe(0);
      expect(parseJsonDocument(implicitCheck.stdout)).toEqual(parsed);
    });
  });

  it("无 --in 的采集分支 --json 也只有 JSON（#6272）", () => {
    const result = cli(["check", "--json"]);
    expect(result.stdout.startsWith("{")).toBe(true);
    expect(result.stdout).not.toContain(">>>");
    const parsed = parseJsonDocument(result.stdout);
    expect(parsed["componentCount"]).toBeGreaterThan(0);
  });

  it("deny 时 JSON 仍可解析且退 1；默认人读摘要与 deny 行保持不变", () => {
    withInput("GPL-3.0", (input) => {
      const json = cli(["check", "--in", input, "--json"]);
      expect(json.status).toBe(1);
      const parsed = parseJsonDocument(json.stdout);
      expect(parsed["ok"]).toBe(false);
      expect(Array.isArray(parsed["denied"])).toBe(true);
      const denied = parsed["denied"];
      expect(Array.isArray(denied) && denied[0]).toEqual(
        expect.objectContaining({ purl: "pkg:npm/example@1.0.0" }),
      );

      const human = cli(["check", "--in", input]);
      expect(human.status).toBe(1);
      expect(human.stdout).toContain("[license-sbom] 组件 1 · deny 1 · unknown 0");
      expect(human.stdout).toContain("[deny] pkg:npm/example@1.0.0 (GPL-3.0)");
    });
  });

  it("help 在采集和写文件之前返回 0，generate --help 不生成 SBOM", () => {
    const dir = mkdtempSync(join(tmpdir(), "license-sbom-help-"));
    try {
      const out = join(dir, "should-not-exist.json");
      for (const args of [["generate", "--help", "--out", out], ["check", "-h"], ["--help"]]) {
        const result = cli(args);
        expect(result.status).toBe(0);
        expect(result.stdout).toContain("--json 是布尔开关");
        expect(existsSync(out)).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("未知参数、位置参数、缺失取值和不适用选项退 2 并给用法", () => {
    for (const args of [
      ["check", "--bogus"],
      ["check", "extra"],
      ["check", "--in"],
      ["generate", "--out"],
      ["generate", "--in", "x.json"],
      ["check", "--out", "x.json"],
      ["unknown"],
    ]) {
      const result = cli(args);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr).toContain("[license-sbom]");
      expect(result.stderr).toContain("用法：");
    }
  });
});
