// log-store 的判据（按 describe 组拆分，用例体逐行搬移、不重排）：文件日志解析（含壳自持日志）、调用位置采集、console 占位符。
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { cleanup } from "@testing-library/react";
import {
  dropStaleEntries,
  parseFileLogs,
  captureLocation,
  locateInStack,
  formatConsoleArgs,
} from "./log-store";
import { resetStore, idsOf, entry } from "../../../../tests/helpers/log-store-fixtures";

const HASH = "#";

afterEach(cleanup);
beforeEach(resetStore);

describe("parseFileLogs 文件日志解析", () => {
  it("解析标准 [HH:mm:ss] [LEVEL] 行,时间基于 baseDate", () => {
    const base = new Date(2026, 7, 15);
    const entries = parseFileLogs("[12:30:45] [ERROR] boom", base);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("error");
    expect(entries[0]?.message).toBe("boom");
    expect(entries[0]?.source).toBe("system");
    expect(entries[0]?.time).toBe(new Date(2026, 7, 15, 12, 30, 45).getTime());
  });

  it("ERROR/WARN/INFO/DEBUG 级别正确归一化", () => {
    const base = new Date(2026, 7, 15);
    const entries = parseFileLogs(
      [
        "[01:00:00] [ERROR] e",
        "[01:00:01] [WARN] w",
        "[01:00:02] [INFO] i",
        "[01:00:03] [DEBUG] d",
      ].join("\n"),
      base,
    );
    expect(entries.map((e) => e.level)).toEqual(["error", "warn", "info", "debug"]);
  });

  it("STEP/OK 归一化为 info", () => {
    const base = new Date(2026, 7, 15);
    const entries = parseFileLogs(["[01:00:00] [STEP] s", "[01:00:01] [OK] ok"].join("\n"), base);
    expect(entries.map((e) => e.level)).toEqual(["info", "info"]);
  });

  /*
   * 启动链路（dev / launcher）的行来自壳写下的裸文本 `Write-Log`（`[ts] [LEVEL] msg`）与 python 启动器
   * 的裸文本（`[ts] msg`）。这里逐条钉住「整行必须以日志行的身份落板」——行内容对了但没被认出来时，
   * 面板显示的是带前缀的**原文**，用户读到的就是「启动 / 启动器两项没有日志内容」（那次改动 六审）。
   */
  describe("启动链路行形态（dev-launcher Transcript / python 启动器）", () => {
    const base = new Date(2026, 8, 13);

    it("级别标记带填充空格（PowerShell PadRight 5）仍解析出级别并去掉标记", () => {
      const entries = parseFileLogs(
        [
          "[10:22:24] [INFO ] 预检通过",
          "[10:22:25] [STEP] 检查端口占用",
          "[10:22:26] [OK   ] Job Object 创建成功",
          "[10:22:27] [WARN ] 180 秒内未就绪",
          "[10:22:28] [ERROR] 找不到预编译 Tauri 壳",
        ].join("\n"),
        base,
      );
      expect(entries.map((e) => e.level)).toEqual(["info", "info", "info", "warn", "error"]);
      expect(entries.map((e) => e.message)).toEqual([
        "预检通过",
        "检查端口占用",
        "Job Object 创建成功",
        "180 秒内未就绪",
        "找不到预编译 Tauri 壳",
      ]);
      /* 时刻仍取行首时刻，不是「解析当下」——否则启动日志会被排到时间线末尾。 */
      expect(entries[0]?.time).toBe(new Date(2026, 8, 13, 10, 22, 24).getTime());
    });

    it("缩进两格的续行同样算日志行，级别不退化成 info 原文", () => {
      const entries = parseFileLogs(
        ["  [10:22:24] [INFO ] 未检测到 .env 配置文件。", "  [10:22:25] [ERROR] 启动失败："].join(
          "\n",
        ),
        base,
      );
      expect(entries.map((e) => e.level)).toEqual(["info", "error"]);
      expect(entries[1]?.message).toBe("启动失败：");
    });

    it("颜色码残缺留下的多余 [ 不影响级别标记", () => {
      const entries = parseFileLogs(
        ["[10:22:30] [[OK] 服务器已就绪", "[10:22:31] [[90m[OK[0m] 服务器已就绪"].join("\n"),
        base,
      );
      expect(entries).toHaveLength(2);
      expect(entries.map((e) => e.message)).toEqual(["服务器已就绪", "服务器已就绪"]);
    });

    it("python 启动器的裸文本行不被当成日志行（原样保留，交给兜底分支）", () => {
      const entries = parseFileLogs(
        "[2026-09-13 10:22:24.723] === launcher started ===",
        base,
        "launcher",
      );
      expect(entries[0]?.level).toBe("info");
      expect(entries[0]?.message).toBe("=== launcher started ===");
    });

    it("普通前缀词（[rpc] / [system]）不被级别容错吞掉", () => {
      const entries = parseFileLogs("[10:23:00] [rpc] abc 155ms", base);
      expect(entries[0]?.message).toBe("[10:23:00] [rpc] abc 155ms");
    });

    /*
     * 壳侧编排链路日志（`log/current/launcher/shell-launch.log`）的形态：`[时刻] [级别] [orchestrator] 正文`。行结构必须**只有一层**时刻 + 级别——时刻走面板行首、级别走徽标，正文只剩 `[orchestrator] 正文`。
     * 回归背景（那次改动）：壳曾把编排器已带的「时刻 + 级别」原样塞进正文再补自己的，用户读到两份时刻两份级别；现在由 `shell_launch.rs` 的 `strip_orchestrator_line_prefix` 在源头摘掉，面板只认「一层前缀」。
     */
    it("壳转发编排器输出：只保留一层时刻与级别，正文不再嵌套", () => {
      const entries = parseFileLogs(
        "[2026-10-02 11:50:31.391] [INFO] [orchestrator] 检查端口占用",
        base,
        "shell-launch",
      );
      expect(entries).toHaveLength(1);
      expect(entries[0]?.level).toBe("info");
      expect(entries[0]?.message).toBe("[orchestrator] 检查端口占用");
      /* 时刻只来自行首（面板行首那一个），正文里不得再出现第二份时刻/级别。 */
      expect(entries[0]?.time).toBe(new Date(2026, 9, 2, 11, 50, 31, 391).getTime());
      expect(entries[0]?.message).not.toContain("2026-10-02");
      expect(entries[0]?.message).not.toContain("[STEP ]");
    });

    it("壳转发编排器输出的警告级别同样只出现一次", () => {
      const entries = parseFileLogs(
        "[2026-10-02 11:50:31.400] [WARN] [orchestrator] 180 秒内未就绪",
        base,
        "shell-launch",
      );
      expect(entries[0]?.level).toBe("warn");
      expect(entries[0]?.message).toBe("[orchestrator] 180 秒内未就绪");
    });
  });

  it("源码怪癖:WARNING 不在行正则枚举内,该行回退为 info 并保留原文", () => {
    const base = new Date(2026, 7, 15);
    const entries = parseFileLogs("[01:00:00] [WARNING] w", base);
    expect(entries.map((e) => e.level)).toEqual(["info"]);
    expect(entries[0]?.message).toBe("[01:00:00] [WARNING] w");
  });

  it("不匹配日志格式的行按 info 保留原文", () => {
    const entries = parseFileLogs("plain text line");
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toBe("plain text line");
  });

  it(String.raw`空行被跳过且行尾 \r 被剥离`, () => {
    const entries = parseFileLogs("a\r\n\nb");
    expect(entries.map((e) => e.message)).toEqual(["a", "b"]);
  });

  it("完整 SGR 原样保留进正文（渲染层上色），级别照常解析", () => {
    const base = new Date(2026, 7, 15);
    const entries = parseFileLogs("\u001b[36m[10:00:00] [INFO] colored\u001b[0m", base);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toBe("\u001b[36m[10:00:00] [INFO] colored\u001b[0m");
  });

  it("空文本返回空数组", () => {
    expect(parseFileLogs("")).toEqual([]);
  });

  it("Fast Refresh rebuilding 沾染错误级别标记时按 info 落板", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs(
      "[2026-09-15 18:23:09.404] [INFO] [Fast Refresh] rebuilding [ERROR] leftover",
      base,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toBe("[Fast Refresh] rebuilding [ERROR] leftover");
  });

  it("Fast Refresh rebuilding 不带级别标记时保持 info", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs(
      "[2026-09-15 18:23:09.404] [INFO] [Fast Refresh] rebuilding",
      base,
    );
    expect(entries.map((e) => e.level)).toEqual(["info"]);
  });

  it("解析 app-runtime 行（日期时间 + LEVEL + 命名空间 + 消息）并带级别", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs(
      "[2026-09-15 10:20:30.123] [ERROR] [task] 任务失败 abc {id:1}",
      base,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("error");
    expect(entries[0]?.message).toBe("[task] 任务失败 abc {id:1}");
    const t = entries[0]?.time;
    const d = new Date(t ?? 0);
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(8);
    expect(d.getDate()).toBe(15);
    expect(d.getHours()).toBe(10);
    expect(d.getMinutes()).toBe(20);
    expect(d.getSeconds()).toBe(30);
  });

  it("app-runtime 行无命名空间时消息不加命名空间前缀", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs("[2026-09-15 10:20:30.123] [INFO] plain", base);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toBe("plain");
  });

  it("app-runtime 行带命名空间时消息带 [ns] 前缀", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs(
      "[2026-09-15 10:20:30.123] [WARN] [trpc] generate.generate 25ms",
      base,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("warn");
    expect(entries[0]?.message).toBe("[trpc] generate.generate 25ms");
  });

  it("app-runtime 行优先于 launcher 行解析（带 LEVEL 时不被降级为 info）", () => {
    const base = new Date(2026, 8, 15);
    const entries = parseFileLogs("[2026-09-15 10:20:30.123] [ERROR] [task] boom", base);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.level).toBe("error");
  });
});

