// ship 的取数判据（原 `tests/ship.test.ts` 第五批分片，用例体逐行搬移、不重排）：buildPullBody 事实搬运 + .env 缺键读数。
import fs, { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fragRoot } from "../helpers/ship-fixtures";
import { CODE } from "../../scripts/ship/ship-core.mjs";
import { parseArgs } from "../../scripts/ship/ship-args.mjs";
import {
  buildPullBody,
  capFragmentBodies,
  FRAGMENT_BODY_BUDGET,
  PULL_BODY_LIMIT,
} from "../../scripts/ship/ship-pull-body.mjs";
import { fragmentBody } from "../../scripts/ship/ship-ticket.mjs";
import { runPreflightStage } from "../../scripts/ship/ship-preflight.mjs";
import type { FakeResult } from "../helpers/ship-fixtures";

describe("buildPullBody：只搬量到的事实，不生成会被复核的因果句", () => {
  it("碎片标题与 diffstat 进正文", () => {
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-nonexistent-for-test.md"],
      diffstat: " 1 file changed",
    });
    expect(body).toContain("changelog.d/0-nonexistent-for-test.md");
    expect(body).toContain("1 file changed");
  });

  it("配了留痕 ⇒ 正文开头一行粗体署名；没配 ⇒ 写「未配」而不是编一个名字", () => {
    const withHandle = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
      handle: "yuedu-win",
    });
    expect(withHandle.startsWith("**[评论人：yuedu-win]**\n\n")).toBe(true);
    const without = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
    });
    expect(without.startsWith("**[评论人：未配]**\n\n")).toBe(true);
    expect(without).not.toContain("yuedu-win");
    // 正文里不出现旧的 `dev:` 形态：那一维已经拆成「提单人 / 处理人」两个角色。
    expect(withHandle).not.toContain("dev:");
  });

  it("负控制：正文里不许出现 check-commit-claims 会拿事实复核的那三种句式", () => {
    // ①「§x.y 照旧保留」②「<path> 一个字没动」③「N 处…收到 0」。
    // 脚本没跑过那些判据，写出来就是**未经验证的声明**进了历史。
    const body = buildPullBody({
      root: process.cwd(),
      fragments: ["changelog.d/0-x.md"],
      diffstat: " 3 files changed",
    });
    for (const banned of ["照旧保留", "一个字没动", "收到 0", "收到0", "没动"]) {
      expect(body, `正文里出现了未经验证的声明句式：${banned}`).not.toContain(banned);
    }
  });
});

/** 碎片正文照录进 PR 正文（那次改动）：PR 概览页要能直接看到「具体改了什么」。 */

