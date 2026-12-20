/* 独立工具台：无框架单页。所有工具说明来自服务端目录（GET /api/tools），
 * 运行只发工具 id（POST /api/run），命令行由服务端从目录里取。 */
"use strict";

import { $, confirmAction, createUi, setStatus } from "./app-ui.js";

const state = {
  catalog: null,
  selected: null,
  group: "all",
  controller: null,
  running: false,
  runningId: null,
  /** 每个工具一份日志：切到别的工具只显示它自己的输出 / 结论。 */
  logs: new Map(),
  sawExit: false,
};

const {
  allTools,
  appendTo,
  filteredGroups,
  logFor,
  renderGroupFilter,
  renderList,
  renderOutput,
  renderSuggestions,
  select,
  selectGroup,
  selectedLog,
  setRunning,
  setVerdictFor,
} = createUi(state);

function handleEvent(event) {
  if (event.type === "suggestions") {
    if (typeof event.id === "string") {
      logFor(event.id).suggestions = Array.isArray(event.items) ? event.items : [];
      if (state.selected?.id === event.id) {
        renderSuggestions();
      }
    }
    return;
  }
  const id = state.runningId;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!id) {
    return;
  }
  if (event.type === "start") {
    appendTo(id, `$ ${event.command}\n`);
    return;
  }
  if (event.type === "out") {
    appendTo(id, event.text);
    return;
  }
  if (event.type === "error") {
    appendTo(id, `\n${event.message}\n`);
    setVerdictFor(id, event.message, false);
    setRunning(false);
    return;
  }
  if (event.type === "exit") {
    state.sawExit = true;
    if (event.truncatedNote) {
      appendTo(id, `\n${event.truncatedNote}\n`);
    }
    appendTo(id, `\n[进程已退出，退出码 ${event.code ?? "未知"}]\n`);
    if (event.killed) {
      setVerdictFor(
        id,
        `已停止（用时 ${Math.round(event.durationMs / 1000)}s）—— 进程树已回收`,
        false,
      );
    } else if (event.code === 0) {
      setVerdictFor(id, `完成（退出码 0，用时 ${Math.round(event.durationMs / 1000)}s）`, true);
    } else {
      setVerdictFor(id, `失败（退出码 ${event.code ?? "未知"}）`, false);
    }
    setRunning(false);
  }
}

function consumeSse(buffer) {
  let next = buffer;
  for (;;) {
    const index = next.indexOf("\n\n");
    if (index === -1) {
      return next;
    }
    const frame = next.slice(0, index);
    next = next.slice(index + 2);
    const line = frame.split("\n").find((part) => part.startsWith("data: "));
    if (!line) {
      continue;
    }
    try {
      handleEvent(JSON.parse(line.slice(6)));
    } catch {
      /* 坏帧跳过：不要因为一帧解析失败把整条输出卡住。 */
    }
  }
}

/** `/api/run` 与 `/api/run-suggestion` 共用：日志重置（或追加）、SSE 消费与按钮收口。 */
async function streamRun(tool, request, append) {
  const log = logFor(tool.id);
  log.suggestions = [];
  log.verdict = null;
  if (append) {
    if (log.output !== "") {
      log.output += "\n\n";
    }
  } else {
    log.output = "";
  }
  state.sawExit = false;
  state.runningId = tool.id;
  renderOutput();
  setRunning(true);
  const controller = new AbortController();
  state.controller = controller;
  let response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
  } catch (error) {
    setRunning(false);
    setVerdictFor(
      tool.id,
      `请求失败：${error instanceof Error ? error.message : String(error)}`,
      false,
    );
    return;
  }
  if (!response.ok) {
    let message = `服务端拒绝执行（HTTP ${response.status}）`;
    try {
      const body = await response.json();
      if (body && typeof body.error === "string") {
        message = body.error;
      }
    } catch {
      /* 非 JSON 错误体：保留状态码那句话 */
    }
    setRunning(false);
    setVerdictFor(tool.id, message, false);
    appendTo(tool.id, `${message}\n`);
    return;
  }
  if (!response.body) {
    setRunning(false);
    setVerdictFor(tool.id, "服务端没有返回输出流", false);
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 流式读取必须逐块等待，无法并行
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      buffer = consumeSse(buffer);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      consumeSse(`${buffer}\n\n`);
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    if (!state.sawExit && state.running) {
      setVerdictFor(tool.id, "命令已结束（未收到退出码）", false);
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      setVerdictFor(tool.id, "已停止 —— 命令及其子进程已回收", false);
    } else {
      setVerdictFor(
        tool.id,
        `读取输出失败：${error instanceof Error ? error.message : String(error)}`,
        false,
      );
    }
  } finally {
    setRunning(false);
  }
}

