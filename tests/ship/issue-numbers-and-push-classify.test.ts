// ship 的取数判据（原 `tests/ship.test.ts` 按 describe 组拆分，用例体逐行搬移、不重排）：单号提取与领取、关单与建分支判决、push 失败分型、ref 冲突。
import { describe, expect, it } from "vitest";
import {
  CODE,
  codeTag,
  combineShipCodes,
  decideCreateBranch,
} from "../../scripts/ship/ship-core.mjs";
import { classifyPushFailure } from "../../scripts/ship/ship-push-failure.mjs";
import { pushFailureCode, runPushStage, runRerunCiStage } from "../../scripts/ship/ship-local.mjs";
import {
  claimNumbersFromTitle,
  decideCloseIssue,
  issueNumbersFromText,
  referencedNotClaimed,
} from "../../scripts/ship/ship-close.mjs";

const H = "#";

describe("issueNumbersFromText：只从标题本体取，绝不从拼完 PR 号的那一整行取", () => {
  it("(那次改动) 与 那次改动 两种写法都认，按出现顺序去重", () => {
    expect(issueNumbersFromText(`fix(a): 修一格 (${H}2070)`)).toEqual([2070]);
    expect(issueNumbersFromText(`fix(a): 修一格 ${H}2070 与 ${H}2096`)).toEqual([2070, 2096]);
    expect(issueNumbersFromText(`修 (${H}2070) 再修 (${H}2070)`)).toEqual([2070]);
    expect(issueNumbersFromText("没有号的一行")).toEqual([]);
    expect(issueNumbersFromText("")).toEqual([]);
  });

  it("负控制：那一整行末尾的 (那次改动) 是 **PR 号**，喂整行就会去关一张别人的单子", () => {
    /* 本仓 PR 号与 issue 号共用一套编号空间：`那次改动` 既可能是这条 PR，也可能是
     * 某个人的 issue。`mergeAndVerify` 发给平台的是 `${title} (#${number})`，
     * 所以「号」必须来自 `title` 本体 —— 这一条钉的就是那条边界。 */
    const title = `fix(a): 修一格 (${H}2070)`;
    const squashLine = `${title} (${H}2110)`;
    expect(issueNumbersFromText(title)).toEqual([2070]);
    expect(issueNumbersFromText(squashLine)).toEqual([2070, 2110]);
  });
});

/**
 * 「文字里出现过哪些号」与「本轮认领了哪张单」是两个问题（那次改动）。上面那组用例不删是刻意的：
 * `issueNumbersFromText` 仍被 `referencedNotClaimed` 当全集用，一起收窄连「这里有处引用」也会丢 ——
 * 收窄只发生在**认领**这一刀上。
 */