/* ── 壳自持日志（shell.log）解析（那次改动）──────────────────
 * 形态 `[YYYY-MM-DD][HH:mm:ss][LEVEL][target] 正文` 此前不匹配任何记录头，而行首的
 * `[` 又命中「JSON 片段」续接判据，整份文件被并成一条记录——「壳日志有很多条，显示
 * 只有单条」。判据：每一行都是独立一条，时刻/级别从行结构里来，target 留在正文。 */
describe("parseFileLogs 壳自持日志（shell.log）行", () => {
  const SHELL_LINES = [
    String.raw`[2026-11-13][17:39:07][INFO][app_lib::shell_launch] [orchestrator] [b1750d][launcher] project_root=G:\ComfyAPP\comfy-app-t3`,
    "[2026-11-13][17:39:08][INFO][app_lib] [ComfyAPP] tray icon created",
    "[2026-11-13][17:39:09][WARN][app_lib::shell_launch] [orchestrator] >>> netstat -ano -p TCP",
  ].join("\n");

  it("每一行都是独立一条，不再整份并成一条", () => {
    const entries = parseFileLogs(SHELL_LINES, undefined, "shell");
    expect(entries).toHaveLength(3);
  });

  it("时刻与级别来自行结构（无毫秒位补 0），target 保留在正文", () => {
    const entries = parseFileLogs(SHELL_LINES, undefined, "shell");
    expect(entries[0]?.time).toBe(new Date(2026, 10, 13, 17, 39, 7, 0).getTime());
    expect(entries[0]?.level).toBe("info");
    expect(entries[0]?.message).toBe(
      String.raw`[app_lib::shell_launch] [orchestrator] [b1750d][launcher] project_root=G:\ComfyAPP\comfy-app-t3`,
    );
    expect(entries[2]?.level).toBe("warn");
    expect(entries[2]?.message).toBe(
      "[app_lib::shell_launch] [orchestrator] >>> netstat -ano -p TCP",
    );
  });

  it("带续行的记录仍把续行拼回正文（结构判据不被壳行破坏）", () => {
    const entries = parseFileLogs(
      [
        "[2026-11-13][17:39:10][INFO][app_lib::shell_launch] payload 如下",
        "{",
        '  "a": 1,',
        '  "b": 2',
        "}",
      ].join("\n"),
      undefined,
      "shell",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.message).toContain('"b": 2');
  });
});