async function runSelected() {
  const tool = state.selected;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!tool || state.running) {
    return;
  }
  if (tool.platform === "win32" && state.catalog?.platform !== "win32") {
    return;
  }
  if (tool.danger || tool.longRunning) {
    const reasons = [];
    if (tool.danger) {
      const targets = (tool.targets ?? []).map((target) => `· ${target}`).join("\n");
      reasons.push(
        targets === ""
          ? "这条会改文件 / 数据库（未登记具体目标）。"
          : `会写入 / 影响：\n${targets}`,
      );
    }
    if (tool.longRunning) {
      reasons.push("这条可能跑几分钟。");
    }
    const go = await confirmAction({
      body: `运行「${tool.label}」？\n\n${reasons.join("\n\n")}`,
      confirmLabel: "运行",
      danger: Boolean(tool.danger),
    });
    if (!go) {
      return;
    }
  }
  await streamRun(tool, { body: { id: tool.id }, url: "/api/run" }, false);
}

/** 执行输出里识别出的「下一步命令」：只回传工具 id + 下标，命令由服务端取。 */
async function runSuggestion() {
  const tool = state.selected;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!tool || state.running) {
    return;
  }
  const items = selectedLog()?.suggestions ?? [];
  const suggestionSelect = $("suggestion-select");
  const index = suggestionSelect.hidden ? 0 : Number.parseInt(suggestionSelect.value, 10);
  const item = items[index];
  if (!item) {
    return;
  }
  const go = await confirmAction({
    body: `执行建议命令？\n\n${item.command}\n\n可能写库 / 装依赖；输出会追加在「${tool.label}」下面。`,
    confirmLabel: "执行",
    danger: true,
  });
  if (!go) {
    return;
  }
  await streamRun(tool, { body: { index, toolId: tool.id }, url: "/api/run-suggestion" }, true);
}

async function stopSelected() {
  setStatus("正在停止…");
  try {
    await fetch("/api/stop", { method: "POST" });
  } catch {
    /* 服务不在就断流；下面由 reader 的 finally 收口 */
  }
}

function clearOutput() {
  const tool = state.selected;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!tool) {
    return;
  }
  state.logs.set(tool.id, { output: "", verdict: null, suggestions: [] });
  renderOutput();
}

async function load() {
  try {
    const response = await fetch("/api/tools");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    state.catalog = await response.json();
    renderGroupFilter();
    renderList();
    setStatus(`就绪 · ${allTools().length} 个工具 · ${state.catalog.platform}`);
    const first = filteredGroups()[0]?.items[0];
    if (first) {
      select(first);
    } else {
      setStatus(`就绪 · 0 个工具 · ${state.catalog.platform}`);
    }
  } catch (error) {
    setStatus("目录读取失败");
    const detail = error instanceof Error ? error.message : String(error);
    $("detail-empty").hidden = false;
    $("detail-empty").querySelector("h2").textContent = "读不到工具目录";
    $("detail-empty").querySelector("p").textContent =
      `应用服务返回：${detail}。确认是从本仓根目录启动的 pnpm toolbox。`;
  }
}

$("group-filter").addEventListener("change", () => {
  selectGroup($("group-filter").value);
});
$("search").addEventListener("input", () => {
  /* 搜索按「全仓工具」理解：只要开始输入就回到「全部」，避免当前分类把结果挡掉。 */
  if ($("search").value.trim() !== "" && state.group !== "all") {
    state.group = "all";
    renderGroupFilter();
  }
  renderList();
});
$("run").addEventListener("click", () => {
  void runSelected();
});
$("suggestion-select").addEventListener("change", () => {
  const items = selectedLog()?.suggestions ?? [];
  const index = Number.parseInt($("suggestion-select").value, 10);
  $("suggestion-command").textContent = items[index]?.command ?? "";
});
$("run-suggestion").addEventListener("click", () => {
  void runSuggestion();
});
$("stop").addEventListener("click", () => {
  void stopSelected();
});
$("clear").addEventListener("click", clearOutput);
$("copy").addEventListener("click", async () => {
  const command = state.selected?.command ?? "";
  if (!command) {
    return;
  }
  try {
    await navigator.clipboard.writeText(command);
    setStatus("命令已复制");
  } catch {
    setStatus("复制失败（浏览器不允许剪贴板）");
  }
});

void load();
