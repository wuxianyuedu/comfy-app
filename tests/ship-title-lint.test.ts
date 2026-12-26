/**
 * ship 标题形态合规（ISSUE #4527）的判据。这一格失效是**静默**的：形态写错的标题
 * 照样落进 PR 页面与 squash 历史；#号认领形态写错时关单格静默跳过（#4524 现场：
 * `（#4519/#4520）` 斜杠分隔 ⇒ 关单退 2，靠人工 patch 标题才补关）。所以这里判
 * 「纯函数对每种违规形状红、对合规形状绿」，且认领形态的判定与 ship-close **同一份**
 * —— 斜杠样例钉住「标题里看得见 #号 ≠ 关单格认得出认领」这个根因。
 */
import { describe, expect, it, vi } from "vitest";

import { claimNumbersFromTitle } from "../scripts/ship/ship-close.mjs";
import { pickTitle, titleLintViolations } from "../scripts/ship/ship-title.mjs";

describe("标题形态合规：合规形状全绿", () => {
  it("类型(范围): 描述，无单号", () => {
    expect(titleLintViolations("fix(cli): 修正参数解析")).toEqual([]);
  });

  it("无范围、[WIP] 前缀、全角括号、空格/逗号分隔多号，都合规", () => {
    expect(titleLintViolations("feat: 支持标题合规检查")).toEqual([]);
    expect(titleLintViolations("[WIP] feat(pipeline): 支持自定义构建缓存")).toEqual([]);
    expect(titleLintViolations("feat(dx): 标题先过合规检查（#4519 #4520）")).toEqual([]);
    expect(titleLintViolations("fix(deps): 收口依赖同步（#4109，#4116）")).toEqual([]);
    expect(titleLintViolations("fix(x): 引用编号 (#2648) 也是括号认领形态")).toEqual([]);
  });

  it("72 字符恰好合规、73 字符红（上限是硬的）", () => {
    const prefix = "feat(ship): ";
    const ok = `${prefix}${"好".repeat(72 - prefix.length)}`;
    expect(titleLintViolations(ok)).toEqual([]);
    expect(titleLintViolations(`${ok}好`).some((v) => v.includes("72"))).toBe(true);
  });
});

describe("标题形态合规：违规形状逐条红", () => {
  it("空标题", () => {
    expect(titleLintViolations("")).toHaveLength(1);
    expect(titleLintViolations("   ")).toHaveLength(1);
  });

  it("缺类型前缀 / 类型不在词表 / 冒号后没描述", () => {
    expect(titleLintViolations("更新一下代码").some((v) => v.includes("类型"))).toBe(true);
    expect(titleLintViolations("update: 更新代码").some((v) => v.includes("类型"))).toBe(true);
    expect(titleLintViolations("fix:").some((v) => v.includes("类型"))).toBe(true);
  });

  it("斜杠分隔的认领（#4524 现场）—— #号在标题里、关单格却认不得 ⇒ 红", () => {
    const title = "feat(dx): 标题先过合规检查（#4519/#4520）";
    /* 根因自证：同一份判定里，斜杠形态提取不出认领号 —— 这正是关单格静默跳过的原因。 */
    expect(claimNumbersFromTitle(title)).toEqual([]);
    const violations = titleLintViolations(title);
    expect(violations.some((v) => v.includes("#4519"))).toBe(true);
    expect(violations.some((v) => v.includes("#4520"))).toBe(true);
  });

  it("裸写 #号（引用形态）也红 —— 编号要么进认领括号、要么进正文", () => {
    const violations = titleLintViolations("fix(reliability): 收紧 #3910 外部请求超时");
    expect(violations.some((v) => v.includes("#3910"))).toBe(true);
  });
});

describe("带号碎片与标题认领号对应（§13.10.9）", () => {
  /* 认领号形态的测试数据用变量拼 `#${n}`，避免源码里出现字面 tracker 引用（§13.13）。 */
  const a = 7162;
  const b = 7158;
  const claim = (n: number) => `#${n}`;

  it("碎片挂在 #N 而标题没认领 ⇒ 红，且点名 #N 与补关代价", () => {
    const violations = titleLintViolations("fix(sentry): release 取 git sha", [a]);
    expect(violations.some((v) => v.includes(claim(a)) && v.includes("补关"))).toBe(true);
  });

  it("标题认领了碎片的号 ⇒ 绿；多号碎片须全部认领", () => {
    expect(titleLintViolations(`fix(sentry): release 取 git sha (${claim(a)})`, [a])).toEqual([]);
    expect(titleLintViolations(`fix(x): 收口（${claim(a)} ${claim(b)}）`, [a, b])).toEqual([]);
    expect(
      titleLintViolations(`fix(x): 收口（${claim(a)}）`, [a, b]).some((v) => v.includes(claim(b))),
    ).toBe(true);
  });

  it("无号碎片时不逼标题带号（守住 §13.10.9「不逼人造号」）", () => {
    expect(titleLintViolations("chore(scripts): 去除 ts-nocheck", [])).toEqual([]);
  });
});

