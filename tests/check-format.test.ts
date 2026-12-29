/**
 * 提交门槛自检：oxfmt 格式判据（ISSUE #575 第 9 项 / #1811 收尾 / 规范 §13.5）。#1811 时从棘轮翻成硬闸：存量
 * 清零后棘轮车道没有成员，`--update` 只写回空账却留下「手改 JSON 就能把新违规登记成已知存量」这条通道
 * （§13.6.2）；基线文件已删、`--update` / `--strict` 已不存在。价值须两个方向都成立：真拦脏文件，也放过干净
 * 文件（永远返回非空的扫描器会让一切都红）。用「临时工作区 + 只放被测文件」跑真脚本；走子进程而非 import，因为 pre-commit 以 `node scripts/xxx.cjs` 调用且用 `process.cwd()` 定位扫描根 —— 同方式才等价于真实门禁。 */
import { createRequire } from "node:module";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineGateRepo, describe, SANDBOX_PACKAGE_MARKER } from "./helpers/gate-repo";
import { gitSandboxEnv } from "./helpers/git-sandbox-env";
import { it, vi } from "vitest";
/**
 * 外来值（`require` 的模块 / `execFileSync` 抛出的对象）先落 `unknown`，
 * 过这道守卫后逐字段 `typeof` 收窄才使用，不用类型断言。
 */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
/** `require` 进来的 CJS 模块导出面（下面两个函数）。 */
function isFormatModule(v: unknown): v is {
  globToRegExp: (glob: string) => RegExp;
  isIgnored: (rel: string) => boolean;
} {
  return (
    isRecord(v) && typeof v["globToRegExp"] === "function" && typeof v["isIgnored"] === "function"
  );
}

/* 每条用例都要在临时工作区里真跑 git（init / add / commit）并**真起 prettier**：门禁按 glob 各调一次
 * `prettier --list-different`，实测单次约 300~550ms。默认 5s 超时本机「刚好够用」，CI 全量并行满载会被击穿
 * （`Test timed out in 5000ms`，且报错落在调度顺序靠后的任意一条上 —— 看似某条写得慢，实为整条固定成本顶着
 * 上限跑）。与 `check-reformat-only.test.ts` 同源，但这里每条用例都要建独立仓库 + 基线、没有可收敛的调用数，
 * 所以只能放宽整文件超时；放宽只影响本文件。 */
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** 真实仓里 oxfmt 的入口（沙箱用例通过 `COMFYAPP_OXFMT_ENTRY` 借给它）。 */
const OXFMT_ENTRY = join(
  dirname(createRequire(join(process.cwd(), "noop.js")).resolve("oxfmt/package.json")),
  "bin",
  "oxfmt",
);

const { test, expect } = defineGateRepo({
  script: "gates/check-format.cjs",
  dirs: ["src/lib"],
  /* 沙箱里没有 `node_modules`，不借这条接缝就会走「入口解析不到 → exit 2」
   * 那一档（那是脚本**正确**的 fail-closed 行为，不是本文件要验的形态）。
   * 「借不到」那一档由 `run(..., { env: { COMFYAPP_OXFMT_ENTRY: undefined } })`
   * 单独造（见下面两条 fail-closed 用例）。 */
  env: { COMFYAPP_OXFMT_ENTRY: OXFMT_ENTRY, COMFYAPP_FORMAT_DEBUG: "1" },
  /* `--staged` 那批用例要读 `git diff --cached` —— 临时工作区必须是个真的 git 仓库。 */
  setup: (repo) => {
    repo.git("init", "-q");
    repo.git("config", "user.email", "t@local");
    repo.git("config", "user.name", "t");
    repo.git("config", "commit.gpgsign", "false");
    repo.git("config", "tag.gpgsign", "false");
  },
});

// 脏内容：多余空格 + 多余空行，oxfmt 一定会改它。
const DIRTY = "export const PROBE={a:1,\n\n\n  b:2};\n";
const CLEAN = "export const PROBE = { a: 1, b: 2 };\n";
/* 另一种干净形态（`--staged` 判面收窄那条用例要暂存一份**干净的**改动）。 */
const CLEAN2 = "export const PROBE = { b: 2, a: 1 };\n";

/**
 * 「没有平台旗标」那一档的输入：**声明**不设它，而不是指望跑测试那一跳恰好没设。平台「受影响用例」运行器
 * 给每个 stage 进程都注入 `CNB_PULL_REQUEST_TARGET_SHA`（ISSUE #2795）：继承来的基线在临时夹具仓库里不存在
 * ⇒ 判据 fail-closed 退 2，于是「本机绿、平台恒红」，而报错一个字都不指向「继承」这件事。 */
