/**
 * 四份 runtime 日志「一次启动一份文件」的判据（ISSUE #1326）。
 *
 * 用户原话：「comfyui-runtime.log / ollama-runtime.log /
 * drizzle-studio-runtime.log / app-runtime.log 这四份也要改成每个文件只存储单次
 * 运行的历史，单次里如果执行多次也存放多个文件，这样看起来清晰。」
 *
 * 两条会**静默出错**的现场各对应一组判据：
 *   1. 名字带冒号 → Windows 上 `appendFileSync` 直接失败，用户只看到「文件一直
 *      没出现」（所以这条要按字符判，不能只在 Linux 上跑绿）；
 *   2. 同一秒内第二次启动覆盖第一次 → 第一次的失败现场消失，而那次恰恰最该看。
 */
import { describe, expect, it } from "vitest";

import {
  KEEPALIVE_APP_HEADER,
  KEEPALIVE_SUPPLEMENT_HEADER,
  RUNTIME_LOG_SOURCES,
  compareRuntimeLogFiles,
  composeKeepAliveSupplement,
  hasFollowedKeepAliveOutput,
  legacyRuntimeLogFileName,
  parseKeepAliveRedirectNames,
  parseLaunchStamp,
  parseRuntimeLogFileName,
  runtimeLogFileLabel,
  runtimeLogFileName,
} from "./runtime-log-file";

/** 固定时刻（本地时区，避免用例依赖运行机器的时区）。 */
const AT = new Date(2026, 9, 5, 9, 36, 12);