describe("claimNumbersFromTitle / referencedNotClaimed：认领形态与正文引用分开", () => {
  it("认领只认 (#号)，裸写的那一半落进「引用」", () => {
    /* 这就是 PR 那次改动 的原始标题形状：那一次 `那次改动` 被连带推定成本轮的单子去关，
     * 靠它 10-04 就 closed 才只是 no-op。 */
    const title = `test(gates): ${H}730 那格改判 oxfmt 的忽略面 (${H}2603)`;
    expect(claimNumbersFromTitle(title)).toEqual([2603]);
    expect(referencedNotClaimed(title)).toEqual([730]);
    expect(issueNumbersFromText(title)).toEqual([730, 2603]);
  });

  it("全是裸写 ⇒ 一个认领都没有（这种标题只能靠人点名，不能靠推定）", () => {
    expect(claimNumbersFromTitle(`fix(a): 修 ${H}2070 与 ${H}2096`)).toEqual([]);
    expect(referencedNotClaimed(`fix(a): 修 ${H}2070 与 ${H}2096`)).toEqual([2070, 2096]);
  });

  it("括号里带空格的写法也认，且去重照旧", () => {
    expect(claimNumbersFromTitle(`修 ( ${H}2070 ) 再修 (${H}2070)`)).toEqual([2070]);
    expect(claimNumbersFromTitle("")).toEqual([]);
  });

  it("全角括号的认领形态也认（那次改动：本仓 squash 标题的单号惯例）", () => {
    const title = `fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（${H}3332）`;
    expect(claimNumbersFromTitle(title)).toEqual([3332]);
    // 全角括号包的号是**认领**，不再落进「裸引用」那一半。
    expect(referencedNotClaimed(title)).toEqual([]);
    // 半角 / 全角混排、与去重照旧。
    expect(claimNumbersFromTitle(`修（${H}2070）再修 (${H}2071)`)).toEqual([2070, 2071]);
    // 括号宽度放宽不越界：裸写仍不是认领。
    expect(claimNumbersFromTitle(`修 ${H}2070 与 ${H}2096`)).toEqual([]);
  });

  it("那次改动：同一括号内空格分隔的多个 #号都算认领（全角 / 半角括号、全角空格）", () => {
    // PR 那次改动 的真实标题形状：一条 PR 点名两张单，旧正则只认单号形态 ⇒ 两张都没关。
    expect(claimNumbersFromTitle(`feat(ship): …（${H}3619 ${H}3676）`)).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle(`feat(ship): …(${H}3619 ${H}3676)`)).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle(`feat(ship): …（${H}3619　${H}3676）`)).toEqual([3619, 3676]);
    expect(claimNumbersFromTitle(`feat(ship): …(${H}3619, ${H}3676)`)).toEqual([3619, 3676]);
    // 三个号照旧逐个认。
    expect(claimNumbersFromTitle(`修（${H}2070 ${H}2071 ${H}2072）`)).toEqual([2070, 2071, 2072]);
    // 括号里没有 # 的裸数字仍不是认领（平台的 PR 尾数 / 正文引用不越界）。
    expect(claimNumbersFromTitle("修 (2070 2071)")).toEqual([]);
    // 裸写引用仍不进认领面。
    expect(referencedNotClaimed(`feat(ship): …（${H}3619 ${H}3676）`)).toEqual([]);
  });

  it("decideCloseIssue 那一层：裸写的号不进待关集合", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: `test(gates): ${H}730 那格 (${H}2603)`,
      explicit: [],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2603]);
  });

  it("decideCloseIssue：落地标题是全角括号认领时同样点名成功（那次改动 的 --merge 主通道）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: `fix(gates): aborted 话术按成因分三态，runPnpmSync 带出 signal（${H}3332）`,
      explicit: [],
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([3332]);
    expect([...d.sources.values()]).toEqual(["本轮落地那一行点名的"]);
  });

  it("反面的反面：人点名过的号即使标题里是裸写也照关 —— 收窄针对推定，不针对显式动作", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: `test(gates): ${H}730 那格`,
      explicit: [730],
    });
    expect(d.numbers).toEqual([730]);
    expect(d.sources.get(730)).toContain("人点名");
  });
});

describe("decideCloseIssue：要求了但没合并 ⇒ 不是「跳过」，是 2", () => {
  it("没要求 ⇒ 不动、也不落任何码", () => {
    const d = decideCloseIssue({
      requested: false,
      landedVerified: true,
      title: `fix(a): 一格 (${H}2070)`,
    });
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("要求了、这一跳没有验真的合并 ⇒ NOT_RUN 并说明（单子不能被标成完成）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: false,
      title: `fix(a): 一格 (${H}2070)`,
    });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("没有");
  });

  it("要求了、也合上了，但标题里没有号 ⇒ 按设计跳过（SKIPPED），不再与「没跑起来」同形（7213）", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: "docs(x): 这行没写号",
    });
    expect(d.act).toBe(false);
    expect(d.skipped).toBe(true);
    expect(d.code).toBe(CODE.SKIPPED);
    expect(d.reason).toContain("docs(x): 这行没写号");
  });

  it("合上了且标题里有号 ⇒ 动手，号就是那一个", () => {
    const d = decideCloseIssue({
      requested: true,
      landedVerified: true,
      title: `fix(a): 一格 (${H}2070)`,
    });
    expect(d.act).toBe(true);
    expect(d.numbers).toEqual([2070]);
    expect(d.code).toBeNull();
  });
});