describe("pickTitle 的 fallback 一档：--no-commit 那一跳的 --message* 去处（ISSUE #5489）", () => {
  /** 按 `git log …` 的两种调用给不同输出的假执行者（与真实现同形，不重写判据）。 */
  const runWith =
    (subjects: Array<string>, head: string) => (_cmd: string, args: Array<string>) => {
      const isHead = args.includes("-1");
      const wanted = args.some((a) => a.includes("..HEAD"));
      return {
        error: null,
        status: 0,
        stderr: "",
        stdout: isHead ? head : wanted ? subjects.join("\n") : "",
      };
    };

  it("分支自带那笔提交在 ⇒ 兜底不抢，标题仍取自 branch-first", () => {
    const t = pickTitle({
      run: runWith(["fix(cli): 分支自带那笔"], ""),
      log: () => undefined,
      baseRef: "origin/master",
      fallback: "fix(cli): 从提交信息兜的",
    });
    expect(t.source).toBe("branch-first");
    expect(t.title).toBe("fix(cli): 分支自带那笔");
  });

  it("推导落到 head / none ⇒ 兜底接上，来源报 fallback（读者看得出这一句是垫的）", () => {
    /* 分支上只剩合并节点 ⇒ subjects 空、HEAD 是合并那一行。 */
    const t = pickTitle({
      run: runWith([], "Merge branch 'master' into feat/x"),
      log: () => undefined,
      baseRef: "origin/master",
      fallback: "fix(cli): 从提交信息兜的",
    });
    expect(t).toEqual({ title: "fix(cli): 从提交信息兜的", source: "fallback" });

    const none = pickTitle({
      run: runWith([], ""),
      log: () => undefined,
      baseRef: null,
      fallback: "fix(cli): 从提交信息兜的",
    });
    expect(none).toEqual({ title: "fix(cli): 从提交信息兜的", source: "fallback" });
  });

  it("--title 仍是权威：兜底排在它之后", () => {
    const t = pickTitle({
      run: runWith([], ""),
      log: () => undefined,
      baseRef: null,
      explicit: "fix(cli): 人给的标题",
      fallback: "fix(cli): 从提交信息兜的",
    });
    expect(t).toEqual({ title: "fix(cli): 人给的标题", source: "flag" });
  });

  it("没给 fallback ⇒ 行为与从前逐字相同（落到 head 那一档）", () => {
    const t = pickTitle({
      run: runWith([], "fix(cli): HEAD 那一笔"),
      log: () => undefined,
      baseRef: null,
    });
    expect(t).toEqual({ title: "fix(cli): HEAD 那一笔", source: "head" });
  });
});

describe("pickTitle 的接线：违规当场退 2，不往下走", () => {
  const fakeRun = () => ({ stdout: "任意标题行", status: 0, stderr: "", error: null });

  it("合规标题原样返回（来源 flag）", () => {
    const t = pickTitle({
      run: fakeRun,
      log: () => undefined,
      baseRef: null,
      explicit: "fix(cli): 修正参数解析",
    });
    expect(t.title).toBe("fix(cli): 修正参数解析");
    expect(t.source).toBe("flag");
  });

  it("带号碎片不在标题认领里 ⇒ pickTitle 当场退 2（不走到 SKIPPED 补关）", () => {
    const ticket = 7162;
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit 哨兵");
    });
    const lines: Array<string> = [];
    expect(() =>
      pickTitle({
        run: fakeRun,
        log: (s: string) => lines.push(s),
        baseRef: null,
        explicit: "fix(sentry): release 取 git sha",
        ticketNumbers: [ticket],
      }),
    ).toThrow("process.exit 哨兵");
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(lines.some((l) => l.includes(`#${ticket}`))).toBe(true);
    exitSpy.mockRestore();
  });

  it("不合规标题 ⇒ process.exit(2)（NOT_RUN：这一跳没有结论）", () => {
    /* mock 让 exit 抛哨兵而不是真退（返回 never 的合法写法是抛，不是断言转型）；
     * pickTitle 不接这个错 ⇒ 哨兵从它身上冒出来 = 「走到 exit 那一行」的证明。 */
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit 哨兵");
    });
    const lines: Array<string> = [];
    expect(() =>
      pickTitle({
        run: fakeRun,
        log: (s: string) => lines.push(s),
        baseRef: null,
        explicit: "更新一下代码",
      }),
    ).toThrow("process.exit 哨兵");
    /* 断言在 mockRestore 之前：restore 会把 mock 的调用记录一并清掉，
     * 先 restore 再断言看到的是「0 次」—— 不是没调，是账被抹了。 */
    expect(exitSpy).toHaveBeenCalledWith(2);
    expect(lines.some((l) => l.includes("标题不合规"))).toBe(true);
    exitSpy.mockRestore();
  });
});
