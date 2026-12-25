/**
 * 回归护栏（ISSUE #784「只启动一个 exe」）：Python 启动器移除后双击 app.exe 是唯一入口，壳自定运行模式。
 * 契约（均做过反向验证）：① 认亲靠 `COMFYAPP_SHELL_OWNED` 而非形态，误认即误杀；② 起前清遗留编排器；
 * ③ 回收转发 `scripts/reap-process.mjs`（POSIX 自写 taskkill 只杀 leader，硬规则 3）；④ 模式只在 release；⑤ 失败写 `run/launch-status.json`。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** 剥掉注释：注释里解释「为什么不是那种写法」不该被判据当成实现。 */
function stripComments(source: string, lineComments = true): string {
  const noBlock = source
    .replaceAll(/\/\*[\s\S]*?\*\//g, "")
    .replaceAll(/^\s*<!--[\s\S]*?-->/gm, "");
  return lineComments ? noBlock.replaceAll(/^[ \t]*\/\/.*$/gm, "") : noBlock;
}

/**
 * 取 `marker` 起、到下一个顶格 `}` 为止的函数体。顺序判据须落在同一可数范围：
 * 整份文件比会命中别处的同名调用。收尾找不到就当场红（ISSUE #2660 批 5）——旧写法
 * `return end > 0 ? rest.slice(0, end) : rest;` 把「找不到本函数收尾」静默换成「到文件尾」。
 */
function fnBody(source: string, marker: string): string {
  const start = source.indexOf(marker);
  expect(start, `找不到 ${marker}`).toBeGreaterThan(-1);
  const rest = source.slice(start);
  const end = rest.indexOf("\n}\n");
  expect(
    end,
    `${marker} 之内找不到顶格收尾 —— 以前这里返回"剩下的整段"，` +
      "顺序与反向断言会在一个远比该函数宽的区间上判，而读数与真绿相同",
  ).toBeGreaterThan(0);
  return rest.slice(0, end);
}

/**
 * 取「起点标记 → 终点标记」那段，两个标记都必须看得见（终点从起点之后找，堵住「B 在 A 前」）。
 * 旧写法 `source.slice(source.indexOf(A), source.indexOf(B))`：函数改名后 indexOf 返回 -1，区间变空或反向，
 * 反向断言恒真，红话只说「没找到 X」而指不到「标记没了」这个真因。
 */
function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  expect(start, `找不到起点标记 ${startMarker}`).toBeGreaterThan(-1);
  const end = source.indexOf(endMarker, start + startMarker.length);
  expect(
    end,
    `在 ${startMarker} 之后找不到终点标记 ${endMarker} —— 区间要么空掉、要么放宽成` +
      "「这一位之后的全部」，两种都让落在它上面的断言不再判它声称的那一段",
  ).toBeGreaterThan(start);
  return source.slice(start, end);
}

/** 固定长度窗口（原先写的是 `slice(i, i + span)`）：起点必须先验在场，否则窗口是最后一个字符。 */
function windowOf(source: string, marker: string, span: number): string {
  const start = source.indexOf(marker);
  expect(start, `找不到 ${marker} —— slice(-1, 399) 给出的是一个字符`).toBeGreaterThan(-1);
  return source.slice(start, start + span);
}

/**
 * 从起点标记到文件尾那段，但起点必须先验在场（只给确实要看整段尾部的两处用）。
 * 少了 `expect(start…)` 时 `slice(-1)` 只剩最后一个字符，`toContain` 红成「没找到 X」，
 * 指不到「标记改名了」这个真因。
 */
function since(source: string, marker: string): string {
  const start = source.indexOf(marker);
  expect(start, `找不到起点标记 ${marker}`).toBeGreaterThan(-1);
  return source.slice(start);
}