describe("decideCreateBranch：名字只能人给，脚本只补动 ref 那一半", () => {
  it("没给 --branch ⇒ 这一格不存在（不落码、不动 ref）", () => {
    const d = decideCreateBranch({ current: "master" });
    expect(d.requested).toBe(false);
    expect(d.act).toBe(false);
    expect(d.code).toBeNull();
  });

  it("在 master 上给了名字 ⇒ 建", () => {
    expect(decideCreateBranch({ requested: "feat/x", current: "master" })).toEqual({
      requested: true,
      act: true,
      code: null,
      branch: "feat/x",
      reason: "",
    });
  });

  it("游离 HEAD 也算「没有可用分支」（硬规则 6 那一格过去就是这么判的）", () => {
    expect(decideCreateBranch({ requested: "feat/x", current: "HEAD" }).act).toBe(true);
  });

  it("负控制①：已经在同名分支上 ⇒ 幂等，不落红也不重复建", () => {
    const d = decideCreateBranch({ requested: "feat/x", current: "feat/x" });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.GREEN);
  });

  it("负控制②：名字撞了已存在的 ref ⇒ 停（不覆盖、不切换）—— 删掉别人的分支不是「建分支」", () => {
    for (const exists of [{ existsLocal: true }, { existsRemote: true }]) {
      const d = decideCreateBranch({
        requested: "feat/x",
        current: "master",
        ...exists,
      });
      expect(d.act).toBe(false);
      expect(d.code).toBe(CODE.NOT_RUN);
      expect(d.reason).toContain("已经存在");
    }
  });

  it("负控制③：当前在另一条分支上而 --branch 指别名 ⇒ 停，不在分支之间搬工作树", () => {
    const d = decideCreateBranch({ requested: "feat/y", current: "feat/x" });
    expect(d.act).toBe(false);
    expect(d.code).toBe(CODE.NOT_RUN);
    expect(d.reason).toContain("不在分支之间搬");
  });

  it("负控制④：名字是 master / HEAD ⇒ 红（不许把「建分支」做成「切回主干」）", () => {
    for (const name of ["master", "HEAD"]) {
      const d = decideCreateBranch({ requested: name, current: "master" });
      expect(d.act, `名字 ${name} 不该被拿去建分支`).toBe(false);
      expect(d.code).toBe(CODE.RED);
    }
  });
});

describe("classifyPushFailure：push 失败按原话分型，不固定猜 premerge（那次改动）", () => {
  /* 远端 128 的现场逐字读数（2026-10-31，fix/2823 分支首次 push）：premerge 根本没跑，
   * 旧话术「多半是 pre-push 的合并前复算没放行」把人引去查一条没执行的门禁。 */
  const REMOTE_404_STDERR = [
    "remote: Repository Not Found.",
    "remote: 仓库不存在。",
    "remote: ",
    "remote: trace-id: 271f06a8c6324b9ea1154fa08b1ff7da",
    "remote: token: d5***********************BH",
    "fatal: repository 'https://cnb.cool/moon-read/comfy-app-t3/' not found",
  ].join("\n");

  it("远端 404 现场 ⇒ remote，且不再落「多半是 premerge」那条固定猜测", () => {
    const got = classifyPushFailure("", REMOTE_404_STDERR);
    expect(got.kind).toBe("remote");
    expect(got.note).toContain("凭据");
    /* 禁的是**误导归因的形状**（固定猜测「多半是…复算没放行」），不是 premerge 这个词
     * —— remote 话术里「premerge 与本仓门禁都无关」是正确内容，要留着。 */
    expect(got.note).not.toContain("多半是");
    expect(got.note).not.toContain("复算没放行");
  });

  it("无凭据形态（terminal prompts disabled）也归 remote", () => {
    const got = classifyPushFailure(
      "",
      "fatal: could not read Username for 'https://cnb.cool': terminal prompts disabled",
    );
    expect(got.kind).toBe("remote");
  });

  it("钩子拒绝现场 ⇒ hook（premerge 复算红的原话在上面）", () => {
    const got = classifyPushFailure(
      "",
      [
        "[pre-push] ✗ 合并前复算红了，本次 push 不放行：",
        "      · tsc --noEmit",
        "error: failed to push some refs to 'https://cnb.cool/moon-read/comfy-app-t3'",
      ].join("\n"),
    );
    expect(got.kind).toBe("hook");
    expect(got.note).toContain("pre-push");
  });

  it("两类特征同时在场 ⇒ 仍判 remote（钩子放行后传输被拒，终止原因是远端）", () => {
    const got = classifyPushFailure("", `[pre-push] ✓ 合并前复算全绿\n${REMOTE_404_STDERR}`);
    expect(got.kind).toBe("remote");
  });

  it("空 / 没有特征的输出 ⇒ unknown，不编因（unknown 的话术不点名任何一侧）", () => {
    for (const [out, err] of [
      ["", ""],
      [null, undefined],
      ["", "error: failed to push some refs to 'https://example/x'"],
    ]) {
      const got = classifyPushFailure(out, err);
      expect(got.kind).toBe("unknown");
      expect(got.note).not.toContain("premerge");
      expect(got.note).not.toContain("凭据");
    }
  });

  it("接线判据：runPushStage 真把分型话术念出来（不再固定说 premerge）", () => {
    const logs: Array<string> = [];
    let pushed = 0;
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      /* 远端 404 之后仍会现读一次远端 ref（那次改动 的读数格）：那一跳不是 push，
       * 所以这一格只数 `push` 那一次；读数命令一律答「取不到」，不参与这一条的判据。 */
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] !== "push") {
          return { status: 1, stdout: "", stderr: "", error: null };
        }
        pushed += 1;
        return { status: 128, stdout: "", stderr: REMOTE_404_STDERR, error: null };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(pushed).toBe(1);
    expect(got).toEqual({ stop: true, codes: [CODE.RED] });
    const line = logs.join("\n");
    expect(line).toContain("push 失败（exit 128）");
    expect(line).toContain("远端拒了");
    expect(line).not.toContain("多半是 pre-push");
  });
});