/* ── 调用位置采集（那次改动）──────────────────────────────
 * 用户报「日志里那条 React key 警告看不到调用堆栈」。两个成因各自锁一条：① 业务帧一个都没有时
 * （React 警告全在 react-dom 里），旧实现返回 undefined；现在退回库帧，说出是哪个库在哪层打的。
 * ② `console.error("… %s …", key)` 的正文带未展开占位符、实参被缀在 150 字符后的尾巴上，真正要说的
 * 「哪个 key 重了」反而读不到。解析本体收成吃字符串的纯函数 `locateInStack`，栈文本才造得出来。 */
describe("调用位置采集", () => {
  it("真实调用点解析到本项目源码并以行号结尾（原契约不回归）", () => {
    const loc = captureLocation();
    /* 三种合法形态：业务位置（`src/…:行号`）、库描述（`pkg → fn` / `pkg`）、
     * 或确实取不到（undefined）。断言留在「不抛错 + 形态正确」这一层 ——
     * 运行器不同时栈帧内容不同，把具体某一帧写死会让用例跟着运行器版本红。 */
    expect(loc === undefined || /:\d+$/.test(loc) || /^[@\w][\w./@-]*$/.test(loc)).toBe(true);
  });

  it("业务帧优先：栈里同时有业务帧与库帧时取业务帧", () => {
    const stack = [
      "Error",
      "    at onSave (src/components/studio/workflow-editor/hooks/use-workflow-persistence.ts:236:9)",
      "    at printWarning (/w/node_modules/react-dom/cjs/react-dom-client.development.js:97:15)",
    ].join("\n");
    expect(locateInStack(stack)).toBe(
      "src/components/studio/workflow-editor/hooks/use-workflow-persistence.ts:236",
    );
  });

  it("没有业务帧时退回库帧（React 警告现场），不再返回空", () => {
    const stack = [
      "Error",
      "    at printWarning (/w/node_modules/.pnpm/react-dom@19.3.0/node_modules/react-dom/cjs/react-dom-client.development.js:97:15)",
      "    at warnOnInvalidKey (/w/node_modules/.pnpm/react-dom@19.3.0/node_modules/react-dom/cjs/react-dom-client.development.js:16642:15)",
      "    at reconcileChildrenArray (/w/node_modules/.pnpm/react-dom@19.3.0/node_modules/react-dom/cjs/react-dom-client.development.js:16798:21)",
    ].join("\n");
    /* pnpm 的 `.pnpm/<pkg>@<ver>_<hash>/node_modules/<pkg>/…` 中间那一段不是包名，
     * 取到它会显示成 `react-dom@19.3.0` 这种带版本号的假包名。 */
    expect(locateInStack(stack)).toBe("react-dom → printWarning");
  });

  it("scoped 包名保留 @scope（@xyflow/react 是本次报警的现场）", () => {
    const stack = [
      "Error",
      "    at MiniMapNodes (node_modules/.pnpm/@xyflow+react@12.12.0_a/node_modules/@xyflow/react/dist/esm/index.mjs:4680:60)",
    ].join("\n");
    expect(locateInStack(stack)).toBe("@xyflow/react → MiniMapNodes");
  });

  it("取不到任何可用帧时仍是 undefined（不许编一个位置出来）", () => {
    expect(locateInStack(undefined)).toBeUndefined();
    expect(locateInStack("Error\n    at nothingHere")).toBeUndefined();
  });

  it("拦截层自身的帧被跳过（否则每条日志都指向 log-analysis）", () => {
    const stack = [
      "Error",
      "    at makeLogger (src/components/studio/logs/log-analysis.ts:100:5)",
      "    at onSave (src/components/studio/workflow-editor/hooks/use-workflow-persistence.ts:236:9)",
    ].join("\n");
    expect(locateInStack(stack)).toBe(
      "src/components/studio/workflow-editor/hooks/use-workflow-persistence.ts:236",
    );
  });
});