describe("壳自编排：认亲判据", () => {
  it("壳侧认亲只看 COMFYAPP_SHELL_OWNED（不看「有没有 dev server」这类形态）", () => {
    const source = stripComments(read("src-tauri/src/shell_launch.rs"));
    // 判据本体：环境里必须恰好等于 "1"。
    expect(source).toContain("COMFYAPP_SHELL_OWNED");
    expect(source).toMatch(/pub const OWNED_ENV: &str = "COMFYAPP_SHELL_OWNED"/);
    expect(source).toMatch(/pub fn is_own\(/);
    // 认亲**不能**退化成按名字 / 路径 / 端口猜：那三条都只能说明「有个编排在跑」，
    // 认不出是谁起的，而这里紧跟着的动作是「复用它」或「回收它」。
    /* 范围收成"那一个函数体"：原先是 `source.slice(source.indexOf(…))`，也就是**到文件尾**
     * —— 当场读数：那一段 15395 字符（剥完注释的 `shell_launch.rs` 从该函数起的全部）。
     * 今天它没红是因为后面确实不含那几个名字，但那是"顺带没撞上"，不是判据设计。 */
    const findFn = fnBody(source, "pub fn find_owned_orchestrator");
    expect(findFn.length, "函数体为空").toBeGreaterThan(0);
    expect(findFn).toContain("process_env_is_owned");
    expect(findFn).not.toMatch(/CommandLine|tasklist|wmic/i);
  });

  it("标记由壳写进编排器环境，常量只定义一次", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toContain('.env(OWNED_ENV, "1")');
    // 常量只许有一处定义 + 一处使用（写进编排器环境）——两边各写一个字面量
    // 就又是一处会静默漂移的判据（一边改成 SHELL_OWNED=yes，另一边永远认不出）。
    expect(rust.match(/"COMFYAPP_SHELL_OWNED"/g)?.length).toBe(1);
  });

  it("Python 启动器已整体移除（唯一入口是 app.exe）", () => {
    expect(fs.existsSync(path.join(ROOT, "scripts", "start_tauri_launcher.py"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "tools", "start-tauri.spec"))).toBe(false);
    for (const rel of [
      "tools/build/build-launcher.ps1",
      "tools/build/build-launcher-dev.ps1",
      "tools/build/build-launcher-standalone.ps1",
      "tools/scripts/build-launcher.ps1",
    ]) {
      expect(fs.existsSync(path.join(ROOT, rel)), `${rel} 应已删除`).toBe(false);
    }
    // 唯一的双击入口（.ps1 壳层）指向那个 exe 本身，不再指向第二层启动器。
    const entry = read("tools/start/start-tauri.ps1");
    expect(entry).toContain("src-tauri");
    expect(entry).toContain("app.exe");
  });
});

describe("壳自编排：两个入口不许同时起两份编排", () => {
  it("起第二份之前先回收上一次遗留的编排器（不再有「命中就跳过」的捷径）", () => {
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    // 编排步骤体在命名函数里（Rust 侧函数长度阈值 120 行，见规范 §12.13），
    // 调用点必须仍是安装期的一条：`if parts.self_launch { … }`。#4416 起残留
    // 回收是同步重活，挪到后台线程执行（不阻塞事件循环线程上的启动页 IPC）。
    expect(lib).toMatch(/if parts\.self_launch \{/);
    expect(lib).toMatch(
      /std::thread::spawn\(move \|\| start_self_orchestration\(&handle, &project_root\)\)/,
    );
    const branch = sliceBetween(lib, "fn start_self_orchestration(", "fn start_own_orchestrator(");
    // 判据是环境块标记（不是「有没有 dev server」），命中即回收：
    // 「别人已经在编排」这条路在双击形态下不存在（编排器只可能是壳自己起的），
    // 残留只可能是壳被强杀留下的孤儿 —— 留着它会占着端口，表现为双击没反应。
    // 认亲是双判据（#3851）：「是某个壳起的」+「是**本检出**的壳起的」——
    // 多检出并行时只看前者会把别家正在跑的编排器当成残留误杀整树。
    expect(branch).toContain("shell_launch::find_owned_orchestrator(project_root)");
    const shell = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(shell).toContain("process_env_is_owned(pid, project_root)");
    expect(shell).toContain("PROJECT_ROOT_ENV}={project_root}");
    expect(branch).toContain("shell_launch::reap_pid(");
    expect(branch).toContain("shell_launch::REAPER_BUDGET");
    expect(branch).toContain("start_own_orchestrator(app, project_root)");
    // 命中残留要说清「先回收再启动」，别让它看起来像一次正常启动。
    expect(branch).toContain("先回收它再启动本次编排");
  });

  it("自编排只在 release、且在没人替壳做过编排决策时生效（debug 归 pnpm tauri dev 管）", () => {
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    const decl = windowOf(lib, "let self_launch =", 400);
    expect(decl).toContain("cfg!(not(debug_assertions))");
    // 判据是 COMFYAPP_PROJECT_ROOT 缺席（= 没人给壳指路，是用户双击了 exe 本身）。
    // 用它而不是 COMFYAPP_LAUNCH_MODE：后者现在由壳自己写，判据会随写入顺序漂。
    expect(decl).toContain('std::env::var("COMFYAPP_PROJECT_ROOT").is_err()');
    // 「推出来的根非空」——变量名从 project_root 改成 resolved_root 是因为
    // 它现在在 run() 最开头就算好（回填给单实例/端口推导用），与 collect()
    // 里那份是同一个值。
    expect(decl).toContain("!resolved_root.is_empty()");
  });

  it("运行模式由壳自己按「编排器在不在」决定，且只在 release 写", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn ensure_launch_mode\(project_root: &str\)/);
    expect(rust).toContain("orchestrator_script(project_root).is_some()");
    expect(rust).toContain("COMFYAPP_LAUNCH_MODE");
    expect(rust).toMatch(/#\[cfg\(not\(debug_assertions\)\)\]\s*pub fn ensure_launch_mode/);
    // debug 下必须是**不写**的空实现（写了就与 `pnpm tauri dev` 的 dev server 抢同一个
    // 端口）。返回值形态可以变（调用方要按形态说话），判据不变：不许 set_var。
    const debugImplAt = rust.indexOf("#[cfg(debug_assertions)]\npub fn ensure_launch_mode");
    expect(debugImplAt, "debug 形态下的空实现不见了").toBeGreaterThan(-1);
    const debugImpl = rust.slice(debugImplAt, debugImplAt + 260);
    expect(debugImpl).not.toContain("set_var");
    expect(debugImpl).not.toContain("orchestrator_script");
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    expect(lib).toContain("shell_launch::ensure_launch_mode(project_root)");
  });

  it("起不来写启动页可见的出口（原先由 Python 启动器的弹窗承担）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn mark_launch_failed\(project_root: &str, message: &str\)/);
    expect(rust).toContain("launch-status.json");
    expect(rust).toContain('"phase": "error"');
    // progress 必须是 0：启动页把 100% 画成「✓」，一次失败会看起来像「成功但没打开」。
    expect(rust).toMatch(/"progress": 0,/);
    // 写失败只记 WARN：失败出口本身不该再产生一个失败。
    expect(rust).toContain("create_dir_all");
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    expect(lib).toMatch(/shell_launch::mark_launch_failed\([\s\S]{0,200}pnpm install/);
  });
});