describe("push 被远端 ref 抢先：ref 冲突单独一枚码，不再念成判据红（那次改动）", () => {
  /* 现场逐字读数（PR 那次改动 那一轮，同一份检出被多个并发会话共享）：git 吐回来的前两行是
   *   `! [rejected]        feat/x -> feat/x (fetch first)`
   *   `error: failed to push some refs to 'https://cnb.cool/…'`
   * 旧形状落 CODE.RED 并念「pre-push 的合并前复算没放行」—— 而 push 根本没走完，
   * 那句话读起来像「我的代码有问题」，事实是另一个会话刚往同一条 ref 推过一笔。 */
  const REJECTED_STDERR = [
    " ! [rejected]        feat/x -> feat/x (fetch first)",
    "error: failed to push some refs to 'https://cnb.cool/moon-read/comfy-app-t3'",
    "hint: Updates were rejected because the remote contains work that you do not",
    "hint: have locally. This is usually caused by another repository pushing to",
    "hint: the same ref.",
  ].join("\n");

  it("fetch first 现场 ⇒ non_fast_forward，且明说「不是判据红」并给并/变基两条出口", () => {
    const got = classifyPushFailure("", REJECTED_STDERR, {
      remote: "origin",
      branch: "feat/x",
      aheadCount: 1,
    });
    expect(got.kind).toBe("non_fast_forward");
    expect(got.note).toContain("不是判据红");
    expect(got.note).toContain("远端 origin/feat/x");
    expect(got.note).toContain("1 笔");
    expect(got.note).toContain("git fetch origin && git merge origin/feat/x");
    expect(got.note).toContain("git rebase origin/feat/x");
    /* 旧话术把人引去查一条没执行的门禁，这一形里一个字都不许再出现。 */
    expect(got.note).not.toContain("复算没放行");
  });

  it("non-fast-forward / stale info / [remote rejected] 三种指纹都认", () => {
    for (const line of [
      " ! [rejected]        master -> master (non-fast-forward)",
      " ! [rejected]        feat/x -> feat/x (stale info)",
      " ! [remote rejected] feat/x -> feat/x (failed to update ref)",
    ]) {
      expect(classifyPushFailure("", line).kind, line).toBe("non_fast_forward");
    }
  });

  it("ctx 缺事实时念占位写法，不猜一个远端名（与 conflictAdviceLines 同一条口径）", () => {
    const got = classifyPushFailure("", REJECTED_STDERR);
    expect(got.kind).toBe("non_fast_forward");
    expect(got.note).toContain("git fetch <远端> && git merge <远端>/<分支>");
    /* 笔数取不到时照实念 `?`，不拿 `0` 顶（`0 笔` 会读成「远端其实没多东西」）。 */
    expect(got.note).toContain("? 笔");
  });

  it("钩子真拒（只有 [pre-push] 抬头、没有 rejected 行）仍判 hook，没被 ref 分型抢走", () => {
    const got = classifyPushFailure(
      "",
      "[pre-push] ✗ 合并前复算红了，本次 push 不放行：\n      · tsc --noEmit",
    );
    expect(got.kind).toBe("hook");
  });

  it("远端 404 与 ref 冲突同时在场（钩子放行后仍连不上）⇒ 仍判 remote", () => {
    const got = classifyPushFailure(
      "",
      ["remote: Repository Not Found.", REJECTED_STDERR].join("\n"),
    );
    expect(got.kind).toBe("remote");
  });

  it("pushFailureCode：ref 冲突 ⇒ 8 PUSH_REJECTED；其余失败仍是 1 RED", () => {
    expect(pushFailureCode({ status: 1, stdout: "", stderr: REJECTED_STDERR, error: null })).toBe(
      CODE.PUSH_REJECTED,
    );
    expect(pushFailureCode({ status: 128, stdout: "", stderr: "", error: "ETIMEDOUT" })).toBe(
      CODE.RED,
    );
    expect(
      pushFailureCode({ status: 1, stdout: "", stderr: "[pre-push] ✗ 复算红了", error: null }),
    ).toBe(CODE.RED);
    /* 码表里是「没跑起来」那一族（≥2），所以它在合码时压过 1 —— 「树之外的原因」不该
     * 被一句「另有事实红了」盖掉。 */
    expect(combineShipCodes([CODE.RED, CODE.PUSH_REJECTED])).toBe(CODE.PUSH_REJECTED);
    expect(codeTag(CODE.PUSH_REJECTED)).toBe("退 8 PUSH_REJECTED");
  });

  it("接线判据：runPushStage 的 ref 冲突落 8，并念出「本地看到的是旧的那一笔」", () => {
    const logs: Array<string> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      resolveDir: () => null,
      log: (s: string) => logs.push(s),
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] === "push") {
          return { status: 1, stdout: "", stderr: REJECTED_STDERR, error: null };
        }
        if (args[0] === "ls-remote") {
          return {
            status: 0,
            stdout: "dd16e1903aaaabbbbccccddddeeeeffff00001111\trefs/heads/fix/x",
            stderr: "",
            error: null,
          };
        }
        if (args[0] === "rev-parse") {
          return {
            status: 0,
            stdout: "c0d1043a9aaaabbbbccccddddeeeeffff00002222",
            stderr: "",
            error: null,
          };
        }
        /* rev-list --left-right --count：左 1 / 右 1（远端比本地多一笔） */
        return { status: 0, stdout: "1\t1", stderr: "", error: null };
      },
      relay: () => undefined,
    };
    const got = runPushStage(ctx);
    expect(got.codes).toEqual([CODE.PUSH_REJECTED]);
    const line = logs.join("\n");
    expect(line).toContain("不是判据红");
    expect(line).toContain("远端比本地多 1 笔");
    expect(line).toContain("refs/remotes/origin/fix/x");
    expect(line).not.toContain("复算没放行");
  });

  it("接线判据：runRerunCiStage 的 ref 冲突同样落 8（重跑意图根本没送达）", () => {
    const logs: Array<string> = [];
    const ctx = {
      up: { remote: "origin" },
      branch: "fix/x",
      root: "/tmp/nowhere",
      log: (s: string) => logs.push(s),
      opt: { dryRun: false },
      slug: null,
      cnbOk: false,
      run: (_cmd: string, args: Array<string>) => {
        if (args[0] === "commit") {
          return { status: 0, stdout: "", stderr: "", error: null };
        }
        if (args[0] === "push") {
          return { status: 1, stdout: "", stderr: REJECTED_STDERR, error: null };
        }
        /* 读 ref 的那几条一律答「取不到」：这一条判的是退码，不是读数。 */
        return { status: 1, stdout: "", stderr: "", error: null };
      },
      relay: () => undefined,
    };
    expect(runRerunCiStage(ctx)).toBe(CODE.PUSH_REJECTED);
  });
});
