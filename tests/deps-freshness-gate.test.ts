/**
 * `check-deps-freshness.mjs` 的契约测试（规范 §13.5.6 同族：判据自己也要有判据）。判「远端改过依赖而本地
 * 没同步」能否被看见，故在真 git 仓库跑（「远端」= `refs/remotes/<remote>/master` + reflog，名按引用现算，本仓
 * 实测 `cnb`，R12-01）。分界：① 版本变⇒红 ② 解析变⇒红 ③ 只动注释⇒不报 ④ 无取证⇒`[未校验]` ⑤ `--offline` 只判本地 ⑥ `MERGE_HEAD`⇒不判 ⑦ 解析不到⇒红（#1721）。
 */
import { isRecord, isUnknownArray } from "~/lib/is-record";
import { defineGateRepo, describe } from "./helpers/gate-repo";

/** 「远端」的依赖声明（= 工作区要同步到的目标）。`type:module` 与真检出同形 —— 夹具覆写沙箱根
 * package.json 会冲掉边界标记里的同名字段，少了它 Node 26 加载沙箱里的 .ts 依赖链时向 stderr 发
 * `MODULE_TYPELESS_PACKAGE_JSON` 警告，而 `run()` 退码非 0 时合并两路流，`--json` 契约组的
 * `JSON.parse` 会在报告后面撞上警告正文（ISSUE #4691 的 GA 现场）。 */
const PKG_REMOTE = `{"name":"x","type":"module","dependencies":{"a":"1.0.0"}}\n`;
/** 本地还停在旧的那一套（模拟「远端升过版、本地没同步」）。 */
const PKG_STALE = `{"name":"x","type":"module","dependencies":{"a":"0.9.0"}}\n`;
/** 与 `PKG_STALE` 配套的一小份 lockfile（解析结果里只有 `a@0.9.0`）。 */
const LOCK_STALE = [
  "lockfileVersion: '9.0'",
  "importers:",
  "  .:",
  "    dependencies:",
  "      a:",
  "        specifier: 0.9.0",
  "        version: 0.9.0",
  "packages:",
  "  a@0.9.0: {}",
  "",
].join("\n");

/** 与 `PKG_REMOTE` 配套的一小份 lockfile（解析结果里只有 `a@1.0.0`）。 */
const LOCK_REMOTE = [
  "lockfileVersion: '9.0'",
  "importers:",
  "  .:",
  "    dependencies:",
  "      a:",
  "        specifier: 1.0.0",
  "        version: 1.0.0",
  "packages:",
  "  a@1.0.0: {}",
  "",
].join("\n");

/** `--json` 输出的形状（判据自己定义的契约，用例按它断言）。 */
type FreshnessReport = {
  code: number;
  /** 环境不可信（拿不到 git 状态）—— ① ② 都没判，结论不成立。 */
  envBroken: boolean;
  installDrift: { state: string; unresolved?: Array<string> | undefined } | null;
  remoteAgeMs: number | null;
  remoteChecked: boolean;
  remoteDrifts: Array<{ file: string; kind: string }>;
};

/**
 * 解析 `--json` 输出。不写成 `JSON.parse(output) as FreshnessReport`：类型断言只让编译器闭嘴，解析结果
 * 仍可以是任意形状（§05 对 `as` 的口径）。这里走运行时收窄，判据改坏形状时用例在这一行就红，而不是在
 * 后面某个 `undefined` 上。（`remoteDrifts` 元素不逐项核：要断言的是它空不空与点到哪个文件。）
 */