const NO_PLATFORM_TARGET = { env: { CNB_PULL_REQUEST_TARGET_SHA: undefined } };

/** 读工作区 HEAD 的 sha（`--changed` 用例拿它当 `CNB_PULL_REQUEST_TARGET_SHA`）。 */
function gitSha(dir: string): string {
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  }).trim();
}

/**
 * **夹具的边界标记自身必须过 oxfmt**（ISSUE #6737）。`.json` 进判面之后，`defineGateRepo`
 * 写进每个沙箱的那份 `package.json` 就是「沙箱里唯一的 json」—— 它不合规，全库档那两条
 * 用例就会被**夹具自己**绊倒（CI 实测两次红，报错只有 `expected 1 to be 0` + 点名
 * `package.json`，读不出「是夹具脏了」）。这两条用 vitest 原生 `it` 而不是 `defineGateRepo`
 * 给的 `test`：那批沙箱用例整块被 `SANDBOX_POSIX_ONLY` 跳过，把守卫放进那一块等于
 * **win32 上永远看不到它红**（本机复跑也就验不了这次修的形态）。
 * 判面与沙箱同形：`mkdtemp` 落在 os.tmpdir() 下、没有 `.oxfmtrc.json`，oxfmt 走默认配置；
 * 两种配置对 `.json` 的规范形态一致（多行、两空格、冒号后带空格，本文件同一批次实测）。
 *
 * 下面这个跑一次的助手把「沙箱同形」收在一处：`mkdtemp` 目录、`cwd` 就是它、
 * `--check .`（与 `defineGateRepo` 沙箱里判据自己的调用同形）。`out` 是两条流合并后的
 * 正文 —— 红时它就是「哪一份没过」的清单。
 */
function oxfmtCheckPackageJson(content: string): { out: string; status: number | null } {
  const dir = mkdtempSync(join(tmpdir(), "gate-marker-"));
  writeFileSync(join(dir, "package.json"), content);
  const r = spawnSync(process.execPath, [OXFMT_ENTRY, "--check", "."], {
    cwd: dir,
    encoding: "utf8",
  });
  rmSync(dir, { force: true, recursive: true });
  /* `encoding: "utf8"` ⇒ 两条流按类型就是 `string`（`?? ""` 会被
   * `typescript/no-unnecessary-condition` 判多余，CI 的 `--type-aware` 那一档会红）。 */
  return { out: `${r.stdout}${r.stderr}`.trim(), status: r.status };
}

it("夹具边界标记 package.json 自身合规（否则全库档被夹具绊倒）", () => {
  const { out, status } = oxfmtCheckPackageJson(SANDBOX_PACKAGE_MARKER);
  expect(
    status,
    `边界标记没过 oxfmt（改的是 tests/helpers/gate-repo.ts 的 SANDBOX_PACKAGE_MARKER）：\n` +
      `${out}\n--- 标记原文 ---\n${SANDBOX_PACKAGE_MARKER}`,
  ).toBe(0);
});

it("同一份边界标记压成紧凑形态必须判红（负控：上一条不能是「0 个文件」上的假绿）", () => {
  /* 守卫的唯一失效形态是**空转**：oxfmt 若在 mkdtemp 目录里一份都没扫到，它同样退 0，
   * 上一条就成了永远绿。压实形态必然被判脏（#6737 实测 exit 1），于是这条同时证明
   * 「那次调用真的在看这份文件」。 */
  const { out, status } = oxfmtCheckPackageJson(
    '{"name":"gate-sandbox","private":true,"type":"module"}\n',
  );
  expect(status, `紧凑形态竟然判绿 ⇒ 上一条守卫是空转的：\n${out}`).not.toBe(0);
});