describe("文件名形态", () => {
  it("是 <来源>-<YYYYMMDD-HHmmss>.log", () => {
    expect(runtimeLogFileName("comfyui-runtime", AT)).toBe("comfyui-runtime-20261005-093612.log");
  });

  it("**不含冒号**（Windows 下 : 是非法文件名字符，带上它就是静默失败）", () => {
    for (const source of RUNTIME_LOG_SOURCES) {
      const name = runtimeLogFileName(source, AT);
      expect(name.includes(":")).toBe(false);
      /* 同时排掉 Windows 的其它非法字符（\\ / * ? " < > |） */
      expect(/[\\/*?"<>|]/.test(name)).toBe(false);
    }
  });

  it("字典序 = 时间序（ls 一眼就是时间线）", () => {
    const a = runtimeLogFileName("ollama-runtime", new Date(2026, 9, 5, 9, 0, 0));
    const b = runtimeLogFileName("ollama-runtime", new Date(2026, 9, 5, 10, 0, 0));
    const c = runtimeLogFileName("ollama-runtime", new Date(2026, 8, 30, 23, 59, 59));
    expect([b, a, c].sort()).toEqual([c, a, b]);
  });

  it("同一秒内第二次启动分叉出 -2（**不覆盖**前一次的现场）", () => {
    expect(runtimeLogFileName("comfyui-runtime", AT, 2)).toBe(
      "comfyui-runtime-20261005-093612-2.log",
    );
    expect(runtimeLogFileName("comfyui-runtime", AT, 1)).not.toBe(
      runtimeLogFileName("comfyui-runtime", AT, 2),
    );
  });

  it("四个来源的名字都认（来源键带连字符，必须从右往左切才能容纳）", () => {
    for (const source of RUNTIME_LOG_SOURCES) {
      const name = runtimeLogFileName(source, AT);
      expect(parseRuntimeLogFileName(name)?.source).toBe(source);
    }
  });
});

describe("解析", () => {
  it("回时刻（本地时区）与序号", () => {
    const parsed = parseRuntimeLogFileName("comfyui-runtime-20261005-093612.log");
    expect(parsed?.source).toBe("comfyui-runtime");
    expect(parsed?.startedAt).toBe(AT.getTime());
    expect(parsed?.ordinal).toBe(1);

    const second = parseRuntimeLogFileName("comfyui-runtime-20261005-093612-3.log");
    expect(second?.ordinal).toBe(3);
    expect(second?.startedAt).toBe(AT.getTime());
  });

  it("形态不符返回 null（不从不相关的文件名里猜一个时刻出来）", () => {
    for (const bad of [
      "",
      "comfyui-runtime.log", // 旧固定名：它是「迁移前的历史」，不是一次启动
      "comfyui-runtime-20261005.log",
      "comfyui-runtime-20261005-0936.log",
      "nextjs-panel-12345-1769000000000.log",
      "comfyui-keepalive-2026-10-05-09-36-12.out.log",
      "comfyui-trace.log",
    ]) {
      expect(parseRuntimeLogFileName(bad)).toBeNull();
    }
  });

  it("旧固定名的形态由 legacyRuntimeLogFileName 给（读侧要认得它）", () => {
    expect(legacyRuntimeLogFileName("ollama-runtime")).toBe("ollama-runtime.log");
    /* 它与新形态**必须**互斥：一致的话 `parse` 会把迁移前那份也当成一次启动，
     * 于是它在列表里拿不到「更早的日志」这个说得通的位置。 */
    expect(parseRuntimeLogFileName(legacyRuntimeLogFileName("ollama-runtime"))).toBeNull();
  });
});

describe("compareRuntimeLogFiles（旧 → 新，三级判据）", () => {
  /* 刻意**不**给 `parseRuntimeLogFileName` 的 `!source` / `!sm` 与 `parseLaunchStamp`
   * 的 `Number.isFinite` 假分支写用例：那三处是防御性写法，按正则构造就走不到
   * （`FILE_RE` 命中必然让 `STAMP_RE` 命中、四位年也越不出 Date 的表示范围）。
   * 为它们造夹具等于让覆盖率替假场景作证，红了也说明不了任何真实故障。 */

  /** 条目从**名字**造，不手写 `startedAt`：时刻与序号本来就是 `parse` 的产物，
   *  抄数字会让「名字形态一改、顺序判据跟着漂」这一格消失。 */
  const entry = (name: string) => ({
    name,
    startedAt: parseRuntimeLogFileName(name)?.startedAt ?? null,
  });
  const older = runtimeLogFileName("comfyui-runtime", AT);
  const newer = runtimeLogFileName("comfyui-runtime", new Date(2026, 9, 5, 9, 36, 13));
  const second = runtimeLogFileName("comfyui-runtime", AT, 2);

  it("时刻不同 ⇒ 时刻升序，与谁的名字更长无关", () => {
    expect(parseRuntimeLogFileName(older)?.startedAt).not.toBeNull();
    expect(compareRuntimeLogFiles(entry(older), entry(newer))).toBeLessThan(0);
    expect(compareRuntimeLogFiles(entry(newer), entry(older))).toBeGreaterThan(0);
  });

  it("同一秒的两份 ⇒ 第一份在前，**而按名字比会把它排反**", () => {
    /* 这条是本文件存在的全部理由：`.`（码位 46）比 `-`（45）大一位，所以
     * `…-093612.log` 按 localeCompare 排在 `…-093612-2.log` **之后** ——
     * 「启动 → 秒退 → 再启动」在这个仓库里很常见，只看名字的那一份顺序就是错的，
     * 而用户把它读成「第一次的失败现场」（其实是第二次的）。 */
    expect(older.localeCompare(second)).toBeGreaterThan(0);
    expect(compareRuntimeLogFiles(entry(older), entry(second))).toBeLessThan(0);
    expect([entry(second), entry(older)].sort(compareRuntimeLogFiles).map((e) => e.name)).toEqual([
      older,
      second,
    ]);
  });

  it("旧固定名永远排最前（两个方向都是它在前）", () => {
    const legacy = legacyRuntimeLogFileName("comfyui-runtime");
    expect(entry(legacy).startedAt).toBeNull();
    expect(compareRuntimeLogFiles(entry(legacy), entry(older))).toBeLessThan(0);
    expect(compareRuntimeLogFiles(entry(older), entry(legacy))).toBeGreaterThan(0);
  });

  it("两份都没有时刻 ⇒ 退到名字序，而不是返回 0 把它们混在一起", () => {
    const a = legacyRuntimeLogFileName("comfyui-runtime");
    const b = legacyRuntimeLogFileName("ollama-runtime");
    expect(compareRuntimeLogFiles(entry(a), entry(b))).toBe(a.localeCompare(b));
  });

  it("同刻同序号 ⇒ 第三级落到名字（跨来源排在同一秒时不产生 0）", () => {
    const cross = runtimeLogFileName("ollama-runtime", AT);
    expect(parseRuntimeLogFileName(cross)?.startedAt).toBe(
      parseRuntimeLogFileName(older)?.startedAt,
    );
    expect(compareRuntimeLogFiles(entry(older), entry(cross))).toBeLessThan(0);
  });
});

describe("下拉文案", () => {
  it("日期 + 时刻都要（只有 HH:mm:ss 时「昨天那次」与「今天那次」看起来一样）", () => {
    expect(
      runtimeLogFileLabel(parseRuntimeLogFileName("ollama-runtime-20261005-093612.log")!),
    ).toBe("10-05 09:36:12");
    expect(
      runtimeLogFileLabel(parseRuntimeLogFileName("ollama-runtime-20260930-190000.log")!),
    ).toBe("09-30 19:00:00");
  });

  it("读不到时刻（旧固定名）给「更早的日志」，不是退回文件名", () => {
    /* 退回文件名的后果：`comfyui-runtime.log` 读起来像是「现在那一份」，而它
     * 实际是所有新份之前的全部历史 —— 用户会据此挑错。 */
    expect(runtimeLogFileLabel({ source: "", startedAt: null, ordinal: 1 })).toBe("更早的日志");
  });
});

describe("来源键的单一出处", () => {
  it("四个来源恰好是那四份（新增一个必须同批想清「面板怎么列它」）", () => {
    expect([...RUNTIME_LOG_SOURCES].sort()).toEqual([
      "app-runtime",
      "comfyui-runtime",
      "drizzle-studio-runtime",
      "ollama-runtime",
    ]);
  });
});

/* ── 本次启动的名字戳（跨进程补齐通道）──────────────────────────────
 *
 * `app-runtime` 的预检提醒（壳过期 / pnpm 不匹配）发生在 dev server 就绪**之前**，
 * 只能由 launcher 自己落盘。它落进去的必须是**同一份** —— 判据就是「同一个戳
 * 解析出的时刻，喂回 `runtimeLogFileName` 得到同一个名字」。
 */
describe("parseLaunchStamp（launcher → dev server 的名字戳）", () => {
  it("解出与 runtimeLogFileName 同一个名字（两个进程落在同一份上）", () => {
    const stamp = "20261010-053059";
    const at = parseLaunchStamp(stamp);
    expect(at).not.toBeNull();
    expect(runtimeLogFileName("app-runtime", at!)).toBe(`app-runtime-${stamp}.log`);
  });

  it("缺值 / 空串给 null（非双击链路启动：根本没有 launcher 要合并）", () => {
    expect(parseLaunchStamp(undefined)).toBeNull();
    expect(parseLaunchStamp("")).toBeNull();
  });

  it("形态不符给 null —— **不硬拼一个名字**", () => {
    /* 硬拼的后果是写进一份谁都认不出、也不在本模块轮转清单里的文件：它永远
     * 不被清理，只在磁盘慢慢涨起来时才被发现（静默）。所以判据是「宁可退回
     * 当前时刻另开一份，也不拼半个名字」。 */
    for (const bad of [
      "2026-10-10-05-30-59", // runStamp 的形态（带分隔符）—— 两个形态别混
      "20261010-0530", // 缺秒
      "20261010053 059",
      "app-runtime-20261010-053059.log",
      "今晚",
    ]) {
      expect(parseLaunchStamp(bad)).toBeNull();
    }
  });
});

/* ── 保活移交：从 runtime 正文接回 keepalive 真实输出 ─────────────────── */
describe("parseKeepAliveRedirectNames（保活会话登记的重定向路径）", () => {
  const runtimeText = [
    "2026-12-28 14:39:48 ▶ ComfyUI 启动会话",
    "2026-12-28 14:39:48 [keepAlive-spawn] 完整输出重定向：" +
      "G://ComfyAPP//log//current//services//comfyui-keepalive-2026-12-28-14-39-48.out.log 与 " +
      "G://ComfyAPP//log//current//services//comfyui-keepalive-2026-12-28-14-39-48.err.log",
    "2026-12-28 14:39:48 ComfyUI 正在启动中，等待就绪…",
  ].join("\n");

  it("解析出 out / err 的文件名（不带绝对路径）", () => {
    expect(parseKeepAliveRedirectNames(runtimeText)).toEqual({
      out: "comfyui-keepalive-2026-12-28-14-39-48.out.log",
      err: "comfyui-keepalive-2026-12-28-14-39-48.err.log",
    });
  });

  it("无重定向登记行 → null（bound 模式 / 非本应用拉起）", () => {
    expect(parseKeepAliveRedirectNames("ComfyUI 正在启动中，等待就绪…")).toBeNull();
  });
});

describe("hasFollowedKeepAliveOutput（等待循环是否已跟进输出）", () => {
  it("有 [out] / [err] 跟进行 → true（正文已有输出，不再重复附加）", () => {
    expect(
      hasFollowedKeepAliveOutput("2026-12-28 14:11:01 [err] \u001b[32m[INFO]\u001b[0m boot"),
    ).toBe(true);
    expect(hasFollowedKeepAliveOutput("2026-12-28 14:11:01 [out] ** Platform: Windows")).toBe(true);
  });

  it("只有启动命令与等待就绪行 → false（保活移交，需接回 keepalive 输出）", () => {
    expect(hasFollowedKeepAliveOutput("2026-12-28 14:39:48 ComfyUI 正在启动中，等待就绪…")).toBe(
      false,
    );
  });
});

describe("composeKeepAliveSupplement（保活输出拼到正文后）", () => {
  it("两段各带彩色段头、空行分隔，并保留文件名标签", () => {
    const out = composeKeepAliveSupplement("启动命令\n", [
      { name: "comfyui-keepalive-x.out.log", text: "banner\n" },
      { name: "comfyui-keepalive-x.err.log", text: "Starting server\n" },
    ]);
    expect(out).toContain(KEEPALIVE_APP_HEADER);
    expect(out).toContain(KEEPALIVE_SUPPLEMENT_HEADER);
    /* 应用段头在 ComfyUI 段头之前，中间空行分隔 */
    expect(out.indexOf(KEEPALIVE_APP_HEADER)).toBeLessThan(
      out.indexOf(KEEPALIVE_SUPPLEMENT_HEADER),
    );
    expect(out).toContain("启动命令");
    expect(out).toContain("[comfyui-keepalive-x.out.log]\nbanner");
    expect(out).toContain("[comfyui-keepalive-x.err.log]\nStarting server");
    /* 段头经 wrapAnsi 着色，面板据此渲染成醒目的带色粗体 */
    expect(KEEPALIVE_APP_HEADER).toBe("\u001b[36;1m━━━ 应用启动日志 · 本应用拉起过程 ━━━\u001b[0m");
    expect(KEEPALIVE_SUPPLEMENT_HEADER).toBe(
      "\u001b[35;1m━━━ ComfyUI 自身输出 · comfyui-keepalive-*.log ━━━\u001b[0m",
    );
  });

  it("无附加片段时原样返回（不套段头，避免扰动普通启动日志）", () => {
    expect(composeKeepAliveSupplement("启动命令\n", [])).toBe("启动命令\n");
  });
});
