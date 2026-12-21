/**
 * `spawn-shell-scan.mjs` 的扫描面补齐 `src/**`：服务端也不能起子进程走 shell / 裸 `exec()`。
 * 用临时根目录（不碰真仓）钉住正向与负向两例；旧扫描面用例在 `spawn-shell-scan.test.ts`。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { findShellOptions } from "../scripts/gates/spawn-shell-scan.mjs";

const temps: Array<string> = [];

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("spawn-shell-scan 扫描面含 src/**", () => {
  it("src 里的 shell: true 被扫出来（负控）", () => {
    const root = mkdtempSync(path.join(tmpdir(), "spawn-shell-src-"));
    temps.push(root);
    mkdirSync(path.join(root, "src", "server"), { recursive: true });
    writeFileSync(
      path.join(root, "src", "server", "bad.ts"),
      'import { spawn } from "node:child_process";\nspawn("x", [], { shell: true });\n',
      "utf8",
    );
    const offenders = findShellOptions(root);
    expect(offenders).toHaveLength(1);
    expect(offenders[0]).toContain("src/server/bad.ts");
  });

  it("src 里的合规 spawn / execFile 不误报（正控）", () => {
    const root = mkdtempSync(path.join(tmpdir(), "spawn-shell-src-ok-"));
    temps.push(root);
    mkdirSync(path.join(root, "src", "server"), { recursive: true });
    writeFileSync(
      path.join(root, "src", "server", "ok.ts"),
      'import { spawn } from "node:child_process";\nspawn("x", [], { shell: false });\n',
      "utf8",
    );
    expect(findShellOptions(root)).toEqual([]);
  });
});