describe("oxfmt 格式判据（硬闸）", () => {
  test("全库格式干净 → 通过", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run();
    expect(r.code).toBe(0);
    expect(r.output).toContain("[ok] oxfmt 格式");
  });

  test("未过格式的文件 → 阻断，并指出是哪个文件", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("src/lib/fresh.ts", DIRTY);
    const r = repo.run();
    /* 失败信息带上判据自己的读数：本地绿 / CI 红的形态差，没有这批输出只能猜。 */
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
    expect(r.output).toContain("个文件未过");
  });

  test("把原本干净的文件弄脏 → 同样阻断（没有存量额度）", ({ repo }) => {
    repo.write("src/lib/keep.ts", DIRTY);
    const r = repo.run();
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/keep.ts");
  });

  test("翻硬闸后 --update / --strict 是断头的（不许有隐藏放宽通道）", ({ repo }) => {
    /* 少了这一格，「删了 --update」与「--update 还在但没人调」看起来一样。 */
    repo.write("src/lib/fresh.ts", DIRTY);
    for (const flag of ["--update", "--strict"]) {
      const r = repo.run([flag]);
      expect(r.code, `${flag} 不该放行脏文件`).toBe(1);
      /* 出路不该是「跑 --update 收紧基线」——那条路已经不存在（判据的输出里
       * 只能出现「本判据是硬闸（无基线、无 --update）」这半句声明）。 */
      expect(r.output, `${flag} 的出路不该指向 --update`).not.toContain("--update 收紧");
    }
  });

  test("prettier 入口取不到 → exit 2，且**不许**读成「全库干净」", ({ repo }) => {
    /* 这条钉的是原来的 fail-open（台账 E11）：门禁过去经 `pnpm exec` 找 prettier，
     * 命令找不到时退出 1、stdout 为空，而脚本把「空清单」当成「0 个文件未过」
     * 并打 `[format] OK` 退出 0 —— 依赖缺失 / 形态选错的机器上门禁就这样瞎掉。 */
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run([], { env: { COMFYAPP_OXFMT_ENTRY: undefined } });
    expect(r.code).toBe(2);
    expect(r.output).toContain("找不到 oxfmt 入口");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  test("prettier 退出 1 却一行都没列出来 → exit 2（「没跑成」与「有差异」分开）", ({ repo }) => {
    /* 沙箱里放一个「只按退出码说话」的假入口：`--list-different` 返回 1 的含义是
     * 「有差异，清单在 stdout」，清单为空就说明这句话不可信。 */
    repo.write("src/lib/keep.ts", CLEAN);
    const stubRel = "scripts/fake-oxfmt.cjs";
    repo.write(stubRel, "process.exit(1);\n");
    const stub = join(repo.dir, stubRel);
    const r = repo.run([], { env: { COMFYAPP_OXFMT_ENTRY: stub } });
    expect(r.code).toBe(2);
    expect(r.output).toContain("不是「全库干净」");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  test("oxfmt 清单带 ANSI 颜色码 → 照样认出文件（CI 侧 stdout 着色的形态）", ({ repo }) => {
    /* 真实发生的失效：CI 侧 oxfmt 给文件名上色
     * （`\u001b[38;2;…msrc/lib/fresh.ts\u001b[0m (0ms)`），带码的「文件名」过不了
     * 白名单的路径形态，整张清单被悄悄滤成空 —— 门禁当场读成「命中 0 个」。
     * 这条用例用假入口复刻那批字节，钉住「剥码在解析之前」。 */
    const stubRel = "scripts/fake-oxfmt-color.cjs";
    repo.write(
      stubRel,
      `process.stdout.write("${String.raw`\u001b[38;2;244;191;117;1m`}src/lib/fresh.ts${String.raw`\u001b[0m (1ms)\n"`});\nprocess.exit(1);\n`,
    );
    const stub = join(repo.dir, stubRel);
    const r = repo.run([], { env: { COMFYAPP_OXFMT_ENTRY: stub } });
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
  });

  test("测试 / 根级配置 / 非源码产物落在白名单里 → 不误报", ({ repo }) => {
    // 白名单是「形态」而不是文件列表：新增的这类文件自动豁免。
    // 夹具预建了空的 `src/lib`：oxfmt 对「存在但一个可扫文件都没有」的根报
    // `Expected at least one target file`（exit 2），所以这里放一份干净源文件
    // —— 让 oxfmt 真扫起来，验证的才是「白名单里的脏文件不被误报」。
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("tests/fresh.test.ts", DIRTY);
    /* `scripts/**` / `tools/**` / `e2e/**` 已从白名单移出（ISSUE #3251），这三类
     * 脏文件**必须**被点名 —— 见下面「glob 白名单判定」那张表与 `--changed` 那条。 */
    repo.write("src-tauri/target/debug/build/app-1/out/__global-api-script.js", DIRTY);
    const r = repo.run();
    expect(r.code).toBe(0);
  });
});

describe("glob 白名单判定（纯函数，不跑 prettier）", () => {
  // oxlint-disable-next-line typescript/no-require-imports, typescript/no-var-requires -- 测试加载 CJS 判据模块
  const required: unknown = require("../scripts/gates/check-format.cjs");
  if (!isFormatModule(required)) {
    throw new Error("check-format.cjs 的导出面不对");
  }
  const mod = required;

  /* SAFETY: 类型断言已复核 */
  test.for(
    /* 表里的路径只是**分类样例**，一律用不存在的夹具路径（ISSUE #2830）：写成真路径时，
     * 「按路径引用」那一档会把整份自测算成它们的消费方 —— 改一个 `src/**` 业务文件就拉起
     * 这 40 多秒的一跑。被测脚本自己（`scripts/gates/check-format.cjs`）照旧写真实路径，那是消费关系。 */
    [
      // `scripts/` `tools/` `e2e/` 已从全量档白名单移出（ISSUE #3251）：存量清完，
      // 这三类现在与 `src/**` 同面。
      ["scripts/gates/check-format.cjs", false],
      ["tools/fixture.ts", false],
      ["tests/anything.test.ts", true],
      ["e2e/fixture.spec.ts", false],
      ["docs/api/assets/main.js", true],
      ["fixture.config.js", true],
      ["fixture.config.ts", true],
      // 非源码产物（Rust 壳构建输出）豁免；glob 锚在 src-tauri 下，不是「任何 target 目录」
      ["src-tauri/target/release/build/app-x/out/__global-api-script.js", true],
      ["src-tauri/src/fixture-main.rs", false],
      ["src/lib/target/keep.ts", false],
      ["src/lib/fixture-endpoints.ts", false],
      ["src/components/ui/fixture-button.tsx", false],
      ["src/app/api/health/fixture-route.ts", false],
    ] as const,
  )("%s → ignored=%s", ([rel, expected]) => {
    expect(mod.isIgnored(rel)).toBe(expected);
  });

  test("`*.config.{ts,js}` 这一类花括号展开只匹配一层目录", () => {
    expect(mod.isIgnored("prettier.config.js")).toBe(true);
    expect(mod.isIgnored("src/lib/fixture.config.js")).toBe(false);
  });
});

/**
 * `--staged` 的输入面跳过（ISSUE #1747）。⚠️ 自 ISSUE #2010 起它**不再是钩子里的那一条**（钩子那步整体挪到
 * 平台侧跑全量档），留下是因为 `--staged` 仍是**人的动作**：提交前自查「这批改动有没有带脏文件」，不想扫全库；
 * 判据本体与前一档一字不差（这些用例判的是 flag 语义，与谁在何时敲它无关）。扫描面由 `GLOBS` + `IGNORE_GLOBS`
 * 现算（`src/**`、`.storybook/**`，ISSUE #3251 起纳入的 `scripts/**`、`tools/**`、`e2e/**`，
 * ISSUE #6737 起再纳入 `.md` / `.json` 与整仓扫）：面外 ⇒ 跳过（省全库扫描），面内 ⇒ **照旧真扫**（跳过不是松闸后门）。断言 `code === 0` 之外还看输出：「跳过」与「扫过之后没有脏文件」同码，只看码则「永远跳过」能全绿。 */
describe("oxfmt 格式判据 --staged 输入面跳过（ISSUE #1747）", () => {
  test("暂存文件全在扫描面外 → 跳过（不起 prettier）", ({ repo }) => {
    repo.write("src/lib/dirty.ts", DIRTY);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    /* 改一个不在 `GLOBS` 靶子里的文件。面外的样本自 ISSUE #6737 起是 `.txt`：
     * `.md` 已经**进**了 `GLOBS`，从前那种「用 `docs/*.md` 当样本」的写法会把
     * 「面外 ⇒ 跳过」这条用例变成「面内 ⇒ 真扫」。 */
    repo.write("docs/probe.txt", "随手写的说明\n");
    repo.git("add", "docs/probe.txt");
    const r = repo.run(["--staged"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("未触及扫描面");
    expect(r.output).not.toContain("运行 oxfmt");
  });

  test("暂存脏 `docs/*.md` → 面内，点名阻断（ISSUE #6737）", ({ repo }) => {
    /* #6737 的钉子：`.md` 从前不在 `GLOBS` 里 ⇒ 改文档从来不判，全库重排落地后
     * 主干新进的 changelog 碎片 / 章节正文立刻把全库带脏（实测 7 份）。 */
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("docs/guide.md", "#   标题前有多余空格\n");
    repo.git("add", "docs/guide.md");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("docs/guide.md");
    expect(r.output).not.toContain("未触及扫描面");
  });

  test("暂存脏 `changelog.d/*.json` → 面内，点名阻断（ISSUE #6737）", ({ repo }) => {
    /* `json` 同批进的：台账（`scripts/gates/*.json`）就是手改件，不判它等于
     * 「重排完就漂」留着一条稳定通道。 */
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("changelog.d/probe.json", '{ "a": 1,   "b": 2 }\n');
    repo.git("add", "changelog.d/probe.json");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("changelog.d/probe.json");
  });

  test("暂存 scripts/*.cjs → 改动面判它自己（不再被 IGNORE_GLOBS 豁免，ISSUE #2979）", ({
    repo,
  }) => {
    /* #2979 的钉子：`IGNORE_GLOBS` 收着 `scripts/**`，改动面两档从前对它整类豁免
     * ——「本仓自己的脚本从来没被格式判据看过」。收窄之后改动面 = 改动面 ∩ GLOBS
     * （GLOBS 含 cjs），暂存的脏脚本要被点名并阻断；全量档自 ISSUE #3251 起也扫
     * 它（存量已清零，不再豁免）。 */
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("scripts/probe.cjs", "module.exports = {a:1,   b:2}\n");
    repo.git("add", "scripts/probe.cjs");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).not.toContain("未触及扫描面");
    expect(r.output).toContain("scripts/probe.cjs");
  });

  test("暂存文件落在扫描面内 → 真扫（脏文件照旧阻断）", ({ repo }) => {
    repo.write("src/lib/dirty.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/dirty.ts", DIRTY);
    repo.git("add", "src/lib/dirty.ts");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).not.toContain("未触及扫描面");
    expect(r.output).toContain("src/lib/dirty.ts");
  });

  test("无暂存改动 → 跳过（不为空提交白扫全库）", ({ repo }) => {
    const r = repo.run(["--staged"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("未触及扫描面");
  });

  test("--staged 只判暂存的那一批：面外同仓的脏文件不再被扫", ({ repo }) => {
    /* 判面收窄的钉子（printWidth 80→100 迁移的地基，见判据文件头）：收窄前
     * 命中暂存面后回落**全库**扫 —— 迁移期间那份全库读数对未迁移的存量恒红，
     * 等于每一次碰 src 的提交都被别人的旧文件拦死。收窄后判的是「这一批带进来
     * 的是什么」：暂存的是干净改动 ⇒ 放行，哪怕工作区里还躺着没暂存的脏文件。 */
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", CLEAN2);
    repo.git("add", "src/lib/keep.ts");
    repo.write("src/lib/fresh.ts", DIRTY);
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(0);
    expect(r.output).not.toContain("src/lib/fresh.ts");
  });
});

/**
 * 删除不进判面（ISSUE #4145）：`git diff`（暂存 / 改动两档都一样）会把**删除**的
 * 路径列进改动面，而 oxfmt 按路径读工作区 —— 删除项已无字节可判，靶子全剩不下时
 * 它以「Expected at least one target file」退出 2。现场：#4142 一次只删 14 份垫片
 * + 一份 `.md` 碎片（`.md` 当时不在 GLOBS 里；ISSUE #6737 起在）⇒ 靶子恰好全是删除，
 * 提交被格式门误拦。
 */
describe("oxfmt 格式判据 删除不进判面（ISSUE #4145）", () => {
  test("暂存面靶子全是删除 → 剔除后放行（纯删除提交不再被误拦）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("scripts/old.cjs", "module.exports = { a: 1 };\n");
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.git("rm", "scripts/old.cjs");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("不进格式判面");
    expect(r.output).not.toContain("Expected at least one target file");
  });

  test("删除与改动混在暂存面 → 删除剔除、改动照判（脏文件照样点名）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("scripts/old.cjs", "module.exports = { a: 1 };\n");
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.git("rm", "scripts/old.cjs");
    repo.write("src/lib/fresh.ts", DIRTY);
    repo.git("add", "src/lib/fresh.ts");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
    expect(r.output).not.toContain("scripts/old.cjs");
  });
});

/**
 * `--staged` 的输入面不只管「哪些路径」，还得管「这些路径的内容从哪来」（ISSUE #3259）。
 * 现场：暂存一份脏文件、再把工作区改干净却不重新 `git add`（AM），oxfmt 按路径读工作区
 * ⇒ 判绿，而提交进历史的是 index 里那份没过格式的 blob。这里五条一起钉：① 两个方向的
 * 不一致都不给结论（exit 2 + 点名 + 绝不判绿/判红）② 一致时照旧判绿、照旧判红 ③ 面外
 * 那份**已跟踪**的脏文件（改了但没暂存）不误报 —— 「只判暂存的那一批」不许被守卫撑破。
 */
describe("oxfmt 格式判据 --staged 暂存面 ⇄ 工作区一致性（ISSUE #3259）", () => {
  test("index 脏 / 工作区干净（AM）→ exit 2 不给结论，绝不判绿", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", DIRTY);
    repo.git("add", "src/lib/keep.ts");
    /* 关键一跳：工作区改干净但**不重新 git add** —— index 里躺着的仍是脏 blob。
     * 旧实现在这里会念「命中 0 个（暂存面）」并放行，正是本单要堵的那扇门。 */
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(2);
    expect(r.output).toContain("src/lib/keep.ts");
    expect(r.output).toContain("不给结论");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  test("index 干净 / 工作区又改脏 → 同样 exit 2（既不假红也不假绿）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", CLEAN2);
    repo.git("add", "src/lib/keep.ts");
    repo.write("src/lib/keep.ts", DIRTY);
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(2);
    expect(r.output).toContain("src/lib/keep.ts");
    expect(r.output).not.toContain("个文件未过");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  test("两边一致且干净 → 照旧判绿（守卫不误伤普通提交）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", CLEAN2);
    repo.git("add", "src/lib/keep.ts");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("[ok] oxfmt 格式");
  });

  test("两边一致但脏 → 照旧 exit 1 并点名（守卫不吞真红）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", DIRTY);
    repo.git("add", "src/lib/keep.ts");
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/keep.ts");
    expect(r.output).toContain("个文件未过");
  });

  test("面外那份已跟踪文件改脏未暂存 → 仍判绿（交集只取 hits）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.write("src/lib/other.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    repo.write("src/lib/keep.ts", CLEAN2);
    repo.git("add", "src/lib/keep.ts");
    /* `other.ts` 已跟踪、被改脏、但没暂存 ⇒ 不在 hits 内。`git diff --name-only`
     * 会列出它；守卫必须靠「交集只取 hits」放行，否则每次部分暂存都白挨一次 exit 2。 */
    repo.write("src/lib/other.ts", DIRTY);
    const r = repo.run(["--staged"]);
    expect(r.code, r.output).toBe(0);
    expect(r.output).not.toContain("src/lib/other.ts");
  });
});