describe("壳自编排：启动期的可见性（ISSUE #784 手验反馈）", () => {
  const splash = () => read("src-tauri/splash-assets/index.html");

  it("壳的常驻快照不许让进度条倒退（0% 是「还没有权威进度」，不是「回到起点」）", () => {
    const page = splash();
    // 快照轮必须被标记出来，updateUI 才会拿 maxProgress 兜底。
    expect(page).toContain("updateFromShellFallback");
    expect(page).toMatch(/updateFromShellFallback && !error\) raw = Math\.max\(raw, maxProgress\)/);
    // 标记必须**每轮都重算**：编排器写自己的状态之后就再也不该走这条兜底
    //（否则它的 20% 也会被抬到上一次的 30%）。
    const marks = page.match(/updateFromShellFallback =/g) ?? [];
    expect(marks.length).toBeGreaterThanOrEqual(3);
  });

  it("启动失败必须在启动页上看得见（状态里 error / shellLaunchFailed 都要认）", () => {
    const page = splash();
    // 壳识别出自编排走不通时写的标记：明细只在那份状态里，不带出来用户只能干等。
    expect(page).toContain("shellLaunchFailed");
    expect(page).toContain("failureDiagnostics");
    // 「再等等」不是失败态的出路：面板要自己打开。
    expect(page).toMatch(/status\.error \|\| status\.shellLaunchFailed/);
    // 有失败态时面板给的是失败诊断（含壳写下的路径），而不是「日志还没写入」。
    expect(page).toMatch(/failureDiagnostics\(status\)/);
  });

  it("应用地址每轮向壳重取，不在第一轮锁死（standalone 的端口是现挑的）", () => {
    const page = splash();
    const tickBody = sliceBetween(page, "async function tick()", "setInterval(tick");
    // 一次性锁存（`if (!appUrl) appUrl = await resolveAppUrl()` 当轮定终身）在
    // standalone 下必坏：sidecar 听的是 pick_free_port 挑出来的空闲端口，而它写进
    // 壳状态的时机**晚于**首帧轮询 —— 页面于是永远探测一个没人听的端口，
    // 表现是服务早就 200 了而启动页停在 0%（ISSUE #1216 实测的第七层）。
    /* 引号形态不参与判定（ISSUE #6706 实测）：这一句写在 `splash-assets/index.html`
     * 的内联脚本里，`oxfmt` 把那里的单引号统一成双引号之后，写死 `invoke('get_app_url')`
     * 的断言就只判「排版是不是我记忆里那一种」，不再判「每轮向壳重取」这件事本身。 */
    expect(tickBody).toMatch(/invoke\(["']get_app_url["']\)/);
    expect(tickBody).toMatch(/if \(shellUrl\) appUrl = shellUrl/);
    // 兜底链（launch-status.json / 写死的 3000）只在壳答不上来时才走，
    // 且仍然只走一次——它给不出权威地址，每轮问只会多刷 get_launch_status。
    expect(tickBody).toMatch(/else if \(!appUrl\) appUrl = await resolveAppUrl\(\)/);
  });

  it("快照自己也带诊断出口（编排器顶掉它之前，现场已经在磁盘上）", () => {
    const page = splash();
    // 编排器写的 launch-status.json 不带 diagnostics，一写就把壳的快照整份顶掉；
    // 空面板这段窗口期只能靠快照里那几条路径（页面不自己拼路径）。
    expect(page).toContain("diag.launchLog");
    expect(page).toContain("diag.statusFile");
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn write_idle_status\(/);
    expect(rust).toContain('"diagnostics"');
    expect(rust).toContain("startup_report_json");
  });

  it("会话标记自己说清「它是什么、壳做了什么、接下来是谁」（ISSUE #1364）", () => {
    // 用户原话：「启动器日志中有很多 `=== 启动会话开始（shell_pid: 143660）`，
    // 只能看到启动了会话，启动会话是做什么的没有体现出来」。这一行是双击之后
    // **第一眼看得到、也往往唯一看得到**的那条现场 —— 它得自己把事情说完。
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn session_start_marker\(/);
    const body = fnBody(rust, "pub fn session_start_marker(");
    /* 软断言：三个词是各自独立的判据，缺哪个一次就能看全（§11.18）。 */
    for (const phrase of ["会话边界", "壳已接手", "编排器"]) {
      expect.soft(body, `标记里应说清「${phrase}」：${body}`).toContain(phrase);
    }
    // 前缀是面板裁剪历史日志的判据，一个字都不能改。
    expect(rust).toMatch(/pub const SESSION_START_MARKER: &str = "=== 启动会话开始"/);
    // 标记是单行：多行会让「按前缀裁剪」把紧跟其后的第一段真实日志一起裁掉。
    expect(body).not.toMatch(/\\n/);
    // `log_session_start` 必须走这个唯一出口，不许各写一份拼接。
    const startFn = fnBody(rust, "pub fn log_session_start(");
    expect(startFn).toContain("session_marker_line(");
    expect(startFn).not.toMatch(/format!\(\s*"\{SESSION_START_MARKER\}/);
  });

  it("三份标记共用同一个时刻（否则面板去重不掉，用户看到「有很多条」）", () => {
    // 壳把同一个标记写进 shell-launch.log / shell.log / dev-launcher-stderr.log，
    // 面板把三路合进同一条时间线、按「时刻 + 级别 + 正文」去重。原先两个裸行文件
    // 写下的标记**不带时间戳**，面板只好各盖一个「解析此刻」→ 同一行读成三条
    // （ISSUE #1364 的「有很多」就是这么来的）。
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    // 时刻要由调用方给、并且**只取一次**：函数内各取一次就等于三个时刻。
    expect(rust).toMatch(/pub fn session_marker_line\(pid: u32, stamp: &str\)/);
    // 取整个函数体（含内层 for 循环）：`fnBody` 在第一个内部 `}` 就停，这里要
    // 覆盖到三处写入，所以按「下一个顶格 `fn ` / `///`」切。
    const startAt = rust.indexOf("pub fn log_session_start(");
    expect(startAt, "找不到 log_session_start").toBeGreaterThan(-1);
    const rest = rust.slice(startAt);
    const nextItem = rest.slice(1).search(/\n(?:pub fn |fn |\/\/\/ )/);
    /* 原先这里是 `nextItem > 0 ? … : rest` —— 找不到下一个条目就静默换成"到文件尾"。
     * 而这条判据数的是**本函数里** `local_timestamp()` 出现几次：区间一旦放宽到尾部，
     * 后面任何函数里的第二次取时刻都不算，正好把要防的东西放过。 */
    expect(
      nextItem,
      "log_session_start 之后找不到下一个条目边界（顶格 `fn` / `///`）—— " +
        "区间会放宽到文件尾，「时刻只许取一次」就只判到这一段之后什么都没有",
    ).toBeGreaterThan(0);
    const startFn = rest.slice(0, nextItem + 1);
    // `local_timestamp()` 在 `log_session_start` 里**只许出现一次**：写三次就是
    // 三个时刻（即便同一毫秒，判据也不再是「共用」而是「碰巧相同」）。
    const stamps = startFn.match(/local_timestamp\(\)/g) ?? [];
    expect(stamps.length, `时刻只能取一次：${startFn}`).toBe(1);
    // 三份写的是**同一个变量**，不许各自 format! 一遍。
    for (const write of ["launch_log_path", "stderr_log", "shell_log"]) {
      expect.soft(startFn, `${write} 的写入点没在函数里`).toContain(write);
    }
    // 三份文件的写入点都在这个函数里（`shell-launch.log` 一次 + 两文件 for 循环一次），
    // 且两处写的都是**同一个** `stamped` 变量 —— 各自 format! 一遍就是三个时刻。
    const appends = startFn.match(/append_line\(/g) ?? [];
    expect(appends.length, `写入点都在这里：${startFn}`).toBeGreaterThanOrEqual(2);
    const stamped = startFn.match(/\{stamped\}/g) ?? [];
    expect(stamped.length, `每处都写 stamped 而不是各拼一次：${startFn}`).toBe(appends.length);
  });

  it("读不到日志时把壳写下的启动报告一并给出（报告是那一刻唯一的现场）", () => {
    const rust = stripComments(read("src-tauri/src/lib.rs"));
    // 三个路径全空 → 只回「暂无日志」等于让用户去贴截图；报告里有项目根、
    // 编排脚本是否找到、端口与各日志路径，用户贴这一屏就等于把现场带出来。
    expect(rust).toContain("startup_report_section");
    // 兜底在 collect_launch_log（同步主体，#4335 起由命令层挪阻塞线程池）：
    // 报告 + 指引必须同屏给出。
    expect(rust).toMatch(/report[\s\S]{0,200}no_log_guidance\(root\)/);
  });
});

describe("壳自编排：回收链", () => {
  it("壳退出时回收自己起的编排器整棵树（转发给 reap-process.mjs）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn reap\(project_root: &str, deadline: std::time::Instant\)/);
    // 两道机制：插件的 kill()（跨平台）+ 统一回收（不漏 node 下面那几层）。
    expect(rust).toContain("child.kill()");
    expect(rust).toContain("reap-process.mjs");
    // **不许在 Rust 里重写平台分支**：POSIX 上 taskkill 等于什么都不做，
    // 而单杀 leader 会留下 pnpm / next / turbopack worker（硬规则 3）。
    expect(rust).not.toMatch(/Command::new\("taskkill"\)/);
    expect(rust).not.toMatch(/taskkill \/PID/);
  });

  it("壳退出路径只给「自己起的」编排器补刀", () => {
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    const onExit = since(lib, "tauri::RunEvent::Exit =>");
    expect(onExit).toContain("shell_launch::is_owning()");
    expect(onExit).toContain("shell_launch::reap(&root, exit_deadline)");
  });

  // 会话锚点只有编排器自己会在 `clearSession()` 里清，而壳收它是 `Child.kill()`
  // （Windows 上是 `TerminateProcess`）—— 它收不到信号、没有清理机会。不补这一步，
  // 现场就是**每次正常关窗后的下一次启动都刷一条**「回收上一次运行遗留的进程树：
  // PID …」，而那些 PID 早已被插件 kill / Job Object 收干净（回收是空转）。
  it("壳收走编排器后清掉会话锚点（否则每次启动都刷「回收遗留进程树」）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    const reap = sliceBetween(
      rust,
      "pub fn reap(project_root: &str, deadline: std::time::Instant)",
      "pub fn reap_pid(",
    );
    // 回收换序（#3857）：先派发 reaper（taskkill 目标在进程活着时不存在 PID
    // 复用），插件 kill 多半落在已被收走的进程上（无害 no-op）。两道任一落地
    // 都要清锚点 —— 它在 spawn_reaper 之后无条件执行。
    expect(reap).toMatch(
      /spawn_reaper\(project_root, pid, deadline\)[\s\S]{0,400}clear_session_anchor\(project_root\)/,
    );
    expect(rust).toContain("pub fn clear_session_anchor(");
    // 路径与 Node 侧同源（唯一实现是 `scripts/dev-launcher-session.mjs`）：
    // 名字漂开 = 壳清了个不存在的文件，锚点照留、噪声照旧。
    const node = stripComments(read("scripts/dev-launcher-session.mjs"));
    for (const name of ["launcher-session.json", "launcher-heartbeat.txt"]) {
      expect(rust).toContain(name);
      expect(node).toContain(name);
    }
  });

  it("按 PID 回收上一次的残留也走同一处平台判据", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    const fn = sliceBetween(rust, "pub fn reap_pid(", "pub fn ensure_launch_mode(");
    // 不许在壳里另写一套 taskkill / 单杀 leader（硬规则 3）：转交统一回收。
    expect(fn).toContain("spawn_reaper(");
    expect(fn).not.toMatch(/taskkill|Command::new\("kill"\)/);
    // 自残保护：不回收自己（壳自己也在进程表里）。
    expect(fn).toContain("std::process::id()");
  });

  it("reap-process.mjs 支持 --detach（正在退出的宿主等不起 wait）", () => {
    const source = stripComments(read("scripts/reap-process.mjs"));
    expect(source).toContain('"--detach"');
    expect(source).toContain("wait: !detach");
    // 与壳侧的调用形态必须一致：壳只传 `--force` 与 `--detach`，不再自己拼命令。
    // 两个回收调用点共用 `reap_command`（硬规则 3 成文例外，规范 §3.5），编排器那一路
    // 经 `extra_args` 带上 `--detach`。
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/&\["--detach"\]/);
  });

  it("壳自编排时给编排器挂 KILL_ON_JOB_CLOSE job（崩溃/硬杀也不留孤儿）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toContain("attach_kill_on_close_job");
    expect(rust).toContain("JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE");
    // 非 Windows 上必须有空实现，否则调用点要按平台分叉（判据只收一处，§9.2）。
    expect(rust).toMatch(/#\[cfg\(not\(windows\)\)\]\s*pub fn attach_kill_on_close_job\(\) \{\}/);
    // Cargo feature 也必须真的开：漏了它整个 crate 编译不过（且报错与业务无关）。
    const cargo = read("src-tauri/Cargo.toml");
    for (const feature of [
      "Win32_System_JobObjects",
      "Win32_System_Diagnostics_ToolHelp",
      "Win32_System_Diagnostics_Debug",
    ]) {
      expect(cargo).toContain(feature);
    }
  });

  it("standalone sidecar 这棵树也挂 KILL_ON_JOB_CLOSE job（#4165：壳被硬杀时内嵌 server 不成孤儿）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toContain("pub fn attach_sidecar_kill_on_close_job");
    expect(rust).toContain("static SIDECAR_JOB_HANDLE");
    // 与编排器同构：非 Windows 留空实现，调用点不分叉（判据只收一处，§9.2）。
    // （cfg 与 fn 之间允许夹 #[allow(dead_code)]：调用点随 spawn_sidecar 只在 release 编译。）
    expect(rust).toMatch(
      /#\[cfg\(not\(windows\)\)\]\s*(?:#\[allow\(dead_code\)\]\s*)?pub fn attach_sidecar_kill_on_close_job\(_pid: u32\) \{\}/,
    );
    // 调用点在 spawn_sidecar：起完就挂——standalone 不写会话锚点，下一次启动的
    // 孤儿回收认不出它，兜底必须在壳死当场生效。
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    expect(lib).toContain("shell_launch::attach_sidecar_kill_on_close_job(sidecar_pid)");
  });
});

