/**
 * 「双亲在、内容丢了一侧」提交前档的执行者自测（规范 §11.23.6 / ISSUE #1618）。与 1-1 共用内核 `findEarlierVersion`，区别是它跑在
 * **合并进行中**（`MERGE_HEAD` 在场、结果在索引里），判**本次结果**。写宽了会把「对方那版本就该覆盖本侧」的正当取一侧报成退回，写窄了真事故
 * （`ad81a912` / `bdabd26f` 形态全对的合并）一个都拦不住 —— 故 8 条验收各配真 git 样本（阻断 / 放行 / 非合并零输出 / `--amend` / 生成物 / 非 git 目录 / 混合），另判钩子接线。
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { copyGateDeps, defineGateRepo, describe, type GateRepo } from "./helpers/gate-repo";
import { vi } from "vitest";

/* 每条用例都要真跑 git（init / add / commit / merge / checkout），负载高的机器上
 * 默认超时经常不够 —— 文件级放宽到 30s，只影响本文件。 */
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/* #3930：`scripts/` 按家族归入域子目录后，这个判据住在 `gates/` 下、它那两个兄弟件住在
 * `base-check/` 下。`defineGateRepo` 的 `script` 按「相对于 `scripts/` 的子路径」收，
 * 工作区里也照原样落成 `scripts/gates/…` —— 判据靠 `../base-check/merged-side-loss-core.mjs`
 * 拉内核，两边的落点都必须与真布局一致（依赖链按 basename 定源、按说明符定落点）。 */
const SCRIPT = "gates/check-pending-merge-loss.mjs";
/** 兄弟件在真仓库里的目录（#3930 之后它们归 `base-check/`）：`copy` 的 `from` 从这里取。 */
const SIBLING_SRC_DIR = "scripts/base-check";
/** 这个脚本的**同级依赖**。清单只在这里出现一次：共享夹具与 ⑦ 那个「故意不带 git」的
 *  裸目录都要把它们带上，抄成两份的后果是「加第三份依赖时只有其中一处跟着改」，
 *  而表现是子进程 `MODULE_NOT_FOUND` —— 看着像判据坏了，不像漏拷。 */
const SIBLINGS = ["merged-side-loss-core.mjs", "merged-side-loss-git.mjs"];

const { test, expect } = defineGateRepo({
  script: SCRIPT,
  /* 判据用 `import "../base-check/merged-side-loss-core.mjs"` 拉内核、用
   * `merged-side-loss-git.mjs` 取证 —— 说明符不按目录扫，只能由 `copy` 带进来，
   * 落点必须**照着说明符**：`scripts/gates/../base-check/<f>`。 */
  copy: SIBLINGS.map((f) => ({ from: `${SIBLING_SRC_DIR}/${f}`, to: `${SIBLING_SRC_DIR}/${f}` })),
  setup: (repo: GateRepo) => {
    repo.git("init", "-q", "-b", "main", ".");
    repo.git("config", "user.email", "gate@example.com");
    repo.git("config", "user.name", "gate");
    repo.git("config", "commit.gpgsign", "false");
  },
});

/**
 * 造一个「解冲突后待提交」的合并现场：main 与 feat 都改了 `a.ts` 与 `b.ts`，取谁那一版由调用方决定。
 * 返回解冲突前的两版内容，便于用例把「本侧 / 对方侧」写清楚。
 */
function startConflict(repo: GateRepo) {
  repo.write("src/a.ts", "a=1\n");
  repo.write("src/b.ts", "b=1\n");
  repo.git("add", "-A");
  repo.commit("chore: 初始化");

  repo.git("checkout", "-q", "-b", "feat");
  repo.write("src/a.ts", "a=feat\n");
  repo.write("src/b.ts", "b=feat\n");
  repo.git("add", "-A");
  repo.commit("feat: 对方侧改了两个文件");

  repo.git("checkout", "-q", "main");
  repo.write("src/a.ts", "a=main\n");
  repo.write("src/b.ts", "b=main\n");
  repo.git("add", "-A");
  repo.commit("chore: 本侧也改了两个文件");

  /* 冲突是预期内的：merge 会以非零退出，这里只要现场，不要它成功。 */
  try {
    repo.git("merge", "feat");
  } catch {
    /* catch-ignore: 测试故意制造合并冲突以验证守卫，冲突属预期现场 */
  }
}