/**
 * 合并态下的 `--staged` 输入面（ISSUE #2747）。现场：解冲突时 D0 把主干带来的存量未格式化文件当成本次提交
 * （合并未提交时 `git diff --cached` 是**相对第一父提交**的全量差异，不是「本次改动」），于是一次与本 PR 无关
 * 的解冲突被别人的旧账拦死；同链 `--changed` 却给「0 个在靶子内」。四条用例钉：①收窄生效（主干存量不被点名）
 * ②本地档（无平台旗标、走 merge-base 兜底）也成立 ③收窄不是消音（本分支面内文件仍被点名阻断）④合并态消失即回判据面内 —— 没有 ④，「把 `--staged` 实现成永远跳过」也能全绿。 */
describe("oxfmt 格式判据 --staged 在合并态收窄输入面（ISSUE #2747）", () => {
  /** 合并来源那条分支的 tip sha（`CNB_PULL_REQUEST_TARGET_SHA` 的形状）。 */
  function shaOf(dir: string, ref: string): string {
    return execFileSync("git", ["rev-parse", ref], { cwd: dir, encoding: "utf8" }).trim();
  }

  /**
   * 夹具的 `repo.git` / `repo.commit` 是 `stdio: "ignore"`（各自注释写明），于是「造历史」一失败屏幕上只剩
   * `Command failed`，git 原话读不到 —— 正是本文件反复在防的「报错指不到夹具」。造合并现场要六步 git，
   * 这里自带 stderr：失败时把 git 的原话抛出来。
   */
  function gitOf(dir: string, args: Array<string>): string {
    try {
      return execFileSync("git", args, {
        cwd: dir,
        encoding: "utf8",
        env: gitSandboxEnv(),
      }).trim();
    } catch (error) {
      const fields = isRecord(error) ? error : null;
      const stderr = fields?.["stderr"];
      const message = fields?.["message"];
      /* 空串 stderr 也算「没拿到那句话」（git 走 stdout-only 失败形态时就是这样），
       * 所以这里判的是「有没有内容」而不是「是不是 undefined」—— 用 `??` 会把空串端出去。 */
      let why: string;
      if (typeof stderr === "string" && stderr.trim() !== "") {
        why = stderr;
      } else {
        why = typeof message === "string" ? message : String(error);
      }
      throw new Error(`git ${args.join(" ")} 失败：${why}`, { cause: error });
    }
  }

  /**
   * 造两条线并停在「合并已解完、提交未落地」那一态：master 上加一份**脏**文件（主干存量），分支上按 `mine`
   * 加一份自己的文件。
   * @returns 合并来源那一头的 sha（当 `CNB_PULL_REQUEST_TARGET_SHA` 用）
   */
  function toMergeState(
    repo: {
      dir: string;
      write: (rel: string, content: string) => void;
    },
    mine: string,
  ): string {
    const dir = repo.dir;
    repo.write("src/lib/keep.ts", CLEAN);
    gitOf(dir, ["add", "-A"]);
    gitOf(dir, ["commit", "-qm", "seed"]);
    /* `branch -M master`：把当前分支钉成**字面名** `master`（夹具的 `git init -q` 用
     * 宿主的默认分支名）。本地那一档要靠 `resolveMergeBaseRef` 的兜底链，而它认的是
     * `master` 这个名字 —— 不钉住它，换一台机器（默认分支叫 `main`）就换一条断言。 */
    gitOf(dir, ["branch", "-M", "master"]);
    gitOf(dir, ["checkout", "-q", "-b", "feat/x"]);
    repo.write("src/lib/mine.ts", mine);
    gitOf(dir, ["add", "-A"]);
    gitOf(dir, ["commit", "-qm", "mine"]);
    gitOf(dir, ["checkout", "-q", "master"]);
    repo.write("src/lib/legacy.ts", DIRTY);
    gitOf(dir, ["add", "-A"]);
    gitOf(dir, ["commit", "-qm", "legacy-on-master"]);
    const target = shaOf(dir, "HEAD");
    gitOf(dir, ["checkout", "-q", "feat/x"]);
    /* `--no-commit`：把仓库停在合并态（`MERGE_HEAD` 在场）—— 这正是被拦那一刻的形状。 */
    gitOf(dir, ["merge", "--no-commit", "--no-edit", "master"]);
    return target;
  }

  test("平台基线那一档：主干带来的脏存量不再被点名，屏幕上念出收窄了多少", ({ repo }) => {
    const target = toMergeState(repo, CLEAN2);
    const r = repo.run(["--staged"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: target },
    });
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("合并态（MERGE_HEAD 在场）");
    expect(r.output).toContain("暂存面 1 份 → 收窄到 1 份");
    expect(r.output).not.toContain("src/lib/legacy.ts");
  });

  test("本地那一档（没有平台旗标，走 merge-base 兜底）给出同一个面", ({ repo }) => {
    toMergeState(repo, CLEAN2);
    const r = repo.run(["--staged"], NO_PLATFORM_TARGET);
    expect(r.code, r.output).toBe(0);
    expect(r.output).toContain("暂存面 1 份 → 收窄到 1 份");
    expect(r.output).not.toContain("src/lib/legacy.ts");
  });

  test("收窄不是消音：合并时动了本分支自己面内的文件，照样被点名", ({ repo }) => {
    toMergeState(repo, CLEAN2);
    /* 解冲突那一步顺手把**本 PR 自己带的那份**文件改脏了（这条正是要判的形状）：
     * 它在「本分支相对目标带来的那一份」面内 ⇒ 收窄之后仍然留着它 ⇒ 阻断并点名。
     * 用 git 直接造这一步（不走 `repo.commit`）：这次改的是**未提交的暂存内容**，
     * 提交它就不是「合并那一刻」的形状了。 */
    repo.write("src/lib/mine.ts", DIRTY);
    gitOf(repo.dir, ["add", "src/lib/mine.ts"]);
    const r = repo.run(["--staged"], NO_PLATFORM_TARGET);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/mine.ts");
    /* 只点名这一份 —— 主干那份仍不在面内（两条同时断言，才排除「整个跳过」与
     * 「把两份都端上来」这两个相反的错误实现）。 */
    expect(r.output).not.toContain("src/lib/legacy.ts");
  });

  test("解冲突时新建的文件也要判，不许被收窄漏掉（ISSUE #4586）", ({ repo }) => {
    toMergeState(repo, CLEAN2);
    /* 解冲突时**新建**一份两边原本都没有的文件并暂存：它在暂存面（相对第一父）里，
     * 却**不在**「本分支相对分叉点带来的那一份」里 —— 旧的收窄（按分叉点以来的
     * 分支改动求交集）会把它滤掉，格式检查就此漏判。#4586 的现场：合并提交
     * 48cea7615 里解冲突时新建的 log-display-prefs.test.ts 本地绿、GA 的
     * `--changed` 红。判据必须点名它。 */
    repo.write("src/lib/resolved-new.ts", DIRTY);
    gitOf(repo.dir, ["add", "src/lib/resolved-new.ts"]);
    const r = repo.run(["--staged"], NO_PLATFORM_TARGET);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/resolved-new.ts");
    /* 主干带来的存量仍不在面内（#2747 的收窄不因本次修复回潮）。 */
    expect(r.output).not.toContain("src/lib/legacy.ts");
  });

  test("对照：合并状态一消失，同一批主干文件回到判据面内", ({ repo }) => {
    toMergeState(repo, CLEAN2);
    gitOf(repo.dir, ["commit", "-qm", "merge-it"]);
    /* 把合并提交退回第一父：索引不动 ⇒ 暂存面 = 主干那份 delta，而 `MERGE_HEAD` 已不在。
     * 这一步之后判据必须**照旧**点名它 —— 收窄只绑在合并态，不是一副永久眼罩。 */
    gitOf(repo.dir, ["reset", "-q", "--soft", "HEAD^"]);
    const r = repo.run(["--staged"], NO_PLATFORM_TARGET);
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/legacy.ts");
    expect(r.output).not.toContain("合并态（MERGE_HEAD 在场）");
  });
});

