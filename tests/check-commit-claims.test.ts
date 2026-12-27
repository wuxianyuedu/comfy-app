/**
 * 「提交信息里的声明 ⇄ 那次提交的事实」契约测试（ISSUE #1605 / 规范 §11.23）。立案现场 `ad81a912`：信息自称
 * 「§13.5.13 / §13.6.3 两节照旧保留」，而树里两节一次都不出现、62 份文件被退回。输入全是 git 对象数据库，
 * mock 等于重实现核对（唯一失效形态是「拿错一次提交的事实」），故真 `git init` + 真 `git show`；九条覆盖对应实测坑。
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, test as vitestTest } from "vitest";

import { defineGateRepo, type GateRepo } from "./helpers/gate-repo";
import { extractClaims } from "../scripts/gates/check-commit-claims.mjs";

const { test, expect: repoExpect } = defineGateRepo({
  script: "gates/check-commit-claims.mjs",
  dirs: ["docs/standards", "src"],
  /* 「被删路径的残余引用」那一格（ISSUE #5432）是**同目录的第二个模块**，由
   * `check-commit-claims.mjs` 静态 import —— 夹具不自动带它（自动补齐只认
   * `.cjs` / `.ts` 的 `require` 族，本模块是 `.mjs`）。 */
  copy: [
    {
      from: "scripts/gates/claimed-file-retirement.mjs",
      to: "scripts/gates/claimed-file-retirement.mjs",
    },
  ],
  workdir: "commit-claims",
  /* 夹具就绪后 `git init` 一个空仓库：本判据的被测输入就是**提交对象**
   * （树 / 信息 / diff 名单），没有提交历史它无从判起。 */
  setup: (repo) => {
    repo.git("init", "-q", "-b", "main", ".");
  },
});

/** 夹具的工作区句柄（`GateRepo` 由共享夹具导出，见 §11.16.1）。 */
type Repo = GateRepo;

/**
 * 外来值（子进程 stdout 的 JSON / `execFileSync` 抛出的对象）一律先落 `unknown`：
 * 过这道守卫拿到宽松对象视图，再逐字段 `typeof` 收窄才使用，不用类型断言。
 */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** `--json` 的审计载荷：逐字段认 `verdict` 与 `audits` 这一层。 */
type AuditRow = { claim: { target: string }; verdict: string };
type AuditPayload = { audits: Array<{ rows: Array<AuditRow> }>; verdict: string };
function isAuditPayload(v: unknown): v is AuditPayload {
  return isRecord(v) && typeof v["verdict"] === "string" && Array.isArray(v["audits"]);
}

/**
 * 把当前工作区的全部改动提交上去。夹具自带的 `repo.commit` 只调 `git commit`（不 `add`），服务的是
 * 「提交拓扑」那类判据（`check-branch-guard` 显式 `add` 一次）。本判据每步都是「写 → 提交 → 再写 →
 * 再提交」，所以补一层 `add -A` 的本地包装，不改共享夹具（§11.16.1 的连带面，理由不足就别动）。
 */
function commitAll(repo: Repo, message: string): void {
  repo.git("add", "-A");
  repo.commit(message);
}

/** 规范文档的最小骨架：判据只认 `#… <号> ` 这个标题形态。 */
function docWith(...sections: Array<string>): string {
  return sections.map((n) => `### ${n} 某节标题\n\n正文。\n`).join("\n");
}

/* ── ① 立案现场：那句反事实的声明必须红 ───────────────────────────── */

test("§x.y 照旧保留 而该节不在那次提交的树里 → 红", ({ repo }) => {
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "feat: 某次改动");
  repo.write("src/a.ts", "export const a = 1;\n");
  commitAll(repo, "feat: 收掉一批红\n\nmaster 新增的 §13.5.13 / §13.6.3 两节照旧保留。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("§13.5.13");
  repoExpect(output).toContain("§13.6.3");
  repoExpect(output).toContain("一次都不出现");
});

