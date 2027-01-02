import { describe, expect, it } from "vitest";
import {
  LARGE_BINARY_BYTES,
  findHygieneViolations,
  isAssetPath,
} from "../scripts/gates/check-tracked-hygiene.cjs";

const ORIGINAL_CACHE_PATHS = [
  "%SystemDrive%/ProgramData/Microsoft/Windows/Caches/cversions.2.db",
  "%SystemDrive%/ProgramData/Microsoft/Windows/Caches/{6AF0698E-D558-4F6E-9B3C-3716689AF493}.2.ver0x0000000000000001.db",
  "%SystemDrive%/ProgramData/Microsoft/Windows/Caches/{AF21F636-98BF-4B28-B4A0-712EA209A56B}.2.ver0x0000000000000001.db",
  "%SystemDrive%/ProgramData/Microsoft/Windows/Caches/{DDF571F2-BE98-426D-8288-1A9A39C3FDA2}.2.ver0x0000000000000001.db",
];

describe("check-tracked-hygiene 判据", () => {
  it("正控：4 个原 %SystemDrive% 缓存 .db 路径全部命中未展开变量与非资产数据库", () => {
    const violations = findHygieneViolations(
      ORIGINAL_CACHE_PATHS.map((file) => ({ binary: true, path: file, size: 247_296 })),
    );
    expect(violations.filter((v) => v.kind === "未展开变量路径")).toHaveLength(4);
    expect(violations.filter((v) => v.kind === "非资产数据库文件")).toHaveLength(4);
  });

  it("${...} 与 $NAME 形态的未展开变量路径同样命中", () => {
    const violations = findHygieneViolations([
      { binary: false, path: "${APPDATA}/cache/x.txt", size: 10 },
      { binary: false, path: "$HOME/cache/y.txt", size: 10 },
    ]);
    expect(violations.filter((v) => v.kind === "未展开变量路径")).toHaveLength(2);
  });

  it("非资产数据库二进制（.db / .sqlite / .ldb）命中", () => {
    for (const file of ["data/cache.db", "tmp/x.sqlite", "store/a.ldb"]) {
      const violations = findHygieneViolations([{ binary: true, path: file, size: 1024 }]);
      expect(
        violations.some((v) => v.kind === "非资产数据库文件"),
        file,
      ).toBe(true);
    }
  });

  it(`非资产路径超过 ${LARGE_BINARY_BYTES / (1024 * 1024)} MB 的二进制命中`, () => {
    const violations = findHygieneViolations([
      { binary: true, path: "src/blob.bin", size: LARGE_BINARY_BYTES + 1 },
    ]);
    expect(violations.some((v) => v.kind === "非资产大二进制")).toBe(true);
  });

  it("负控：资产目录里的字体 / 模型 / 图标 / 文档不判；普通文本大文件不判", () => {
    expect(isAssetPath("public/fonts/a.woff2")).toBe(true);
    expect(isAssetPath("docs/api/x.md")).toBe(true);
    expect(isAssetPath("scripts/renderer/blender/assets/vrm/san.vrm")).toBe(true);
    const violations = findHygieneViolations([
      { binary: true, path: "public/fonts/a.woff2", size: 10 * 1024 * 1024 },
      { binary: true, path: "src-tauri/icons/icon.icns", size: LARGE_BINARY_BYTES + 1 },
      { binary: false, path: "CHANGELOG-archive.md", size: 10 * 1024 * 1024 },
      { binary: false, path: "src/lib/media/media.ts", size: 2048 },
    ]);
    expect(violations).toEqual([]);
  });
});