describe("buildPullBody：碎片原文照录 + 字节量降级", () => {
  const root = fragRoot({
    "3360-a.md":
      "## Added\n\n- **改了 A**：根因是 X，动了 `src/a.ts`。\n- 用例：tests/a.test.ts 两条全绿。\n",
    "3360-b.md": "## Fixed\n\n- **修了 B**：证据是 Y。\n",
    "3360-empty.md": "## Changed\n",
  });

  it("fragmentBody：去掉首行段落标题，正文按盘上原样；读不到回空串", () => {
    expect(fragmentBody(root, "changelog.d/3360-a.md")).toBe(
      "- **改了 A**：根因是 X，动了 `src/a.ts`。\n- 用例：tests/a.test.ts 两条全绿。",
    );
    expect(fragmentBody(root, "changelog.d/3360-empty.md")).toBe("");
    expect(fragmentBody(root, "changelog.d/不存在.md")).toBe("");
  });

  it("盘上真有碎片 ⇒ 正文里出现片段原文（不只是文件名与段落标题）", () => {
    const body = buildPullBody({
      root,
      fragments: ["changelog.d/3360-a.md"],
      diffstat: " 1 file changed",
    });
    expect(body).toContain("## 碎片原文（照录 `changelog.d/`");
    expect(body).toContain("> - **改了 A**：根因是 X，动了 `src/a.ts`。");
    expect(body).toContain("> - 用例：tests/a.test.ts 两条全绿。");
    expect(body).toContain(
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题、碎片原文与 diffstat）。",
    );
    // 首行标题只在「清单」那一行出现，原文节里不重复贴一遍。
    expect(body.split("## Added").length - 1).toBe(1);
  });

  it("没有可贴的碎片正文 ⇒ 输出与旧形态逐字节相同", () => {
    const old = [
      "**[评论人：未配]**",
      "",
      "## 本 PR 带的变更碎片（`changelog.d/`）",
      "",
      "- `changelog.d/3360-empty.md` → ## Changed",
      "",
      "## 改动量（`git diff --stat` 对 PR 的目标分支）",
      "",
      "```",
      " 1 file changed",
      "```",
      "",
      "> 本段由 `pnpm ship` 拼装，内容全部是它当场量到的事实（碎片标题与 diffstat）。",
      "> 判断、读数与因果请写在下面的正文里 —— 脚本不代写；开头那行「评论人」只是这一跑的留痕，不是对正文的判断背书。",
      "",
    ].join("\n");
    expect(
      buildPullBody({
        root,
        fragments: ["changelog.d/3360-empty.md"],
        diffstat: " 1 file changed",
      }),
    ).toBe(old);
  });

  it("capFragmentBodies：按整份贴满预算，列出的 + 省略的 === 总份数，省略要念出来", () => {
    const many = Array.from({ length: 9 }, (_, i) => `changelog.d/3360-${i}.md`);
    // 每份约 1200 字节，9 份共约 10.8KB > 5KB 预算 ⇒ 减半后保留 4 份（不截断半份）。
    const manyRoot = fragRoot(
      Object.fromEntries(
        many.map((f) => [f.split("/").at(-1) ?? f, `## Added\n\n${"字".repeat(400)}\n`]),
      ),
    );
    const capped = capFragmentBodies({ root: manyRoot, fragments: many }, 5000);
    expect(capped.total).toBe(9);
    expect(capped.listed + capped.omitted).toBe(capped.total);
    expect(capped.listed).toBeGreaterThan(0);
    expect(capped.listed).toBeLessThan(9);
    expect(capped.note).toContain(`另有 ${capped.omitted} 份`);
  });

  it("长度按 UTF-8 字节判：纯中文碎片不会因 `.length` 低估而顶穿上限", () => {
    const bigRoot = fragRoot({ "3360-cn.md": `## Added\n\n${"中文".repeat(20_000)}\n` });
    const body = buildPullBody({
      root: bigRoot,
      fragments: ["changelog.d/3360-cn.md"],
      diffstat: Array.from({ length: 50 }, (_, i) => ` f${i}.ts | 1 +`).join("\n"),
    });
    expect(body.length).toBeLessThan(PULL_BODY_LIMIT + 1); // 字符数看着很小
    expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(PULL_BODY_LIMIT);
    expect(Buffer.byteLength(body, "utf8")).toBeGreaterThan(0);
  });

  it("碎片原文预算减到 0 仍装不下 ⇒ 不贴原文、也不冒充「已贴」", () => {
    const hugeRoot = fragRoot({ "3360-huge.md": `## Added\n\n${"x".repeat(200)}\n` });
    const body = buildPullBody({
      root: hugeRoot,
      fragments: ["changelog.d/3360-huge.md"],
      diffstat: " 1 file changed",
      // 注入一份自己就顶穿上限的人写正文：两处摘要都减到 0 也装不下
      userBody: `## 正文\n\n${"字".repeat(PULL_BODY_LIMIT)}`,
    });
    expect(body).not.toContain("## 碎片原文");
    expect(body).toContain("## 本 PR 带的变更碎片");
  });

  it("FRAGMENT_BODY_BUDGET 与 capFragmentBodies 的缺省值同源（账本口径）", () => {
    // 缺省预算就是那份常量：改了常量而忘了账本，check-gate-thresholds 会红。
    expect(FRAGMENT_BODY_BUDGET).toBeGreaterThan(0);
    expect(FRAGMENT_BODY_BUDGET).toBeLessThan(PULL_BODY_LIMIT);
  });
});

