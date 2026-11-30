/**
 * license-sbom（#5409）纯判据用例：许可证分类、Cargo.lock 解析、pnpm 输出收窄、
 * SBOM 去重与门禁结论。CLI 只做取数与落盘，判据全在这里，避免两套口径漂移。
 */
import { describe, expect, it } from "vitest";

import {
  buildSbom,
  classifyLicense,
  evaluateSbom,
  flattenNpmLicenses,
  parseCargoLock,
} from "../scripts/devtools/license-sbom.mjs";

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