test("声明与该节一致时 → 绿", ({ repo }) => {
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.13", "13.6.3"));
  commitAll(repo, "docs: 补两节");
  repo.write("src/a.ts", "export const a = 2;\n");
  commitAll(repo, "feat: 某次改动\n\nmaster 新增的 §13.5.13 / §13.6.3 两节照旧保留。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("都与事实一致");
});

/* ── ①b 扫描面：审「最新一笔」会漏掉批次里较早的那笔（ISSUE #2070）──── */

test("假声明在较早那笔上：只审 HEAD 漏过，审区间抓到", ({ repo }) => {
  /* 立案形状（`ad81a912`）：作者推送那一刻被说一句，合并后 HEAD 前进 ⇒「只审最近一次提交」的执行者
     再也看不到它。所以两态都要钉：默认（HEAD 一笔）⇒ **漏过**（记的是缺陷本身）；交一段区间 ⇒ 抓到，
     且点名较早那一笔而非最新那一笔。执行者（`premerge-check.mjs` 的 `claims` 段）交 `<分叉点>..HEAD`；
     那里「取哪些提交」由编排决定，本文件只判「给了区间就真逐条审」。 */
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 101;\n");
  commitAll(repo, "feat: 带假声明的那笔\n\nmaster 新增的 §13.5.13 两节照旧保留。");
  /* 之后再一笔干净的 —— 它就是「合并后 HEAD 的前进」那一格的最小复现。 */
  repo.write("src/b.ts", "export const b = 1;\n");
  commitAll(repo, "feat: 之后的一笔（没有声明）");

  const headOnly = repo.run(["--commit", "HEAD"]);
  repoExpect(headOnly.code).toBe(0);
  repoExpect(headOnly.output).toContain("没有可机械核对的声明");

  const batch = repo.run(["HEAD~2..HEAD"]);
  repoExpect(batch.code).toBe(1);
  repoExpect(batch.output).toContain("声明与事实矛盾");
  repoExpect(batch.output).toContain("§13.5.13");
  // 点名点到的是那笔说谎的（打印行是「<sha8> <subject>」），不是顶端那笔 ——
  // 夹具的 `git` 句柄只落命令、不回 stdout，所以按 subject 认，不抄 sha。
  repoExpect(batch.output).toContain("带假声明的那笔");

  /* 逐条都审：区间里 2 笔，`--json` 的 `commits` 就得是 2 ——
   * 「拿到区间却只审顶端」会同时过掉上面两条断言。 */
  const asJson = repo.run(["HEAD~2..HEAD", "--json"]);
  const parsed: unknown = JSON.parse(asJson.output);
  repoExpect(isRecord(parsed) ? parsed["commits"] : undefined).toBe(2);
});

test("区间里没有提交 ⇒ 退 0 并说「无可审，不是判过」（不许折成「取不到」）", ({ repo }) => {
  /* 这是合并前常见的一态：`<分叉点> == HEAD`（刚 fetch 完、分支还没带新东西）。
   * 旧形态把它报成「取不到要审的提交」并退 2 —— 那是把「没带东西」说成
   * 「判据坏了」，而 2 在本仓的口径里是「没跑起来、不构成证据」。 */
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "docs: 起点");

  const { code, output } = repo.run(["HEAD..HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("无可审");
  repoExpect(output).not.toContain("取不到要审的提交");
});

test("spec 本身跑不动（rev 不存在）⇒ 还是退 2，与上面那档分开", ({ repo }) => {
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "docs: 起点");

  const { code, output } = repo.run(["no-such-rev..HEAD"]);
  repoExpect(code).toBe(2);
  repoExpect(output).toContain("取不到要审的提交");
});

/* ── ② / ③ 并列章节各算一条、折行拼回一句 ─────────────────────────── */

test("同一句里并列的两个章节各报一条（不是只报一个）", ({ repo }) => {
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 3;\n");
  commitAll(repo, "feat: 某次改动\n\n§13.5.13 / §13.6.3 两节照旧保留。");

  const { code, output } = repo.run(["--commit", "HEAD", "--json"]);
  repoExpect(code).toBe(1);
  const parsed: unknown = JSON.parse(output);
  if (!isAuditPayload(parsed)) {
    throw new Error("check-commit-claims.mjs 的 --json 审计载荷形状不对");
  }
  repoExpect(parsed.verdict).toBe("contradicted");
  const targets = parsed.audits[0]!.rows.filter((r) => r.verdict === "contradicted")
    .map((r) => r.claim.target)
    .sort();
  repoExpect(targets).toEqual(["13.5.13", "13.6.3"]);
});

test("折行的提交信息要能拼回一句（`§13.5.13 /` 与 `§13.6.3 两节…保留` 分两行）", ({ repo }) => {
  repo.write("docs/standards/13-提交与-code-review.md", docWith("13.5.12"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 4;\n");
  commitAll(repo, "feat: 某次改动\n\nmaster 新增的 §13.5.13 /\n§13.6.3 两节照旧保留。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("§13.6.3");
});

/* ── ④ 窗口只许连接物：跨小句的「保留」不许命中 ────────────────────── */

test("`）。 「双击重命名」保留` 那类跨小句的「保留」不算声明", ({ repo }) => {
  repo.write("docs/standards/16-某章.md", docWith("16.2.4.57"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 5;\n");
  commitAll(repo, "feat: 某次改动\n\n§16.2.4.57）。 「双击重命名」保留双击，另补 Enter / F2。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("都与事实一致");
});

test("`§11.14，…新增 §11.15，…。 保留` 跨句号的那条不算声明", ({ repo }) => {
  repo.write("docs/standards/11-测试.md", docWith("11.14", "11.15"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 6;\n");
  commitAll(repo, "feat: 某次改动\n\n§11.14，本 PR 在文末新增 §11.15，两侧无实质重叠。 保留");

  const { code } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
});

/* ── ⑤ 语序 B：`保留 … §x.y` ─────────────────────────────────────── */

test("语序 B（`保留 master 新增的 §11.24`）也要核", ({ repo }) => {
  repo.write("docs/standards/11-测试.md", docWith("11.23"));
  commitAll(repo, "docs: 起点");
  repo.write("src/a.ts", "export const a = 7;\n");
  commitAll(repo, "feat: 某次改动\n\n并保留 master 新增的 §11.24 与表三行。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("§11.24");
});

/* ── ⑥ 扫整棵规范目录，不是「这次改了哪些文档」 ───────────────────── */

test("提交**没碰**那份文档时，那一节仍在（不得判成「不出现」）", ({ repo }) => {
  repo.write("docs/standards/11-测试.md", docWith("11.15"));
  commitAll(repo, "docs: 起点");
  /* 这次提交与规范文档毫无关系 —— 老实现（只扫改动文件）会在这里假红。 */
  repo.write("src/a.ts", "export const a = 8;\n");
  commitAll(repo, "feat: 某次改动\n\n保留 §11.15，生成物重新生成。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("都与事实一致");
});

test("非 ASCII 文档名要读得出来（`ls-tree` 的路径转义会静默把名单变空）", ({ repo }) => {
  /* 文件名带中文是**本仓库的常态**（`11-测试与可观测性.md`）。`git ls-tree` 默认
   * 按 C 风格转义加引号，处理不当会让规范文档名单变成 0 份 ⇒ 每句「保留」都读成
   * 「不出现」（实测 4 处假红，而输出看起来完全正常）。 */
  repo.write("docs/standards/11-测试与可观测性.md", docWith("11.24"));
  commitAll(repo, "docs: 起点（中文文件名）");
  repo.write("src/a.ts", "export const a = 9;\n");
  commitAll(repo, "feat: 某次改动\n\n保留 master 新增的 §11.24。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("都与事实一致");
});

/* ── ⑦ 路径声明：要真的存在这个路径 ─────────────────────────────── */

test("`60/68.75/75rem … 一个数字都没动` 不是路径声明（树里没有这个路径）", ({ repo }) => {
  repo.write("src/a.ts", "export const a = 10;\n");
  commitAll(repo, "feat: 收口宽度\n\n60/68.75/75rem = 从前的 960/1100/1200，一个数字都没动。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("没有可机械核对的声明");
});

test("`src/a.ts 没动` 而它在这条提交的 diff 里 → 红", ({ repo }) => {
  repo.write("src/a.ts", "export const a = 11;\n");
  commitAll(repo, "chore: 起点");
  repo.write("src/a.ts", "export const a = 12;\n");
  commitAll(repo, "feat: 某次改动\n\nsrc/a.ts 一个字没动，只是顺手过一遍。");

  const { code, output } = repo.run(["--commit", "HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("没动");
});

/* ── ⑧ 没点名的「N 处收到 0」不判 ──────────────────────────────── */

test("计数归零点名了执行者才核；没点名的（散文）不成声明", ({ repo }) => {
  repo.write("src/a.ts", "export const a = 13;\n");
  commitAll(repo, "feat: 收口\n\n故事面 args 判据的 6 处误报收到 0。");

  const { code } = repo.run(["--commit", "HEAD"]);
  /* 无从复算（点名的不是脚本路径 / 钩子标签）⇒ 不构成「说反话」的证据。 */
  repoExpect(code).toBe(0);
});

/* ── ⑨ 跑不起来 ≠ 说反话 ────────────────────────────────────────── */

test("取不到那个提交 → 退出码 2（核对过程本身失败，与「声明说反话」分开）", ({ repo }) => {
  repo.write("src/a.ts", "export const a = 14;\n");
  commitAll(repo, "feat: 起点");

  const { code, output } = repo.run(["--commit", "deadbeefdeadbeef"]);
  repoExpect(code).toBe(2);
  repoExpect(output).toContain("取不到要审的提交");
});

/* ── ⑩ 被删路径的残余引用（ISSUE #5432 / 规范 §11.23.5.2.2）─────────── */

test("声称「连带退役」之后，树上还有人 import 被删的那份 → 红（#5432 现场）", ({ repo }) => {
  /* 立案形状：11 份文件被删掉，而 `HomePage.tsx` 一行没改、仍然 import 其中两份，
   * `vi.mock` 指着其中一份，覆盖率登记指着其中三份。提交说明里逐条写着
   * 「连带退役」的五项，一项都没做。这里把它压到最小：删 `b.ts`、`c.ts` 仍 import 它。 */
  repo.write("src/b.ts", "export const b = 1;\n");
  repo.write("src/c.ts", 'import { b } from "./b";\nexport const c = b;\n');
  commitAll(repo, "chore: 起点");

  repo.git("rm", "-q", "src/b.ts");
  commitAll(
    repo,
    "refactor(src): 撤掉 b\n\n## Removed\n\n- `src/a.ts`、`src/b.ts` 整份删除；覆盖率登记同批撤掉。",
  );

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("src/b.ts");
  repoExpect(output).toContain("src/c.ts:1");
  repoExpect(output).toContain("仍有引用");
});

test("声称退役、树上也确实没人引用了 → 绿", ({ repo }) => {
  repo.write("src/b.ts", "export const b = 1;\n");
  commitAll(repo, "chore: 起点");
  repo.git("rm", "-q", "src/b.ts");
  commitAll(repo, "refactor(src): 撤掉 b\n\n- `src/b.ts` 整份删除；登记同批撤掉。");

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("被删路径没有残余引用");
});

test("**没声称**的删除不查（判据只判提交信息里写过的那件事）", ({ repo }) => {
  /* 这一格是「不新造通用扫描器」的判据面：删了文件、树上还有人 import，
   * 但提交说明里一个字都没提「连带退役」⇒ 什么都不查。那一形由 `typecheck` /
   * 死 mock 门禁 / `coverage-targets-exist` 各自的地盘兜（#5419 那次它们全在场且全红）。 */
  repo.write("src/b.ts", "export const b = 1;\n");
  repo.write("src/c.ts", 'import { b } from "./b";\nexport const c = b;\n');
  commitAll(repo, "chore: 起点");
  repo.git("rm", "-q", "src/b.ts");
  commitAll(repo, "refactor(src): 收掉 b");

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("被删路径没有残余引用");
});

test("覆盖率登记那类「字符串里点名整条路径」也算引用", ({ repo }) => {
  /* #5432 现场的第二处：`vitest.config.ts` 的门槛键还指着被删的文件 —— 它不在
   * import 图上，`typecheck` 看不见它，`coverage-targets-exist` 才是它的执行者。
   * 这一格判的就是「登记也算引用」。 */
  repo.write("src/b.ts", "export const b = 1;\n");
  repo.write("src/registry.ts", 'export const KEYS = ["src/b.ts"];\n');
  commitAll(repo, "chore: 起点");
  repo.git("rm", "-q", "src/b.ts");
  commitAll(repo, "refactor(src): 撤掉 b\n\n- `src/b.ts` 整份删除；覆盖率登记同批撤掉。");

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("src/registry.ts:1");
});

test("`changelog.d/` 碎片点名被删路径是**应该的**，不算残余引用", ({ repo }) => {
  /* 碎片就是「这次删了什么」的记录。把它读成残余引用，等于让判据罚掉合规的碎片
   * （#5432 自己的碎片第 10 行就是那四份文件）。 */
  repo.write("src/b.ts", "export const b = 1;\n");
  commitAll(repo, "chore: 起点");
  repo.git("rm", "-q", "src/b.ts");
  repo.write("changelog.d/1-drop-b.md", "## Removed\n\n- `src/b.ts` 整份删除；登记同批撤掉。\n");
  commitAll(repo, "refactor(src): 撤掉 b\n\n- `src/b.ts` 整份删除；登记同批撤掉。");

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(0);
  repoExpect(output).toContain("被删路径没有残余引用");
});

test("改名走的旧路径同样判（`R` 那一行的旧侧）", ({ repo }) => {
  repo.write("src/b.ts", "export const b = 1;\n");
  repo.write("src/c.ts", 'import { b } from "./b";\nexport const c = b;\n');
  commitAll(repo, "chore: 起点");
  repo.git("mv", "src/b.ts", "src/bb.ts");
  commitAll(repo, "refactor(src): b 改名 b b\n\n- `src/b.ts` 整份删除并改名；引用同批改掉。");

  const { code, output } = repo.run(["HEAD~1..HEAD"]);
  repoExpect(code).toBe(1);
  repoExpect(output).toContain("src/c.ts:1");
});

test("`--json` 也带这一格的自足读数（消费方不必合流）", ({ repo }) => {
  repo.write("src/b.ts", "export const b = 1;\n");
  repo.write("src/c.ts", 'import { b } from "./b";\nexport const c = b;\n');
  commitAll(repo, "chore: 起点");
  repo.git("rm", "-q", "src/b.ts");
  commitAll(repo, "refactor(src): 撤掉 b\n\n- `src/b.ts` 整份删除；登记同批撤掉。");

  const { code, output } = repo.run(["HEAD~1..HEAD", "--json"]);
  repoExpect(code).toBe(1);
  const parsed: unknown = JSON.parse(output);
  repoExpect(
    isRecord(parsed) && isRecord(parsed["retirement"]) ? parsed["retirement"]["factsOk"] : null,
  ).toBe(true);
  repoExpect(JSON.stringify(parsed)).toContain("src/b.ts");
});

/* ── 纯函数：句式抽取（不碰 git，两种语序与「不出现」）───────────── */

describe("extractClaims 的句式口径", () => {
  /* 这些格只需要「形状」，所以给一个空 commit —— `extractClaims` 只有在
   * 路径那一类上才碰树（那一类由上面那些真仓库用例覆盖）。 */
  const NO_TREE = "";

  vitestTest("语序 A 的三种关键词都认（照旧保留 / 仍保留 / 保留）", () => {
    for (const kw of ["照旧保留", "仍保留", "保留"]) {
      const claims = extractClaims(`§13.6.3 两节${kw}`, NO_TREE);
      expect(claims.map((c) => c.target)).toEqual(["13.6.3"]);
    }
  });

  vitestTest("`不出现` 是**反向**断言（章节必须缺席）", () => {
    const claims = extractClaims("§11.24 那一节不出现", NO_TREE);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.expectAbsent).toBe(true);
  });

  vitestTest("`master 新增的` / `各处插记` 这类连接物允许出现在窗口里", () => {
    const claims = extractClaims("并保留 master 新增的 §11.24 与声明⇄读者表三行", NO_TREE);
    expect(claims.map((c) => c.target)).toEqual(["11.24"]);
  });

  vitestTest("同一句里并列的章节各出一条（去重靠「原句 + 目标」）", () => {
    const claims = extractClaims("§13.5.13 / §13.6.3 两节照旧保留", NO_TREE);
    expect(claims.map((c) => c.target).sort()).toEqual(["13.5.13", "13.6.3"]);
    /* 语序 B 的正则也会命中同一句 ⇒ 不能因此多出一条。 */
    expect(claims).toHaveLength(2);
  });

  vitestTest("注释行（`#` 开头，git 模板）不算声明", () => {
    expect(extractClaims("# §1.1 照旧保留", NO_TREE)).toHaveLength(0);
  });

  vitestTest("裸「保留」不算声明（解冲突叙述，不是在承诺某一节还在）", () => {
    /* 真样本：`b3bf69fe` 的「保留共有段落」/ `c3feb00a` 的「保留本分支的
     * check-click-keyboard.cjs」——「保留」的宾语不是章节号，与 §11.23 无关。 */
    for (const line of [
      "处置 = 保留共有段落，其后接 PR 的 §11.9.1。",
      "- 保留本分支的 check-click-keyboard.cjs（§6.11 键等价物棘轮）",
    ]) {
      expect(extractClaims(line, NO_TREE)).toHaveLength(0);
    }
  });

  vitestTest("「保留」的宾语必须是那一节（例：例外块照原文保留）", () => {
    /* 真样本 `23bc80da`：`§3.6.1 的 p71-allow 例外块照原文保留` 说的是那个
     * lint 例外块被抄过去了，与「§3.6.1 这一节还在」毫无关系。 */
    expect(
      extractClaims("（只剩内容区消费，§3.6.1 的 p71-allow 例外块照原文保留）", NO_TREE),
    ).toHaveLength(0);
  });

  vitestTest("引号里的复述不算声明（引用致罪那句并当场反驳它）", () => {
    /* 真样本 `1f629434`：同一行里**引号外**还有正文，所以不能「出现过引号就
     * 整行跳过」—— 那会把同一行的真声明一起漏掉，而且漏得静默（§11.23.1）。 */
    const quotedOnly = extractClaims(
      "它的信息还自称「master 新增的 §13.5.13 / §13.6.3 两节照旧保留」——实测两节都不出现",
      NO_TREE,
    );
    expect(quotedOnly).toHaveLength(0);
    /* 引号外的同一句式仍要认：引号只屏蔽它自己覆盖的那一段。 */
    const mixed = extractClaims("「§1.1 照旧保留」是别人写的，而 §13.6.3 照旧保留", NO_TREE);
    expect(mixed.map((c) => c.target)).toEqual(["13.6.3"]);
  });

  vitestTest("窗口外的「保留」不算声明（跨小句 / 跨句号）", () => {
    for (const line of [
      "§16.2.4.57）。 「双击重命名」保留双击",
      "§11.14，新增 §11.15，无重叠。 保留",
      "§2.7.1 裁决存量 8 处为「全部保留",
    ]) {
      expect(extractClaims(line, NO_TREE)).toHaveLength(0);
    }
  });
});

/* ── 真历史回归：立案现场那一笔必须被认出来 ─────────────────────── */

describe("真历史（本仓库）", () => {
  /** 本仓库根（`tests/` 的上一级）—— 只读，不写。 */
  const REPO_ROOT = path.resolve(import.meta.dirname, "..");
  const SCRIPT = path.join(REPO_ROOT, "scripts", "gates/check-commit-claims.mjs");

  /** 某个提交在本仓库里存在且可达（浅克隆 / 别的检出里跳过）。 */
  function hasCommit(rev: string): boolean {
    try {
      execFileSync("git", ["rev-parse", "--verify", `${rev}^{commit}`], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return true;
    } catch {
      return false;
    }
  }

  /* 超时显式给足：这一条跑的是**真 git 历史**——`sectionInTree` 对每一节都要
   * `ls-tree` + 逐份 `git show`（21 份规范文档），本机实测整条 49s，而 vitest
   * 默认 30s。判据本身只读那一版树（`git show <commit>:<path>`），不看工作区，
   * 所以它慢下来的原因只有「git 子进程多」，不会是死循环；但 30s 会把一条
   * **断言全对**的用例判成超时（表现是「历史回归红了」，与真反事实混在一起）。 */
  vitestTest.skipIf(!hasCommit("ad81a912"))(
    "ad81a912 那句「§13.5.13 / §13.6.3 两节照旧保留」被判成反事实",
    () => {
      let out;
      let code = 0;
      try {
        /* `stdio` **必须显式给**：不给时 `execFileSync` 把子进程 stderr 直接接到**父进程** stderr
         *（Node 文档原文）。于是「2 处声明与事实矛盾」会原样糊进 vitest 报告，与「门禁真在报反事实」
         * 在日志里**逐字同形**（平台侧 `cnb-n1j-1k5ct202i` 第 9 格就留着这么一段，读的人去查提交信息，
         * 而那一格全绿）。接住之后它进 `out`，断言照旧，报告里不再有它。 */
        out = execFileSync(process.execPath, [SCRIPT, "--commit", "ad81a912"], {
          cwd: REPO_ROOT,
          encoding: "utf8",
          timeout: 120_000,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        const fields = isRecord(error) ? error : null;
        const status = fields?.["status"];
        const stdout = fields?.["stdout"];
        const stderr = fields?.["stderr"];
        code = typeof status === "number" ? status : -1;
        out = `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`;
      }
      expect(code).toBe(1);
      expect(out).toContain("§13.5.13");
      expect(out).toContain("§13.6.3");
    },
    120_000,
  );
});
