/**
 * 项目回收站的分发卫生判据：**不随包出去**。
 *
 * 回收站装的是「造这个包的那台机器」上删过的素材原件 —— 随包出去等于把别人的数据
 * 发给每个用户（与 `data/backups` 同一条）。判据两处各钉一次：
 *   ① 剔除侧的逐条点名名单（`PRIVATE_INPUTS`）；
 *   ② 门禁扫描面（`SCAN_EXCLUDED`）—— 它不是仓库内容，别让 R 系列判据去数它。
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it } from "vitest";

import { PRIVATE_INPUTS, stripPrivateInputs } from "../scripts/standalone-private-inputs.mjs";
import { TRASH_DIR_NAME } from "~/lib/trash/trash-spec";

const requireCjs = createRequire(import.meta.url);

/** `.cjs` 判据没有类型：出口形状在这里做运行时守卫，不走 `as` 断言。 */
function loadScanExcluded(value: unknown): Array<string> {
  if (typeof value !== "object" || value === null) {
    throw new Error("file-structure-rules 出口不是对象");
  }
  const excluded = "SCAN_EXCLUDED" in value ? value.SCAN_EXCLUDED : null;
  if (!Array.isArray(excluded)) {
    throw new Error("file-structure-rules 缺 SCAN_EXCLUDED");
  }
  return excluded.filter((item): item is string => typeof item === "string");
}

const SCAN_EXCLUDED = loadScanExcluded(requireCjs("../scripts/gates/file-structure-rules.cjs"));

const tempDirs: Array<string> = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("项目回收站不随分发包出去", () => {
  it("剔除清单点名了回收站目录（与 `trashRoot()` 的目录名同一份常量）", () => {
    expect(PRIVATE_INPUTS).toContain(TRASH_DIR_NAME);
  });

  it("真删一次：回收站目录连同批次与清单一起被清掉", () => {
    const dir = mkdtempSync(join(tmpdir(), "comfyapp-trash-hygiene-"));
    tempDirs.push(dir);
    const batch = join(dir, TRASH_DIR_NAME, "20260101-000000-material-abc123");
    mkdirSync(batch, { recursive: true });
    writeFileSync(join(batch, "manifest.json"), "{}", "utf8");
    const removed = stripPrivateInputs(dir);
    expect(removed).toContain(TRASH_DIR_NAME);
    expect(existsSync(join(dir, TRASH_DIR_NAME))).toBe(false);
  });

  it("门禁扫描面也排除它（它不是仓库内容）", () => {
    expect(SCAN_EXCLUDED).toContain(`${TRASH_DIR_NAME}/`);
  });
});
