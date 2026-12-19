/**
 * 「类型检查」那一格的读数（`scripts/ci/ci-run-tool.mjs`，ISSUE #3041 起笔、#5427 补齐）：
 * 过去念不出「按哪一棵树判」。平台 PR 检出的是**合成合并预览**（`HEAD` = 目标分支 ⊕ 本 PR），
 * `CNB_COMMIT` 才是 PR 顶端；两者不同时 `tsc` 行号属合并树，拿 PR 顶端核对必然对不上（#2990）。
 * 夹具钉四件：三方 sha（run / PR 顶端 / 合成 merge）逐字念出；不同 ⇒ 明写「≠ 源分支顶端」；
 * 认不出关系 ⇒ 明写「别把红读成 PR 的红」（#5427：那条读数曾把所有 GA 跑都写成「非平台检出」）；
 * 判决面念 `include`/`exclude` 两条 glob。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";

const SCRIPT = path.resolve(import.meta.dirname, "..", "scripts", "ci/ci-run-tool.mjs");

/** 夹具：一棵真 git 仓 + 一份 tsconfig + 一个「报错行号不属于本树」的假编译器。 */
type Fixture = { face: string; fakeCompiler: string; head: string; root: string; tree: string };

function makeFixture(
  faceConfig: Record<string, unknown> = { include: ["**/*.ts"], exclude: ["node_modules"] },
): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), "ci-run-tool-"));
  const face = path.join(root, "tsconfig.json");
  writeFileSync(face, JSON.stringify(faceConfig, null, 2), "utf8");
  const fakeCompiler = path.join(root, "node_modules", "fake-tsc", "bin", "tsc.mjs");
  mkdirSync(path.dirname(fakeCompiler), { recursive: true });
  writeFileSync(
    fakeCompiler,
    [
      'if (process.argv.includes("--listFilesOnly")) process.exit(0);',
      'console.log("scripts/whatever.mjs(9999,1): error TS9999: 负控制：夹具里没有这一行");',
      "process.exit(1);",
      "",
    ].join("\n"),
    "utf8",
  );
  const shim = path.join(root, "node_modules", ".bin", "tsc");
  mkdirSync(path.dirname(shim), { recursive: true });
  writeFileSync(shim, `# cmd-shim-target=${fakeCompiler}\n`, "utf8");
  /* 夹具里的每一次 git 都走 `gitSandboxEnv()`：宿主全局 `commit.gpgsign=true` 时签名器缺席，
   * 临时仓库当场造不出提交（`error: gpg failed to sign the data`），失败信息指不到本条用例。 */
  const git = (...args: Array<string>): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: gitSandboxEnv() }).trim();
  git("init", "-q", "-b", "master", ".");
  git("add", ".");
  git("commit", "-q", "-m", "fixture");
  const head = git("rev-parse", "HEAD");
  const tree = git("rev-parse", "HEAD^{tree}");
  return { root, head, tree, face, fakeCompiler };
}

const fixtures: Array<Fixture> = [];

afterEach(() => {
  for (const f of fixtures.splice(0)) {
    rmSync(f.root, { recursive: true, force: true });
  }
});

/** 以夹具为 cwd 起 `ci-run-tool tsc --noEmit`，返回合并后的 stdout。 */
function runReadout(fixture: Fixture, overrides: Record<string, string>): string {
  fixtures.push(fixture);
  const env: NodeJS.ProcessEnv = { ...process.env };
  /* 三方 sha 与老形态一起清掉：本机 / CI 自己就可能带着 `CNB_COMMIT`，不清场时
   * 夹具的「缺席」用例会随机读到宿主的值（#5427 的读数本身就是被这种残留坑过）。 */
  for (const key of [
    "CNB_COMMIT",
    "MIRROR_PR_HEAD_SHA",
    "MIRROR_RUN_SHA",
    "MIRROR_MERGE_SHA",
    "MIRROR_BATCH_SHA",
  ]) {
    Reflect.deleteProperty(env, key);
  }
  Object.assign(env, overrides);
  const res = spawnSync(process.execPath, [SCRIPT, "--root", fixture.root, "tsc", "--noEmit"], {
    cwd: fixture.root,
    encoding: "utf8",
    env,
  });
  expect(res.status).toBe(1);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stdout = String(res.stdout ?? "");
  /* 转发本身也是判据的一部分：读数是加法，不许把子进程的输出吞掉。 */
  expect(stdout).toContain("error TS9999");
  return stdout;
}