describe("壳自编排：能自起的判据与真起得来", () => {
  it("can_self_launch 只读、且宁可漏判成「不能」", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    const fn = sliceBetween(
      rust,
      "pub fn can_self_launch(",
      "pub fn decide_front_when_self_launched(",
    );
    // 判据是「编排脚本 + .modules.yaml + 关键依赖」三件**存在性**检查
    //（跑在 CreateProcess 前置检查里，不能去起进程 / 不能耗时）：脚本路径经
    // orchestrator_script()（唯一出处）拿，不在这里再拼一份。
    expect(fn).toContain("orchestrator_script(project_root)");
    expect(fn).toContain(".modules.yaml");
    expect(fn).toContain('"typescript"');
    expect(fn).toContain('"next"');
    expect(fn).not.toMatch(/spawn|output\(\)|Command::new/);
  });

  it("壳按「谁起的这段编排」给前台，不再靠第二个进程复核", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    expect(rust).toMatch(/pub fn decide_front_when_self_launched\(\) -> bool/);
    // 启动器已注入时以它为准（--background / --foreground 的语义不能被默认值吃掉）。
    expect(rust).toMatch(/pub fn read_foreground_env\(\) -> Option<bool>/);
    const lib = stripComments(read("src-tauri/src/lib.rs"));
    expect(lib).toContain("shell_launch::read_foreground_env()");
    expect(lib).toContain("shell_launch::decide_front_when_self_launched");
  });

  it("启动脚本真能起：`node scripts/dev-launcher.mjs --mode prebuilt` 是干跑合法的", () => {
    // 干跑是编排器自带的形态（COMFYAPP_LAUNCHER_DRY_RUN=1，见 dev-launcher.mjs 尾部）：
    // 它证明「壳拼出来的那条命令行」真的能被 node 接住，而不是只证明源码里有那几个字。
    const out = execFileSync(
      process.execPath,
      [path.join("scripts", "dev-launcher.mjs"), "--mode", "prebuilt"],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, COMFYAPP_LAUNCHER_DRY_RUN: "1" },
      },
    );
    expect(out).toContain("dry-run");
  });

  it("编排脚本路径拼接只有一处（启动器已移除，壳是唯一持有者）", () => {
    const rust = stripComments(read("src-tauri/src/shell_launch.rs"));
    /* 只数**生产段**（尾部 `#[cfg(test)] mod tests` 之前的源码）：文件里另有
     * 多处 `#[cfg(test)]` 挂在单个函数上，所以切分点必须是「模块级测试块」，
     * 而不是第一次出现该属性的位置。测试夹具里造 `root.join("scripts")` 是本地
     * 拼路径，不该让「生产代码多抄一份脚本路径」这件事被稀释。 */
    const production = rust.split(/\n#\[cfg\(test\)\]\nmod tests/u)[0] ?? rust;
    const occurrences = production.match(/join\("scripts"\)/g) ?? [];
    // 生产段出现三处 join("scripts")：orchestrator_script（编排脚本位置）、
    // reap_command（统一回收的唯一实现，两个调用点共用）、spawn_orchestrator
    // （找不到编排器时的报错信息）—— 都是「按项目根拼一个脚本路径」的同一件事，
    // 改动时几处一起改。数量钉住是为了让「又多抄一份路径拼接」这件事在评审里显形
    //（而不是悄悄多一处会漂的副本）。
    // （Job Object 已改回壳内联实现，不再有 win_job.py 那条脚本路径。）
    expect(occurrences.length).toBe(3);
  });

  // ── 第三轮（ISSUE #821：.env 写死端口，壳按路径推导，两边永远对不上）──
  // 现场：COMFYAPP_PORT="3100"（launcher 读 .env）vs 壳按路径 FNV-1a 推出的 3809，
  // 壳不读 .env（只看 OS 环境变量）→ 死等 3809；3100 被另一副本占用 → EADDRINUSE。
  // 判据：端口解析只有一个出口，按 环境变量 → 检出 .env → 路径推导 取值（与 scripts/app-port.mjs 对齐）。
  describe("端口解析：.env 必须对壳可见（ISSUE #821）", () => {
    const single = () => stripComments(read("src-tauri/src/single_instance.rs"));

    it("壳侧有一条 .env 优先的解析出口（而不是只做路径推导）", () => {
      const src = single();
      for (const fn of [
        "pub fn read_dot_env_value",
        "pub fn read_env_app_port",
        "pub fn resolve_app_port_for_root",
        "pub fn port_source_for_root",
      ]) {
        expect(src, `${fn} 必须存在`).toContain(fn);
      }
      // 取值顺序：环境变量 → .env → 路径推导。任一条缺席都会让两侧分叉。
      expect(src).toContain("resolve_app_port_with_source_for_root");
      expect(src).toContain("if let Some(port) = env_app_port()");
      expect(src).toContain("if let Some(port) = read_env_app_port(root)");
      expect(src).toContain("derive_app_port_for_root(root), PortSource::Derived");
      expect(src).toContain('std::env::var("COMFYAPP_PORT")');
      // 端口与来源必须**同一次计算**给出：各算一遍时判据容易被静默拉开，
      // 而表现是「日志说 .env、实际用的是路径推导」——比没有日志更坏。
      expect(src).toMatch(
        /pub fn port_source_for_root\(root: &str\) -> PortSource \{\s*resolve_app_port_with_source_for_root\(root\)\.1/,
      );
    });

    it("壳里不许再有第二个「按路径推导端口」的调用点", () => {
      // 各处自己推导 = 又长出第二份口径；而 .env 一旦被写死端口，两份口径立刻
      // 分叉（这正是本 ISSUE 的现场：壳 3809 / dev server 3100）。
      const shell = stripComments(read("src-tauri/src/shell_launch.rs"));
      const lib = stripComments(read("src-tauri/src/lib.rs"));
      expect(shell).not.toContain("derive_app_port_for_root(project_root)");
      expect(lib).not.toMatch(/single_instance::derive_app_port\(\)/);
      // 壳侧要端口一律经 app_port_for_root（= single_instance 的唯一出口）。
      expect(shell).toContain("crate::single_instance::resolve_app_port_for_root(project_root)");
    });

    it("启动报告与编排日志都带上端口来源（归因那一半信息）", () => {
      const shell = stripComments(read("src-tauri/src/shell_launch.rs"));
      expect(shell).toContain("pub fn port_source_for_root");
      // 只写数字的现场在「两侧对不上」时归不了因：看不出是 .env 写的还是
      // 路径推出来的，而这两种情况的修法完全不同。
      expect(shell).toContain("（来源：");
    });

    it("注入给编排器的 COMFYAPP_PORT 与壳自己用的端口同源", () => {
      const shell = stripComments(read("src-tauri/src/shell_launch.rs"));
      // 到下一个顶层 `pub fn` 为止（函数结尾形态会随格式化漂，盯它是脆弱判据）。
      const start = shell.indexOf("pub fn spawn_orchestrator");
      expect(start, "找不到 pub fn spawn_orchestrator").toBeGreaterThan(-1);
      const next = shell.indexOf("\npub fn ", start + 1);
      /* 原先是 `slice(start, next > start ? next : undefined)` —— 找不到下一个顶层
       * `pub fn` 就静默放宽到文件尾。这里两条都是 `toContain`（正向），宽区间不会放过
       * 什么，但"区间是谁"这句话就没人守了：端口那两行只要在全文件任何地方同现就绿。 */
      expect(
        next,
        "spawn_orchestrator 之后找不到下一个顶层 `pub fn` —— 区间会静默放宽到文件尾",
      ).toBeGreaterThan(start);
      const body = shell.slice(start, next);
      expect(body).toContain("let port = app_port_for_root(project_root)");
      expect(body).toContain('.env("COMFYAPP_PORT", port.to_string())');
    });
  });

  // ── 第三轮（手验反馈：提示还在、一直卡住）────────────────────────────────
  // 现场：双击 `target\release\app.exe`，启动页仍写「项目根未推导出来（COMFYAPP_PROJECT_ROOT 为空）」。
  // 根因：项目根推导只看 exe 同级目录（= target\release），而 package.json 在上溯三级处 ——
  // 按文档唯一入口的落位双击时推导永远失败，表现为停在 0% + 指向不存在文件的提示（像「双击没反应」）。
  describe("项目根推导：必须逐级上溯（ISSUE #784 手验反馈）", () => {
    const lib = () => stripComments(read("src-tauri/src/lib.rs"));

    it("从 exe 目录逐级上溯到检出根，而不是只看同级", () => {
      const source = lib();
      // 上溯函数本体：循环取 parent，命中 looks_like_project_root 才停。
      expect(source).toContain("fn find_project_root_from");
      expect(source).toMatch(/fn find_project_root_from\([\s\S]{0,400}?\.parent\(\)/);
      // 推导链必须经过上溯函数。
      expect(source).toMatch(/fn resolve_project_root\(\)[\s\S]{0,900}?find_project_root_from/);
    });

    it("不得退回「只查 exe 同级目录」的写法", () => {
      const source = lib();
      const fn = since(source, "fn resolve_project_root()");
      const closer = fn.indexOf("\n}\n");
      expect(
        closer,
        "resolve_project_root 里找不到顶格收尾 —— 旧写法 `slice(0, -1)` 会给出" +
          "整段尾部再少一个字符，反向那条就变成在判全文件",
      ).toBeGreaterThan(0);
      const body = fn.slice(0, closer);
      // 旧写法的指纹：直接对 exe.parent() 调 looks_like_project_root。
      expect(body).not.toMatch(/looks_like_project_root\(dir\)/);
      // 而现在的写法是「拿到 dir 之后上溯」。
      expect(body).toContain("find_project_root_from");
    });

    it("项目根必须在单实例判定之前回填进环境变量", () => {
      // single_instance::identity_root()（单实例身份 + 端口推导的锚点）在 run()
      // 的第一行就读走：那时没人给过它项目根，只能退回 cwd（双击时是
      // C:\Windows\System32），于是单实例失效、推导端口也不是 dev server
      // 真正在听的那个。回填必须发生在它之前。
      const source = lib();
      const run = since(source, "pub fn run()");
      const fillAt = run.indexOf("claim_project_root_env()");
      const singleAt = run.indexOf("another_instance_owns_this_checkout()");
      expect(fillAt).toBeGreaterThan(-1);
      expect(singleAt).toBeGreaterThan(-1);
      expect(fillAt).toBeLessThan(singleAt);
      // 回填本体确实在那一步里（抽函数不等于顺序变了，但抽完之后必须还能数到）
      const claim = fnBody(source, "fn claim_project_root_env()");
      expect(claim).toContain("publish_project_root_env(&resolved_root)");
    });

    it("self_launch 判据在回填之前捕获（否则永远为假）", () => {
      // 判据是「COMFYAPP_PROJECT_ROOT 缺席」，而回填会让它不再缺席 ——
      // 取判据与回填的顺序反过来，双击链路就不会再自编排了。
      // 两步现在收在 `claim_project_root_env` 里（run() 只剩一次调用），
      // 顺序判据因此落在那个函数体内部。
      const source = lib();
      const claim = fnBody(source, "fn claim_project_root_env()");
      const judgeAt = claim.indexOf("let self_launch");
      const fillAt = claim.indexOf("publish_project_root_env");
      expect(judgeAt).toBeGreaterThan(-1);
      expect(judgeAt).toBeLessThan(fillAt);
      // collect 不再自己重算这条判据（重算时环境已被回填 = 常量）。
      /* collect 里那条 `not.toMatch(/let self_launch\s*=/)` 是本文件最脆的一格：
       * 旧写法 `source.slice(source.indexOf("fn collect("))` 一旦 `indexOf` 落空（改名、
       * 或这个闭包被抽走）就给 -1 ⇒ `slice(-1)` 只剩最后一个字符，而**下一个收尾标记也**
       * 给 -1 ⇒ `slice(0, -1)` 是空串。空串上的反向断言恒真。两个标记都必须先看得见。
       *
       * 收尾缩进**跟着 fn 行自己的缩进走**（ISSUE #5422 的 cargo fmt 把它从两空格
       * 改成四空格；硬编码缩进会在格式化后落空）。同缩进的 `}` 就是该方法的收尾，
       * 方法体内部的块都更深一层。 */
      const collectStart = source.indexOf("fn collect(");
      expect(collectStart, "找不到 collect 的起点").toBeGreaterThan(-1);
      const collectLineStart = source.lastIndexOf("\n", collectStart) + 1;
      const collectIndent = " ".repeat(collectStart - collectLineStart);
      const collect = source.slice(collectStart);
      const collectCloser = collect.indexOf(`\n${collectIndent}}\n`);
      expect(
        collectCloser,
        "collect 里找不到与 fn 行同缩进的收尾 —— 空区间上的 not.toMatch 恒真，" +
          "「collect 不再自己重算 self_launch」就成了不判任何东西的一条绿",
      ).toBeGreaterThan(0);
      const collectBody = collect.slice(0, collectCloser);
      expect(collectBody).not.toMatch(/let self_launch\s*=/);
    });

    it("「找不到项目根」的提示必须可行动（说出找过哪儿）", () => {
      // 旧提示只说「请确认 app.exe 位于项目根的 src-tauri/target/release/ 下」，
      // 而那正是用户当时已经在做的事 —— 反复指回原点。
      const source = lib();
      expect(source).toContain("fn project_root_search_hint");
      expect(source).toMatch(/project_root_search_hint\(\)/);
    });
  });
});