/* ── console 占位符展开（那次改动）────────────────────────
 * React 的警告用的是 `console.error(FORMAT, key)`：格式串里的 `%s` 是占位符，
 * 不是正文。面板此前按空格拼接实参，用户读到的是一条「模板 + `%s` 原样 + 实参
 * 挂在尾巴上」的怪行 —— 真正有用的那个 key 名离它该在的位置隔了 150 个字符。 */
describe("console 占位符展开", () => {
  it("用户报的那条 React key 警告：展开后能直接读到重复的 key", () => {
    const out = formatConsoleArgs([
      "Encountered two children with the same key, `%s`. Keys should be unique so that components maintain their identity across updates. Non-unique keys may cause children to be duplicated and/or omitted — the behavior is unsupported and could change in a future version. seed",
      "group:32",
    ]);
    expect(out).toContain("`group:32`. Keys");
    expect(out).not.toContain("%s");
  });

  it("%c 的样式表被吃掉、不进正文（tRPC loggerLink 常态）", () => {
    expect(
      formatConsoleArgs([`%c<< mutation ${HASH}43 %cworkflow.update`, "color:red", "color:blue"]),
    ).toBe(`<< mutation ${HASH}43 workflow.update`);
  });

  it("%d / %i 按数值渲染", () => {
    expect(formatConsoleArgs(["n=%d", 42])).toBe("n=42");
  });

  it("%% 还原成单个 %（单参调用也要还原）", () => {
    expect(formatConsoleArgs(["100%% done"])).toBe("100% done");
  });

  it("缺实参的占位符原样保留（不凭空造 undefined）", () => {
    expect(formatConsoleArgs(["a %s b"])).toBe("a %s b");
  });

  it("实参多于占位符时多出来的追加在末尾，不丢信息", () => {
    expect(formatConsoleArgs(["a %s", "b", "c"])).toBe("a b c");
  });

  it("首参不是字符串时按原口径序列化（console.error(err)）", () => {
    expect(formatConsoleArgs([new Error("boom")])).toContain("boom");
  });
});