describe("#3041 / #5427：类型检查格的树读数", () => {
  it("① 三方 sha 逐字念出，且 PR 顶端 ≠ HEAD 时标明行号属于合并后的树（负控制：报错行号在夹具里不存在）", () => {
    const fixture = makeFixture();
    const prHead = "1".repeat(40);
    const stdout = runReadout(fixture, { MIRROR_PR_HEAD_SHA: prHead });
    expect(stdout).toContain(
      `读取的树：HEAD ${fixture.head.slice(0, 12)} · tree ${fixture.tree.slice(0, 12)}` +
        ` · run 缺席（≠ HEAD：名义只认这一笔） · PR 顶端 ${prHead.slice(0, 12)}` +
        `（≠ 源分支顶端 ${prHead.slice(0, 12)}（排在前面的几行属于合并后的树：拿 PR 顶端逐行对照必然对不上））`,
    );
  });

  it("② 三方全缺席：认不出关系时明写「判的不是 PR 顶端，别把红读成 PR 的红」（#5427 的现场）", () => {
    const fixture = makeFixture();
    const stdout = runReadout(fixture, {});
    expect(stdout).toContain(
      `读取的树：HEAD ${fixture.head.slice(0, 12)} · tree ${fixture.tree.slice(0, 12)}` +
        " · run 缺席（≠ HEAD：名义只认这一笔） · PR 顶端 缺席（关系不可判定：",
    );
    expect(stdout).toContain("判的不是 PR 顶端，别把红读成「PR 的红」");
    /* 负控制：「非平台检出」这一句必须消失 —— 它曾把每一次 GA 跑都读成「本地」。 */
    expect(stdout).not.toContain("非平台检出");
  });

  it("③ PR 顶端命中本树 ⇒ 明写「= 源分支顶端，行号属于本 SHA」", () => {
    const fixture = makeFixture();
    const stdout = runReadout(fixture, {
      MIRROR_PR_HEAD_SHA: fixture.head,
      MIRROR_RUN_SHA: fixture.head,
    });
    expect(stdout).toContain(
      `读取的树：HEAD ${fixture.head.slice(0, 12)} · tree ${fixture.tree.slice(0, 12)}` +
        ` · run ${fixture.head.slice(0, 12)} · PR 顶端 ${fixture.head.slice(0, 12)}` +
        "（= 源分支顶端（镜像 payload 的 cnb_commit 命中本树，报错行号属于本 SHA））",
    );
  });

  it("④ 没有 PR 顶端但有合成 merge 凭证 ⇒ 明写「= 平台合成 merge」（不猜归属）", () => {
    const fixture = makeFixture();
    const stdout = runReadout(fixture, { MIRROR_MERGE_SHA: fixture.head });
    expect(stdout).toContain("PR 顶端 缺席（= 平台合成 merge（镜像档派发时钉的那一笔）");
  });

  it("⑤ 老形态 CNB_COMMIT 仍然认（CNB 侧的读数不许因为这次改动掉一格）", () => {
    const fixture = makeFixture();
    const stdout = runReadout(fixture, { CNB_COMMIT: fixture.head });
    expect(stdout).toContain(
      `PR 顶端 ${fixture.head.slice(0, 12)}（= 源分支顶端（镜像 payload 的 cnb_commit`,
    );
  });

  it("⑥ 判决面同时念出 include 与 exclude（两条 glob 都显式）", () => {
    const fixture = makeFixture();
    const stdout = runReadout(fixture, { MIRROR_PR_HEAD_SHA: fixture.head }).replaceAll("\\", "/");
    const face = fixture.face.replaceAll("\\", "/");
    expect(stdout).toContain(`${face}（tsc 默认（cwd 的 tsconfig.json）`);
    expect(stdout).toContain("include: **/*.ts；exclude: node_modules");
  });

  it("⑦ include / exclude 写成单个字符串时念出真值，不读成「未给」（#3163 边角）", () => {
    const fixture = makeFixture({ include: "**/*.ts", exclude: "node_modules" });
    const stdout = runReadout(fixture, { MIRROR_PR_HEAD_SHA: fixture.head }).replaceAll("\\", "/");
    expect(stdout).toContain("include: **/*.ts；exclude: node_modules");
  });

  it("⑧ include / exclude 都没给 ⇒ 念出「未给」的两种含义", () => {
    const fixture = makeFixture({});
    const stdout = runReadout(fixture, { MIRROR_PR_HEAD_SHA: fixture.head });
    expect(stdout).toContain("include: （未给 ⇒ tsc 默认全收）；exclude: （未给）");
  });
});