describe("check-pending-merge-loss —— 提交前档（整份取非 HEAD 侧）", () => {
  test("① 某文件整份取非 HEAD 侧 → 阻断并指名文件", ({ repo }) => {
    startConflict(repo);
    /* a.ts 正确保留两侧；b.ts 整份取 feat（非 HEAD）那一版。 */
    repo.write("src/a.ts", "a=main+feat\n");
    repo.write("src/b.ts", "b=feat\n");
    repo.git("add", "-A");

    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("src/b.ts");
    /* a.ts 是正常解出来的，不该被算成取一侧。 */
    expect(output).not.toContain("src/a.ts");
  });

  test("② 正确保留两侧的合并 → 放行", ({ repo }) => {
    startConflict(repo);
    repo.write("src/a.ts", "a=main+feat\n");
    repo.write("src/b.ts", "b=main+feat\n");
    repo.git("add", "-A");

    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("OK");
  });

  test("③ 非合并提交 → 零输出（不加噪声/耗时）", ({ repo }) => {
    repo.write("src/a.ts", "a=1\n");
    repo.git("add", "-A");
    repo.commit("chore: 普通提交");

    const { code, output } = repo.run();
    expect(code).toBe(0);
    /* #1618 验收标准 3 明确要求这一档**零输出** —— 普通提交每次都会走到它。 */
    expect(output).toBe("");
  });

  test("④ --amend（source=commit）→ 放行", ({ repo }) => {
    startConflict(repo);
    /* 就算把 b.ts 整份取了对方那一版，amend 形态也不判 —— 父提交不从 MERGE_HEAD 来。 */
    repo.write("src/b.ts", "b=feat\n");
    repo.git("add", "-A");

    const { code, output } = repo.run(["commit"]);
    expect(code).toBe(0);
    expect(output).toContain("source=commit");
  });

  test("⑤ 只有对方动过那个文件 → 放行（HEAD 侧没改过它）", ({ repo }) => {
    /* 这一条是**误报防线**：feat 动了 c.ts、main 一个字没碰 —— 合并里取 feat 那版
     * 是正常且唯一的选择，绝不能被报成「整份取一侧」。 */
    repo.write("src/a.ts", "a=1\n");
    repo.write("src/c.ts", "c=1\n");
    repo.git("add", "-A");
    repo.commit("chore: 初始化");

    repo.git("checkout", "-q", "-b", "feat");
    repo.write("src/c.ts", "c=feat\n");
    repo.git("add", "-A");
    repo.commit("feat: 对方改 c.ts");

    repo.git("checkout", "-q", "main");
    repo.write("src/a.ts", "a=main\n");
    repo.git("add", "-A");
    repo.commit("chore: 本侧只改 a.ts");

    /* a.ts 与 c.ts 改的是不同文件 → 无冲突，自动合并。为造出「待提交的合并」，
     * 用 --no-commit 停在中途。 */
    repo.git("merge", "--no-commit", "--no-ff", "feat");

    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("OK");
  });

  test("⑥ 生成物整份取一侧 → 不报（退回即常态）", ({ repo }) => {
    repo.write("docs/generated/modules/lib_x.html", "<html>v1</html>\n");
    repo.write("src/a.ts", "a=1\n");
    repo.git("add", "-A");
    repo.commit("chore: 初始化");

    repo.git("checkout", "-q", "-b", "feat");
    repo.write("docs/generated/modules/lib_x.html", "<html>v-feat</html>\n");
    repo.write("src/a.ts", "a=feat\n");
    repo.git("add", "-A");
    repo.commit("feat: 对方改产物与 a.ts");

    repo.git("checkout", "-q", "main");
    repo.write("docs/generated/modules/lib_x.html", "<html>v-main</html>\n");
    repo.write("src/a.ts", "a=main\n");
    repo.git("add", "-A");
    repo.commit("chore: 本侧也改产物与 a.ts");

    try {
      repo.git("merge", "feat");
    } catch {
      /* catch-ignore: 测试故意制造冲突现场，清理失败属预期可忽略 */
    }
    /* 结果：产物整份取 feat 版（常态，不判）；a.ts 正确保留两侧。 */
    repo.write("docs/generated/modules/lib_x.html", "<html>v-feat</html>\n");
    repo.write("src/a.ts", "a=main+feat\n");
    repo.git("add", "-A");

    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("OK");
  });

  test("⑦ 非 git 目录 → 放行不崩", () => {
    /* 这一条要的正是**没有 git** 的工作区，不走共享夹具（它的 setup 会 init 仓库）。
     * 自己造一个裸目录：判据取不到 git 事实时应放行，而不是抛错。 */
    const bare = mkdtempSync(join(tmpdir(), "pending-merge-loss-nogit-"));
    try {
      /* 裸目录里照**原布局**铺开：判据按 `../base-check/<f>` 解析兄弟件，相对的是它自己
       * 所在目录 —— 所以 `scripts/` 那一层可以不带，但 `gates/` ⇄ `base-check/` 这对
       * 兄弟目录必须原样保留，否则判据一 import 就 `ERR_MODULE_NOT_FOUND`。 */
      for (const [src, dest] of [
        [`scripts/${SCRIPT}`, SCRIPT] as [string, string],
        ...SIBLINGS.map((x): [string, string] => [`${SIBLING_SRC_DIR}/${x}`, `base-check/${x}`]),
      ]) {
        mkdirSync(dirname(join(bare, dest)), { recursive: true });
        copyFileSync(join(process.cwd(), src), join(bare, dest));
      }
      copyGateDeps(join(bare, SCRIPT));
      const output = execFileSync(process.execPath, [join(bare, SCRIPT)], {
        cwd: bare,
        encoding: "utf8",
      });
      expect(output).toContain("不在 git 检出里");
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("⑧ 混合：只报该报的那一份", ({ repo }) => {
    startConflict(repo);
    repo.write("src/a.ts", "a=main+feat\n"); // 正确
    repo.write("src/b.ts", "b=feat\n"); // 整份取一侧
    repo.git("add", "-A");

    const { code, output } = repo.run(["--status"]);
    expect(code).toBe(0);
    expect(output).toContain("1 份疑似");
  });

  /* ── 认账出口（§11.23.6 里那句「在提交信息里写清为什么」的执行者）──────────
   *
   * 这条出口此前**没有执行者**：判据的提示写着「逐份确认后按原样提交，并在提交信息里
   * 写清为什么」，而无论怎么写都照拦 —— 于是唯一的出路退化成 `--no-verify`（把整条
   * 钩子关掉，连带分支守卫与全部结构判据）。下面四条钉的是它真的读消息、真的按份认。 */
  const ACK_FILE = "src/b.ts";
  function ackedMerge(repo: GateRepo, message: string) {
    startConflict(repo);
    repo.write("src/a.ts", "a=main+feat\n");
    repo.write("src/b.ts", "b=feat\n");
    repo.git("add", "-A");
    repo.write("commit-msg.txt", message);
    return repo.run(["commit-msg.txt", "merge"]);
  }

  test("⑨ 消息里逐份点名并给出理由 → 放行", ({ repo }) => {
    const { code, output } = ackedMerge(
      repo,
      [
        "Merge feat into main",
        "",
        `整份取一侧 ${ACK_FILE}（= feat 那一份），理由是对方那次改动重做了同一件事，本侧那笔已被取代。`,
      ].join("\n"),
    );
    expect(code, output).toBe(0);
    expect(output).toContain("放行");
    expect(output).toContain(ACK_FILE);
  });

  test("⑩ 只有一句「我确认了」没有落款 → 照拦（认账要说明在认哪一档账）", ({ repo }) => {
    const { code, output } = ackedMerge(
      repo,
      `Merge feat into main\n\n我确认过了，取对方那一版是 ${ACK_FILE}。\n`,
    );
    expect(code).toBe(1);
    expect(output).toContain("没有认账落款");
  });

  /* ⑪ 拆成两条用例：每条自带一份干净工作区（同一份 `repo` 上连着解两次冲突，
   * 第二次的 `checkout -b feat` 会撞上第一次留下的分支）。 */
  test("⑪a 落款在、但只有路径没有理由 → 照拦（清单行不算「写清为什么」）", ({ repo }) => {
    const { code, output } = ackedMerge(
      repo,
      `Merge feat into main\n\n整份取一侧:\n  - ${ACK_FILE}\n`,
    );
    expect(code).toBe(1);
    expect(output).toContain("没写清为什么");
    expect(output).toContain(ACK_FILE);
  });

  test("⑪b 理由给足了、点的却不是被拦的那一份 → 照拦（认账要逐份）", ({ repo }) => {
    const { code, output } = ackedMerge(
      repo,
      `Merge feat into main\n\n整份取一侧 src/other.ts，理由是它与本侧无关。\n`,
    );
    expect(code).toBe(1);
    expect(output).toContain("没写清为什么");
    expect(output).toContain(ACK_FILE);
  });
});

describe("check-pending-merge-loss —— 钩子接线", () => {
  test(".githooks/prepare-commit-msg 接上了这条判据并透传 $2", () => {
    const hook = readFileSync(join(process.cwd(), ".githooks", "prepare-commit-msg"), "utf8");
    /* 判据写得对、钩子没接上 = 没有执行者（§13.5.12 的立案现场）。
     * 少传 $2 会让 amend 那条误报防线失效，且是静默的；少传 $1 会让「逐份认账」那条
     * 出口永远读不到消息 —— 表现是**每一份都照拦**，而提示里还写着可以认账。 */
    expect(hook).toContain("scripts/gates/check-pending-merge-loss.mjs");
    expect(hook).toContain('"$1"');
    expect(hook).toContain('"$2"');
    /* 与形态档（#1594）一前一后都在同一个入口里。 */
    expect(hook).toContain("scripts/gates/check-merge-parents.mjs");
  });

  test("与 1-1 共用内核（不许抄成第二份检测实现）", () => {
    const gate = readFileSync(
      join(process.cwd(), "scripts", "gates/check-pending-merge-loss.mjs"),
      "utf8",
    );
    /* #3930 之后内核住 `scripts/base-check/`，说明符跟着变成 `../base-check/…` ——
     * 这一格判的是「执行者没有自己再实现一份检测」，不是那个相对路径的写法。 */
    expect(gate).toContain("merged-side-loss-core.mjs");
    /* 检测核心只在核心里有；执行者里不许再出现「自己 walk 历史比 blob」的第二份。 */
    expect(gate).toContain("findEarlierVersion");
  });
});