function parseReport(output: string): FreshnessReport {
  const raw: unknown = JSON.parse(output);
  /* 运行时收窄（B5 清账：不走 `as` 断言）—— 形状改坏时这一行就红。 */
  if (!isRecord(raw) || !isUnknownArray(raw["remoteDrifts"])) {
    throw new Error(`--json 输出形状不对（缺 remoteDrifts 数组）：${output}`);
  }
  const remoteDrifts = raw["remoteDrifts"].filter(
    (entry): entry is { file: string; kind: string } =>
      isRecord(entry) && typeof entry["file"] === "string" && typeof entry["kind"] === "string",
  );
  const installDrift = isRecord(raw["installDrift"])
    ? {
        state: typeof raw["installDrift"]["state"] === "string" ? raw["installDrift"]["state"] : "",
        unresolved: isUnknownArray(raw["installDrift"]["unresolved"])
          ? raw["installDrift"]["unresolved"].filter((u): u is string => typeof u === "string")
          : undefined,
      }
    : null;
  return {
    code: typeof raw["code"] === "number" ? raw["code"] : -1,
    remoteChecked: raw["remoteChecked"] === true,
    remoteAgeMs: typeof raw["remoteAgeMs"] === "number" ? raw["remoteAgeMs"] : null,
    remoteDrifts,
    installDrift,
    envBroken: raw["envBroken"] === true,
  };
}

const { test, expect } = defineGateRepo({
  script: "gates/check-deps-freshness.mjs",
  workdir: "deps-freshness-gate",
  // 判据 import 了 lockfile / launcher-core 的同级模块，得一并拷进工作区。
  copy: [
    { from: "scripts/lockfile", to: "scripts/lockfile" },
    {
      from: "scripts/launcher-core/worktree.mjs",
      to: "scripts/launcher-core/worktree.mjs",
    },
    // 依赖面清单抽到 dependency-face.mjs 之后（与 check-allow-builds.cjs 共用同一份），
    // 它也是本判据的输入之一 —— 漏拷的表现是脚本吐出非 JSON 的启动错误、契约用例全红。
    {
      from: "scripts/lib/dependency-face.mjs",
      to: "scripts/lib/dependency-face.mjs",
    },
    {
      from: "scripts/gates/gate-scan-read.cjs",
      to: "scripts/gates/gate-scan-read.cjs",
    },
  ],
  setup: (repo) => {
    repo.git("init", "-q", "-b", "master", ".");
    repo.git("config", "user.email", "gate@example.com");
    repo.git("config", "user.name", "gate");
    /* 宿主可能全局开着 `commit.gpgsign` 而没有可用密钥 —— 夹具不许假定读者的
     * git 配置（台账 R12-01 / ISSUE #1817），就地关掉签名。 */
    repo.git("config", "commit.gpgsign", "false");
    repo.git("config", "tag.gpgsign", "false");
    // ① 分叉点提交：本地分支从**旧的依赖**这里分出来（= 用户当初 clone 到的样子）。
    repo.write("package.json", PKG_STALE);
    repo.write("pnpm-lock.yaml", LOCK_STALE);
    repo.write("pnpm-workspace.yaml", "minimumReleaseAge: 0\n");
    repo.git("add", "-A");
    repo.commit("分叉点：旧依赖");
    repo.git("tag", "fork-point");
    repo.git("update-ref", "refs/remotes/origin/master", "HEAD");

    // ② 「远端」往前走一步：改了依赖声明与解析结果。工作区**不动** → 本地还停在
    //    分叉点那套旧依赖上，正是要判的「远端改过依赖而本地没同步」。
    repo.write("package.json", PKG_REMOTE);
    repo.write("pnpm-lock.yaml", LOCK_REMOTE);
    repo.git("add", "-A");
    repo.commit("远端：升级依赖");
    // `--create-reflog`：判据的取证时间是**那条引用自己的** reflog mtime，
    // 少了它这一层就永远读成「未校验」，用例会测不到 ②。
    repo.git("update-ref", "--create-reflog", "refs/remotes/origin/master", "HEAD");
    // 本地 HEAD 留在分叉点（模拟「远端已经前进、本地还没拉」—— 这才是要判的现场：
    // 工作区那套依赖是**当前 HEAD** 声明的那套，而远端已经换过了）。
    repo.git("reset", "--hard", "fork-point");
  },
});

