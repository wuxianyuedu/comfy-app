/**
 * 视图热点增量判据（scripts/gates/check-view-hotspots.cjs）的接线判据。
 * 只钉静默失效点：staged 模式下触及文件超限要红；未触及/全量读数不红。
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";
import { copyGateDeps } from "./helpers/gate-repo";

const REPO_ROOT = resolve(".");
const SCRIPT = join(REPO_ROOT, "scripts", "gates", "check-view-hotspots.cjs");

function runNode(cwd: string, args: Array<string>) {
  const r = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_PATH: join(REPO_ROOT, "node_modules") },
  });
  const code = typeof r.status === "number" ? r.status : 1;
  return { code, output: `${r.stdout}${r.stderr}` };
}

function initRepo() {
  const dir = mkdtempSync(join(tmpdir(), "view-hotspots-gate-"));
  const gatesDir = join(dir, "scripts", "gates");
  mkdirSync(gatesDir, { recursive: true });
  const dest = join(gatesDir, "check-view-hotspots.cjs");
  copyFileSync(SCRIPT, dest);
  copyGateDeps(dest);
  const git = (...args: Array<string>) =>
    spawnSync("git", args, { cwd: dir, encoding: "utf8", env: gitSandboxEnv() });
  git("init");
  git("config", "user.email", "t@test.local");
  git("config", "user.name", "t");
  mkdirSync(join(dir, "src", "components"), { recursive: true });
  writeFileSync(
    join(dir, "src", "components", "Old.tsx"),
    "export function Old(){ return <div/>; }\n",
  );
  git("add", "-A");
  git("commit", "-m", "init");
  return { dir, git };
}

describe("check-view-hotspots.cjs", () => {
  it("全量读数不阻断（存量不动不判）", () => {
    const { dir } = initRepo();
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--report"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("[view-hotspots]");
  });

  it("staged 触及的组件解构 props > 12 会红；未触及的存量不红", () => {
    const { dir, git } = initRepo();
    // 存量超限但未触及
    const many = Array.from({ length: 13 }, (_, i) => `p${i}`).join(", ");
    writeFileSync(
      join(dir, "src", "components", "Old.tsx"),
      `export function Old({ ${many} }: any){ return <div/>; }\n`,
    );
    // 不暂存 Old，只暂存一个合规新文件
    writeFileSync(
      join(dir, "src", "components", "NewOk.tsx"),
      "export function NewOk({ a, b }: {a:string;b:string}){ return <div>{a}{b}</div>; }\n",
    );
    git("add", "src/components/NewOk.tsx");
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--staged"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("未见热点超限");
  });

  it("staged 新写的 13 个 props 组件红", () => {
    const { dir, git } = initRepo();
    const many = Array.from({ length: 13 }, (_, i) => `p${i}`).join(", ");
    writeFileSync(
      join(dir, "src", "components", "Bad.tsx"),
      `export function Bad({ ${many} }: any){ return <div/>; }\n`,
    );
    git("add", "src/components/Bad.tsx");
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--staged"]);
    expect(r.code).toBe(1);
    expect(r.output).toContain("解构 props 13 个");
  });

  it("staged 文件 import > 25 红", () => {
    const { dir, git } = initRepo();
    const imports = Array.from({ length: 26 }, (_, i) => `import { x${i} } from "./m${i}";`).join(
      "\n",
    );
    writeFileSync(
      join(dir, "src", "components", "ManyImports.tsx"),
      `${imports}\nexport function ManyImports(){ return <div>{x0}</div>; }\n`,
    );
    git("add", "src/components/ManyImports.tsx");
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--staged"]);
    expect(r.code).toBe(1);
    expect(r.output).toContain("import 26 条");
  });

  it("纯改名 / 仅 import 变化的既有热点文件不判（目录搬迁放行）", () => {
    const { dir, git } = initRepo();
    const body = Array.from({ length: 205 }, (_, i) => `  const v${i} = ${i};`).join("\n");
    writeFileSync(
      join(dir, "src", "components", "useLongRename.ts"),
      `export function useLongRename() {\n${body}\n  return v0;\n}\n`,
    );
    git("add", "-A");
    git("commit", "-m", "long");
    mkdirSync(join(dir, "src", "components", "moved"), { recursive: true });
    git("mv", "src/components/useLongRename.ts", "src/components/moved/useLongRename.ts");
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--staged"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("仅改 import / 路径搬迁");
  });

  it("staged hook > 200 行红", () => {
    const { dir, git } = initRepo();
    const body = Array.from({ length: 205 }, (_, i) => `  const v${i} = ${i};`).join("\n");
    writeFileSync(
      join(dir, "src", "components", "useLong.ts"),
      `export function useLong() {\n${body}\n  return v0;\n}\n`,
    );
    git("add", "src/components/useLong.ts");
    const r = runNode(dir, ["scripts/gates/check-view-hotspots.cjs", "--staged"]);
    expect(r.code).toBe(1);
    expect(r.output).toContain("useLong()");
    expect(r.output).toContain("行（上限 200）");
  });
});