/**
 * PR 正文的摘要性（那次改动）。那次改动 改动面 2673 个文件，`git diff --stat` 原样贴进正文 = 166324 字节，超过
 * 平台硬上限 65535 ⇒ 建 PR 被拒（`errcode 2000003`），而屏幕只念「响应里没有 PR 号 ⇒ 没跑起来」，看不出是正文
 * 太长 —— 红的形态与被判对象毫无关系。所以 diffstat 只能是摘要。
 */

describe("ship 阶段 0：`.env` 缺键的读数与启动器同一份实现（那次改动）", () => {
  it("缺键时念 `pnpm env:init`，且不改退码", async () => {
    /* CI 的「受影响用例」格设了 `SKIP_ENV_VALIDATION=1`（`.cnb.yml`），而 `envInitHint()`
     * 按设计在该变量在场时整格静默 —— 不清掉它，这条验的就不是接线而是「跳过时不出声」。
     * 用例自己收起再还原，别让读数取决于跑在谁的机器上。 */
    const savedSkip = process.env["SKIP_ENV_VALIDATION"];
    delete process.env["SKIP_ENV_VALIDATION"];
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "ship-preflight-env-"));
    fs.writeFileSync(path.join(rootDir, ".env"), "BETTER_AUTH_SECRET=abc\n", "utf8");
    fs.writeFileSync(
      path.join(rootDir, ".env.example"),
      'BETTER_AUTH_SECRET=""\nCOMFYAPP_DEV_HANDLE=""\n',
      "utf8",
    );
    const logs: Array<string> = [];
    const run = (cmd: string, args: Array<string>): FakeResult => {
      const key = args.join(" ");
      if (cmd === "git" && key === "rev-parse --abbrev-ref HEAD") {
        return { status: 0, stdout: "feat/x\n", stderr: "", error: null };
      }
      if (cmd === "git" && key === "rev-parse HEAD") {
        return { status: 0, stdout: "abc1234\n", stderr: "", error: null };
      }
      return { status: 0, stdout: "", stderr: "", error: null };
    };
    try {
      const res = await runPreflightStage({
        run,
        log: (l: string) => logs.push(l),
        relay: () => undefined,
        opt: parseArgs([]),
        root: rootDir,
        up: { remote: "origin", base: "master", source: "remote-head" },
        baseRef: null,
        baseBranch: "master",
        slug: "moon-read/comfy-app-t3",
        cnbOk: true,
        handle: null,
        readInstances: () => Promise.resolve({ running: false }),
        platform: "linux",
      });
      const text = logs.join("\n");
      expect(text).toContain("环境配置提醒");
      expect(text).toContain("COMFYAPP_DEV_HANDLE");
      expect(text).toContain("pnpm env:init");
      // 读数不改结论：baseRef 取不到仍按原判据落 5（读数缺失，那次改动 码表化前是 2）。
      expect(res.action).toBe("finish");
      expect(res.codes).toContain(CODE.READOUT_MISSING);
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
      if (savedSkip === undefined) {
        delete process.env["SKIP_ENV_VALIDATION"];
      } else {
        process.env["SKIP_ENV_VALIDATION"] = savedSkip;
      }
    }
  });
});

/**
 * 依赖新鲜度那一格（那次改动）：判据的三件不同的事共用一个非零码，
 * 只看退出码就必然把「还没装」念成「红了」—— 而那正是硬规则 26 明令禁止的误读。
 */
/**
 * 依赖新鲜度那一格（那次改动）：判据的三件不同的事共用一个非零码，
 * 只看退出码就必然把「还没装」念成「红了」—— 而那正是硬规则 26 明令禁止的误读。
 */