/**
 * `--changed`：改动面档（printWidth 80→100 增量迁移的执行档，平台侧与 check:all 用）。改动面取自
 * `changed-scope.mjs` 的 `resolveChangedFiles`（唯一出处，§12.18）：给了 `CNB_PULL_REQUEST_TARGET_SHA` 就按它
 * 三点 diff —— 所以每条用例自己给基线 sha，不依赖 git 默认分支名，也不踩 `resolveMergeBaseRef` 兜底链。
 * 与 `--staged` 同一条纪律：跳过与「扫过之后没有脏文件」同一个退出码，所以每条断言都同时看输出（§11.23）。 */
describe("oxfmt 格式判据 --changed 改动面档", () => {
  test("改动面里有未过格式的文件 → 阻断，并指出是哪个文件", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/fresh.ts", DIRTY);
    repo.git("add", "-A");
    repo.commit("dirty");
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
  });

  test("改动面全在扫描面外 → 跳过（不起 oxfmt）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    /* `scripts/**` 自 ISSUE #2979 起**在**改动面里（见上一条）；`.md` / `.json` 自
     * ISSUE #6737 起也在。所以「面外」要用 oxfmt 不认的形状 —— `.txt`。 */
    repo.write("docs/probe.txt", "随手写的说明\n");
    repo.git("add", "-A");
    repo.commit("docs-only");
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code).toBe(0);
    expect(r.output).toContain("未触及扫描面");
    expect(r.output).not.toContain("运行 oxfmt");
  });

  test("改动面里混着扫描面外的文件 → 只判扫描面内的那份", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/fresh.ts", CLEAN);
    /* 面外的脏文件不进 oxfmt 的目标集（`.txt` 不在 `GLOBS` 里，`.md` / `.json` 自
     * ISSUE #6737 起已进）；面内那份是干净的 ⇒ 结论仍是 0。 */
    repo.write("docs/fresh.txt", "随手写的说明\n");
    repo.git("add", "-A");
    repo.commit("mixed");
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(0);
  });

  test("改动面取不到（没有任何提交）→ exit 2，不冒充干净", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    const r = repo.run(["--changed"]);
    expect(r.code).toBe(2);
    expect(r.output).toContain("改动面没算出来");
    expect(r.output).not.toContain("[ok] oxfmt 格式");
  });

  test("未跟踪的脏文件也进改动面（#5628：提交前 `format:check` 要有对象）", ({ repo }) => {
    /* 旧口径只读 `<基线>...HEAD`，于是「改完还没 git add」时它报 0 个改动文件并跳过。
     * 现在改动面 = 已提交区间 ∪ 暂存 / 未暂存 / 未跟踪；这条钉住未跟踪那一档。 */
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/fresh.ts", DIRTY);
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/fresh.ts");
    expect(r.output).toContain("未暂存 / 未跟踪");
  });

  test("已暂存但未提交的脏文件也进改动面（#5628）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/staged.ts", DIRTY);
    repo.git("add", "src/lib/staged.ts");
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/staged.ts");
  });

  test("已跟踪文件的未暂存改动也进改动面（#5628）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/keep.ts", DIRTY);
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(1);
    expect(r.output).toContain("src/lib/keep.ts");
  });

  test("本地改动全是干净的 ⇒ 判过（不因「有改动」就报红）", ({ repo }) => {
    repo.write("src/lib/keep.ts", CLEAN);
    repo.git("add", "-A");
    repo.commit("clean-baseline");
    const base = gitSha(repo.dir);
    repo.write("src/lib/clean-new.ts", CLEAN);
    const r = repo.run(["--changed"], {
      env: { CNB_PULL_REQUEST_TARGET_SHA: base },
    });
    expect(r.code, r.output).toBe(0);
  });
});