describe("check-deps-freshness 契约", () => {
  test("远端改了依赖声明 → 红，并给出可执行的出口", ({ repo }) => {
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("package.json");
    expect(output).toContain("远端");
    expect(output).toContain("pnpm install");
    expect(output).toContain("sync-after-pull");
  });

  test("远端改了解析结果 → 红，明细指到具体包与版本", ({ repo }) => {
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("pnpm-lock.yaml");
    // 明细来自 `renderLockDiff`（既有实现）—— 这里判的是**它真的被接上了**，
    // 而不是「有差异」这半句：没有明细的红会让人只看到「不一致」三个字。
    expect(output).toContain("a@1.0.0");
    expect(output).toContain("0.9.0 -> 1.0.0");
  });

  test("远端只动了 lockfile 的注释 → 不报（实质 diff，不是字符串比）", ({ repo }) => {
    // 现场重搭一次：分叉点与「远端」的 lockfile **只差一句注释**，解析结果一字未变。
    // 直接改远端那份的文本（分叉点已有的是 `LOCK_STALE`，先把它对齐成 `LOCK_REMOTE`
    // 再只加注释）—— 判的是 ② 用不用实质 diff，不是别的。
    repo.git("reset", "--hard", "fork-point");
    repo.write("pnpm-lock.yaml", LOCK_REMOTE);
    repo.git("add", "-A");
    repo.commit("分叉点：换成 LOCK_REMOTE");
    repo.git("tag", "-f", "fork-point");
    repo.write("pnpm-lock.yaml", `# 远端顺手加的注释\n${LOCK_REMOTE}\n`);
    repo.git("add", "-A");
    repo.commit("远端：只加注释");
    repo.git("update-ref", "refs/remotes/origin/master", "HEAD");
    repo.git("reset", "--hard", "fork-point");
    const { output } = repo.run(["--json"]);
    // 只判远端那一层：`code` 整体仍可能是 1（夹具里没装 node_modules，③ 必红），
    // 拿它当判据会把「② 修好了」与「③ 也装好了」混成同一件事。
    expect(parseReport(output).remoteDrifts).toEqual([]);
  });

  test("没有远端引用 → 打 [未校验]，且**不给出**「一致」这个结论", ({ repo }) => {
    repo.git("update-ref", "-d", "refs/remotes/origin/master");
    const { output } = repo.run();
    expect(output).toContain("[未校验]");
    // 判的是**结论**，不是字面量：没有远端时不许出现「依赖与远端一致」这句判决
    // （「未看」与「看了且没有」必须在输出形态上分得开）。
    expect(output).not.toContain("依赖与远端一致");
    // 远端不看，但本地自洽那一层照判。
    expect(output).toContain("本地依赖与当前检出的声明不一致");
    // 摘要行分得开「没装」与「有漂移」（ISSUE #2382）：夹具没装 node_modules、
    // 远端引用已删 ⇒ 唯一的事实是 `no-install`，那行字必须说「还没装」，
    // 不许把硬规则 26 的「还没装」印成「判据判出一条事实」。
    expect(output).toContain("[deps-freshness] 依赖还没装");
    expect(output).not.toContain("[deps-freshness] 有漂移");
  });

  /**
   * 台账 R12-01（ISSUE #1817 记的那格）：夹具默认把远端叫 `origin`，而本仓的远端叫 `cnb`
   * —— 旧实现写死 `origin/master`，在那份检出上恒取不到引用，于是**硬规则 25 的执行者恒不判**
   * （降级话术是诚实的，但承诺的能力为空）。这两条用例把「按引用现算」与「不领先≠没看」钉住。
   */
  test("远端命名为 cnb（不是 origin）时 ② 照判，且话术点名比对的是哪条引用", ({ repo }) => {
    // 把夹具那条远端引用整体改名：`cnb/master` 指向升级后的提交，origin 那两条（引用 + reflog）删掉。
    repo.git(
      "update-ref",
      "--create-reflog",
      "refs/remotes/cnb/master",
      "refs/remotes/origin/master",
    );
    repo.git("update-ref", "-d", "refs/remotes/origin/master");
    const { code, output } = repo.run();
    expect(code).toBe(1);
    // 「报出实际比对了哪条引用」是这条验收的核心：只说「有漂移」而不说是哪条，
    // 下一个人仍然要靠猜远端叫什么。
    expect(output).toContain("`cnb/master`");
    // 断的是「漂移这句话带着**它比对的那条引用名**」（实际措辞：`你分叉之后，远端（cnb/master）改过依赖`）
    expect(output).toContain("远端（cnb/master）改过依赖");
    expect(output).not.toContain("[未校验]");
  });

  test("远端引用不领先于 HEAD ⇒ 判过（已核对），不许回落成 [未校验]", ({ repo }) => {
    // 夹具默认是「远端前进、本地停在分叉点」；这里把远端引用退回到分叉点本身，
    // 于是它是 HEAD 的祖先（相等）—— ② 的正确答案是「没有待同步对象」，不是「没看」。
    repo.git("update-ref", "--create-reflog", "refs/remotes/origin/master", "fork-point");
    const { output } = repo.run();
    expect(output).toContain("[已核对]");
    expect(output).toContain("已在本地历史里");
    // 这两句的区分就是本条的全部：「没看」与「看了且没有」不许同形。
    expect(output).not.toContain("[未校验]");
  });

  test("远端引用在但没有取证时间 → [未校验]，且比对仍照跑", ({ repo }) => {
    repo.remove(".git/logs/refs/remotes/origin/master");
    const { output } = repo.run();
    expect(output).toContain("[未校验]");
    // ref 本身还在 → 「远端改过依赖」这一层仍可判，只是可信度降级。
    expect(output).toContain("package.json");
  });

  test("--offline 不读 git，只判本地自洽那一层", ({ repo }) => {
    repo.write("package.json", PKG_REMOTE);
    const { code, output } = repo.run(["--offline"]);
    // 工作区没装 node_modules → 本地那一层必红，但话术里不出现远端比对。
    expect(code).toBe(1);
    expect(output).toContain("[未校验] --offline");
    expect(output).not.toContain("origin/master");
  });

  test("不是 git 检出 → exit 2（环境故障，不是「依赖没问题」），但 ③ 的读数照旧打出来", ({
    repo,
  }) => {
    /* 立案现场：`runFreshnessCheck()` 在「拿不到 git 状态」那一支直接 `return`，
     * 于是 ③（本地安装 ⇄ 本检出声明）一起被吞掉 —— 而 ③ 与 git 无关、任何环境都判。
     * 实测代价：在一个空目录里跑，屏幕上只有「这里不是一个可信的检出」，
     * 「node_modules 没装」这件事一个字都没有，读者据此以为「查完了，没问题」。
     * 三态口径：exit 2 说「没跑起来」，那一行读数说「本地那一层是什么」。 */
    repo.remove(".git");
    const { code, output } = repo.run();
    expect(code).toBe(2);
    expect(output).toContain("没跑起来");
    // ③ 的读数必须在场（工作区没有 node_modules ⇒ 这一层必红）。
    expect(output).toContain("本地依赖与当前检出的声明不一致");
    // 结构化读数里两件事也要分得开：结论不成立（`envBroken`）与本地那一层的状态。
    const report = parseReport(repo.run(["--json"]).output);
    expect(report.code).toBe(2);
    expect(report.envBroken).toBe(true);
    expect(report.installDrift?.state).toBe("no-install");
  });

  /* ── ③ 的第二维：声明了、却解析不到（ISSUE #1721 / #4105）—— 立案现场之一：本地依赖树停在「装 axe-core 之前」，
   * 它只以传递依赖的旧版本被 `@storybook/addon-a11y` 拖进来、落在**包自己的私有层**，顶层既没提升出来
   * 的那份、也没有可解析路径；另一现场：已装好的 `pino` 包目录被外部清空（`package.json` 消失，见 #4105）。
   * 而 ③ 原来是两份 lockfile 的**文本 diff**，那一格在这两种情况下都可能是绿的（`node_modules/.pnpm/lock.yaml`
   * 与仓库逐字相同 / 损坏发生在安装之后）。夹具按真实布局摆三层：顶层 `node_modules/`（解析层）、
   * `.pnpm/lock.yaml`（③ 文本层）、`.modules.yaml`（「装过」证据与解析层表态开关）；探针包按清单造「少一个」。 */

  /**
   * 让工作区看起来「装过」，且**两份 lockfile 逐字一致**（③ 的文本层判 fresh）。一致性是这组用例的前提，
   * 不是顺手：③ 的文本层也写 `state`，两侧同时漂移时拿到的是 `drift` 而不是 `unresolved` —— 那样测的是
   * 「文本层还在不在」，而不是本组要问的「解析层单独能不能报红」。
   */
  const markInstalled = (repo: { write: (rel: string, content: string) => void }) => {
    repo.write("node_modules/.modules.yaml", "nodeLinker: hoisted\n");
    repo.write("node_modules/.pnpm/lock.yaml", LOCK_STALE);
    repo.write("pnpm-lock.yaml", LOCK_STALE);
  };

  test("声明了却解析不到（lockfile 逐字对得上）→ 红，且说的是「解析不到」不是「对不上」", ({
    repo,
  }) => {
    // 声明与两侧 lockfile 都对齐（`PKG_STALE` / `LOCK_STALE` 是一套）⇒ 文本层不可能
    // 有实质差异，于是 `installDrift.state` 只可能来自解析层，判据不会与文本层混淆。
    repo.write("package.json", PKG_STALE);
    markInstalled(repo);
    // 只把 `typescript` / `next` / `pino` 放到位：`axe-core` 缺失 = 解析不到（探针清单
    // 见 `docs/reference-facts.md` 的 `deps.resolveProbes`；`pino` 补在 #4105，用来钉
    // 「包目录被外部清空」这一类损坏，缺它会让本用例测到两条缺失而不是一条）。
    // `installDep` 而不是 `mkdir`：见夹具里那条注释（临时目录的祖先里可能有别人的
    // `node_modules`，Node 会一路向上找，`mkdir` 顶替会让这条用例测到环境噪声）。
    repo.installDep("typescript");
    repo.installDep("next");
    repo.installDep("pino");
    const { code, output } = repo.run(["--offline"]);
    expect(code).toBe(1);
    const report = parseReport(repo.run(["--offline", "--json"]).output);
    expect(report.installDrift?.state).toBe("unresolved");
    expect(report.installDrift?.unresolved).toEqual(["axe-core"]);
    // 话术要点：这一档**不能**说「装的不是你声明的那套」—— 它俩恰好对得上，
    // 那句话会把读的人送去核对一份本来就对的文件。
    expect(output).toContain("解析不到");
    expect(output).toContain("axe-core");
    expect(output).toContain("pnpm install");
    expect(output).not.toContain("装不是你当前检出声明的那套依赖");
  });

  test("依赖压根没装（无 .modules.yaml）→ 仍走 no-install，解析层不抢答", ({ repo }) => {
    // 对着一棵不存在的树报「这三个包都解析不到」是**准确的噪声**：动作一样是重装，
    // 但结论读起来完全不同（「没装」vs「装错了」）。这一档归 `no-install`。
    // 两侧 lockfile 对齐、只去掉 `.pnpm/lock.yaml`（=「安装记录不在」）：
    // 文档里那个「读过磁盘也确实漂移过、后来才装对」的现场就是这样被定性成没装的。
    repo.write("pnpm-lock.yaml", LOCK_STALE);
    const report = parseReport(repo.run(["--offline", "--json"]).output);
    expect(report.installDrift?.state).toBe("no-install");
  });

  test("探针清单与 reference-facts 的登记行逐项同源（只有一份权威定义）", async () => {
    // 两处各记一份必然分叉，而分叉之后「哪一份是真的」没有判据能回答。所以这里
    // 判的是**同源**：`docs/reference-facts.md` 的 `deps.resolveProbes` 那一行是
    // 权威定义（`scripts/docs/doc-facts.cjs` 反向解析它），判据里的字面量必须与它逐项相等。
    // 这条用例同时挡住了「解析器失灵 ⇒ 读出空清单 ⇒ 一切照旧绿」那一档
    // （§12.16 的同款教训：一个永远返回空数组的解析器会让所有断言全绿）。
    /* 两个 .cjs/.mjs 模块都无类型：出口按键做运行时守卫（B5 清账，不走 as 断言）。 */
    const facts: unknown = await import("../scripts/docs/doc-facts.cjs");
    if (!isRecord(facts) || !("FACTS" in facts)) {
      throw new Error("doc-facts.cjs 缺 FACTS");
    }
    const probesFact = isUnknownArray(facts["FACTS"])
      ? facts["FACTS"].find(
          (entry): entry is { extract: () => unknown; key: string } =>
            isRecord(entry) && entry["key"] === "deps.resolveProbes",
        )
      : undefined;
    if (probesFact === undefined) {
      throw new Error("FACTS 里缺 deps.resolveProbes 登记项");
    }
    const declared = probesFact.extract();
    expect(Array.isArray(declared)).toBe(true);
    const worktree: unknown = await import("../scripts/launcher-core/worktree.mjs");
    if (!isRecord(worktree) || !("RESOLVE_PROBES" in worktree)) {
      throw new Error("worktree.mjs 缺 RESOLVE_PROBES");
    }
    expect(worktree["RESOLVE_PROBES"]).toEqual(declared);
    // 清单非空也是判据的一部分：空的探针清单会让解析层**永远判绿**，
    // 而那正是它要拦的那件事。
    expect(
      isUnknownArray(worktree["RESOLVE_PROBES"]) && worktree["RESOLVE_PROBES"].length > 0,
    ).toBe(true);
  });

  test("依赖树完好（全部探针都在）→ 解析层不误报", ({ repo }) => {
    // 反向对照：把探针清单（`docs/reference-facts.md` 的 `deps.resolveProbes`）都放到位 ⇒
    // 解析层静默。少了这条，「探针永远返回缺失」这种失灵（§12.16 的同款教训：一个永远报红
    // 的判据会被学会绕开）测不出来。
    repo.write("package.json", PKG_STALE);
    markInstalled(repo);
    for (const name of ["typescript", "next", "axe-core", "pino"]) {
      repo.installDep(name);
    }
    const report = parseReport(repo.run(["--offline", "--json"]).output);
    expect(report.installDrift).toBeNull();
  });

  test("--staged 未命中依赖面 → 零输出退 0（不给无关提交加时间）", ({ repo }) => {
    repo.write("src/a.ts", "export const a = 1;\n");
    repo.git("add", "src/a.ts");
    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(0);
    expect(output).toBe("");
  });

  test("--staged 命中依赖面 → 照判，并点出是哪个文件触发的", ({ repo }) => {
    repo.write("pnpm-workspace.yaml", "minimumReleaseAge: 0\nallowBuilds: {}\n");
    repo.git("add", "pnpm-workspace.yaml");
    const { code, output } = repo.run(["--staged"]);
    expect(code).toBe(1);
    expect(output).toContain("pnpm-workspace.yaml");
    expect(output).toContain("动了依赖面");
  });

  test("合并已解完、尚未落地（MERGE_HEAD 在场）→ ② 不判，话术说清是「已合并」而非「未校验」", ({
    repo,
  }) => {
    /* 立案现场：解冲突的人把 `origin/master` 合了进来、依赖面与远端逐字一致，
     * 提交却被这条判据拦下 —— 出口让他「把 origin/master 合并进来」，而他刚做完
     * 那件事。根因是 `git commit` 落地前 HEAD **还没动**，`--is-ancestor` 看不见
     * 远端已进来、`merge-base` 回的仍是合并前的分叉点。 */
    /* 造一个**真要合并**的现场（`merge --no-commit` 只在两侧都有各自的新提交时
     * 才留下 `MERGE_HEAD`）：远端从分叉点往前一步、本地也在自己这边往前走一步，
     * 于是它们真的分叉了，合并必须产生一个合并提交。
     * 远端那一步**只动一个与依赖无关的文件** —— ② 要判的是「远端有没有改依赖」，
     * 这次没有；把它设成「远端改了依赖」会让 ② 本来就该报红，测不出 MERGE_HEAD 那一态。 */
    repo.git("checkout", "-q", "-b", "remote-side", "fork-point");
    repo.write("docs/remote.md", "远端往前一步\n");
    repo.git("add", "-A");
    repo.commit("远端：只改文档，不动依赖面");
    repo.git("update-ref", "refs/remotes/origin/master", "HEAD");
    repo.git("checkout", "-q", "master");
    repo.write("docs/local.md", "本地往前一步\n");
    repo.git("add", "-A");
    repo.commit("本地：自己这边也往前一步");
    // `--no-ff` 在这里是必需的（两侧都有新提交，本来也快进不了；写出来是把
    // 「这次合并必须留 MERGE_HEAD」这条意图钉在用例里）。
    repo.git("merge", "--no-ff", "--no-commit", "remote-side");
    // 只判 ② 那一层：夹具里没装 node_modules，③ 必红（`code` 整体是 1）——
    // 拿它当判据会把「② 修好了」与「③ 也装好了」混成同一件事（同本文件里
    // 「只动了 lockfile 的注释」那条的口径）。
    // 反向对照：没有 MERGE_HEAD 时这同一条比对是会红的（见下面那条用例的现场）。
    expect(parseReport(repo.run(["--json"]).output).remoteDrifts).toEqual([]);
    // 话术在人读的那一档（`--json` 只出数据、不出散文）。
    const { output } = repo.run();
    expect(output).toContain("已合并");
    // 「没看」与「远端已经在本次合并里」必须在输出形态上分得开（同 ④ 那条口径）。
    expect(output).not.toContain("未校验");
  });

  test("MERGE_HEAD 不在场时这一态不生效（自己改依赖照旧要判 ②）", ({ repo }) => {
    // 反向对照：同一个「远端停在分叉点」的现场，只是没有在合并 —— `remoteDrifts`
    // 为空是因为**远端真没动依赖**，不是因为把 ② 关掉了。这里让远端前进过依赖，
    // 预期仍然报出来。
    repo.git("reset", "--hard", "fork-point");
    repo.write("package.json", PKG_REMOTE);
    repo.git("add", "-A");
    repo.commit("远端：升级依赖");
    repo.git("update-ref", "refs/remotes/origin/master", "HEAD");
    repo.git("reset", "--hard", "fork-point");
    const { output } = repo.run(["--json"]);
    expect(parseReport(output).remoteDrifts.map((d) => d.file)).toContain("package.json");
  });

  test("分叉之后自己在分支上加依赖 → 不算「远端改过依赖」（基准是分叉点）", ({ repo }) => {
    // 现场重搭：远端**停在分叉点**（它没再动依赖），而我在自己的分支上把 `a` 从
    // 0.9.0 换成 0.8.0。拿 `origin/master` 直接比工作区会把它报成「远端改过依赖」
    // （反向误报）；基准取分叉点时，远端在依赖面上一字未动 ⇒ 这一层不报。
    repo.git("update-ref", "refs/remotes/origin/master", "fork-point");
    repo.git("reset", "--hard", "fork-point");
    repo.write("package.json", `{"name":"x","type":"module","dependencies":{"a":"0.8.0"}}\n`);
    repo.git("add", "-A");
    repo.commit("我的分支：降级 a 到 0.8.0");
    const { output } = repo.run(["--json"]);
    expect(parseReport(output).remoteDrifts).toEqual([]);
  });
});