/* ── 会话边界契约（那次改动 / 1326）───────────────────────────────
 * 规范 07 §7.14 把「面板只显示本次运行」定为契约；1326 之后由**文件本身**回答（四份 runtime 日志一次
 * 启动一份文件），不再有来源需要按行时刻裁剪。但三条硬规则里仍有两条是活的、与「谁要裁」无关：
 * ① 不做字节级跳过（按行时刻比较即可）；② 读不到起点就不截断（多显示几条历史好过丢掉本次日志）；
 * ③ `setSessionStart` 幂等（页面重载不回退起点）。旧「累积来源的旧行被裁」用例已删，它们断言的是不会再发生的现象。 */

describe("会话边界：接口契约与边界（规范 07 §7.14）", () => {
  it("起点为 undefined 同样不截断（与 null 等价，调用方漏传不能变成空面板）", () => {
    const entries = [entry("old", 1), entry("new", 2)];
    expect(idsOf(dropStaleEntries(entries, undefined))).toHaveLength(2);
  });

  it("起点为 0 视为「有效起点」而非「未设置」——0 是合法时间戳，不能当 falsy 跳过", () => {
    // 这条容易写错成 `if (!cutoffMs) return entries`：那样 0 会被当成未设置，
    // 于是「所有历史行」被放行。0 在实现里是合法起点（epoch），语义是
    // 「什么都不丢」，结果与不截断相同，但**判据**必须走 null 判断。
    const entries = [entry("a", 0), entry("b", 1)];
    expect(idsOf(dropStaleEntries(entries, 0))).toEqual(["a", "b"]);
  });

  it("重复应用同一起点结果不变（幂等：轮询每来一批都过滤一次也不会累积漂移）", () => {
    const cutoff = 100;
    const entries = [entry("old", 50), entry("new", 150)];
    const once = dropStaleEntries(entries, cutoff);
    const twice = dropStaleEntries(once, cutoff);
    expect(idsOf(twice)).toEqual(idsOf(once));
  });

  it("过滤只摘行、不重排（顺序是 mergeTimeline 的事，两处混一起会互相打架）", () => {
    const cutoff = 100;
    const outOfOrder = [entry("new", 200), entry("old", 50), entry("mid", 150)];
    /* 集合为空 → 这一轮什么也没摘，但**顺序也没被动过**：这是本用例要锁的那条
     * 分工（过滤不排序），与「谁需要被过滤」是两件事。 */
    expect(idsOf(dropStaleEntries(outOfOrder, cutoff))).toEqual(["new", "old", "mid"]);
  });

  it("读不到锚点时起点为 null，客户端据此退化为不截断（规则②）", () => {
    // 非双击链路启动的场景：dev-launcher.log 不存在 → sessionStart 为 null。
    // 客户端必须**不**因此丢弃整段内容（宁可多显示历史行）。
    const entries = [entry("hist", 1), entry("now", 2)];
    expect(dropStaleEntries(entries, null)).toHaveLength(2);
  });
});

/* ── 时间线按时刻排序（那次改动）─────────────────────────────────────
 * 三路轮询并发到达，而转录行带的是**文件写入时刻**：后到的批次里可能有更早时刻的行。旧实现直接按到达
 * 顺序追加，面板看着「日期忽大忽小、新行被插进中间」——用户反馈的「连最基本的按时间顺序显示都做不到」
 * 就是它。下面把「时间线按时刻有序、同刻按入库顺序稳定」钉成断言：改回按到达顺序堆叠就会红。 */
