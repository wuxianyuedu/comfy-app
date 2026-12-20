/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/* 独立工具台：无框架单页。所有工具说明来自服务端目录（GET /api/tools），
 * 运行只发工具 id（POST /api/run），命令行由服务端从目录里取。 */
"use strict";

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

const $ = (id) => document.getElementById(id);

function setStatus(text) {
  $("status").textContent = text;
}

/**
 * 应用内确认（替换 `window.confirm`，ISSUE #6444）：原生 confirm 是**阻塞**对话框，
 * 内嵌浏览器（IAB）里未处置时整页卡住。这里走 `<dialog>` 的 `showModal()`，
 * 按钮以表单 `method="dialog"` 回写 `returnValue`，Promise 在 `close` 时落定 ——
 * 只有 `"ok"` 算确认，取消 / Esc 一律按否定处理（默认保守）。
 *
 * @param {{body: string, confirmLabel?: string, danger?: boolean}} opts
 * @returns {Promise<boolean>}
 */
async function confirmAction({ body, confirmLabel = "确认", danger = false }) {
  const dialog = $("confirm");
  const ok = $("confirm-ok");
  $("confirm-body").textContent = body;
  ok.textContent = confirmLabel;
  ok.className = danger ? "danger" : "primary";
  dialog.returnValue = "";
  dialog.showModal();
  return await new Promise((resolve) => {
    dialog.addEventListener("close", function onClose() {
      dialog.removeEventListener("close", onClose);
      resolve(dialog.returnValue === "ok");
    });
  });
}

function allTools() {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!state.catalog) {
    return [];
  }
  return state.catalog.groups.flatMap((group) => group.items);
}

function filteredGroups() {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!state.catalog) {
    return [];
  }
  const scoped =
    state.group === "all"
      ? state.catalog.groups
      : state.catalog.groups.filter((group) => group.id === state.group);
  const query = $("search").value.trim().toLowerCase();
  if (query === "") {
    return scoped;
  }
  return scoped
    .map((group) => ({
      ...group,
      items: group.items.filter((tool) =>
        [tool.label, tool.groupLabel, tool.description, tool.command, tool.source]
          .join(" ")
          .toLowerCase()
          .includes(query),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/** 分类下拉的唯一渲染处：选项带各分类的工具数，选「全部」回到全量。 */
function renderGroupFilter() {
  const groupSelect = $("group-filter");
  groupSelect.textContent = "";
  const all = document.createElement("option");
  all.value = "all";
  all.textContent = `全部（${allTools().length}）`;
  groupSelect.append(all);
  for (const group of state.catalog?.groups ?? []) {
    const option = document.createElement("option");
    option.value = group.id;
    option.textContent = `${group.label}（${group.items.length}）`;
    groupSelect.append(option);
  }
  groupSelect.value = state.group;
}

/** 切分类：列表只留该组；当前选中的工具不在新组里就自动选该组第一条。 */
function selectGroup(id) {
  state.group = id;
  renderGroupFilter();
  const visible = filteredGroups().flatMap((group) => group.items);
  if (visible.length > 0 && !visible.some((tool) => tool.id === state.selected?.id)) {
    select(visible[0]);
  } else {
    renderList();
  }
  $("list").scrollTop = 0;
}

function badge(text, cls) {
  const span = document.createElement("span");
  span.className = `badge ${cls ?? ""}`.trim();
  span.textContent = text;
  return span;
}

function renderList() {
  const list = $("list");
  list.textContent = "";
  const groups = filteredGroups();
  if (groups.length === 0) {
    const empty = document.createElement("p");
    empty.className = "group-hint";
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
    empty.textContent = state.catalog ? "没有匹配的工具。" : "正在读取目录…";
    list.append(empty);
    return;
  }
  for (const group of groups) {
    const title = document.createElement("div");
    title.className = "group-title";
    title.textContent = `${group.label}（${group.items.length}）`;
    list.append(title);
    if (group.hint) {
      const hint = document.createElement("div");
      hint.className = "group-hint";
      hint.textContent = group.hint;
      list.append(hint);
    }
    for (const tool of group.items) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "item";
      button.setAttribute("aria-current", state.selected?.id === tool.id ? "true" : "false");
      const name = document.createElement("span");
      name.className = "item-name";
      name.textContent = tool.label;
      const desc = document.createElement("span");
      desc.className = "item-desc";
      desc.textContent = tool.description.split("\n")[0] ?? "";
      button.append(name, desc);
      button.addEventListener("click", () => {
        select(tool);
      });
      list.append(button);
    }
  }
}

function select(tool) {
  state.selected = tool;
  $("detail-empty").hidden = true;
  $("detail").hidden = false;
  $("group").textContent = tool.groupLabel;
  $("label").textContent = tool.label;
  const badges = $("badges");
  badges.textContent = "";
  badges.append(badge(tool.kind === "ps1" ? "Windows 入口" : "pnpm 脚本", "kind"));
  const blocked =
    tool.platform === "win32" && state.catalog?.platform !== "win32" ? true : tool.command === "";
  if (blocked) {
    badges.append(badge("仅 Windows", "warn"));
  }
  if (tool.danger) {
    badges.append(badge("会改文件 / 库", "danger"));
  }
  if (tool.longRunning) {
    badges.append(badge("长驻 / 分钟级", "warn"));
  }
  $("description").textContent = tool.description;
  $("command").textContent = tool.command || "（当前平台没有可执行入口）";
  $("alt").hidden = !(tool.altCommand && tool.altCommand !== tool.command);
  $("alt").textContent = tool.altCommand ? `跨平台等价：${tool.altCommand}` : "";
  $("source").textContent = `来源：${tool.source}`;
  const targets = tool.targets ?? [];
  $("targets").hidden = targets.length === 0;
  $("targets").textContent =
    targets.length === 0
      ? ""
      : `会写入 / 影响：\n${targets.map((target) => `· ${target}`).join("\n")}`;
  $("run").disabled = state.running || blocked;
  $("run").title = blocked ? "当前平台不能运行这个入口" : "";
  $("stop").disabled = !state.running;
  renderList();
  renderOutput();
}

/** 每个工具一份日志：输出与结论都按工具 id 存，切走再切回看到的是同一条命令的。 */
function logFor(id) {
  let log = state.logs.get(id);
  if (!log) {
    log = { output: "", verdict: null, suggestions: [] };
    state.logs.set(id, log);
  }
  return log;
}

function selectedLog() {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
  return state.selected ? state.logs.get(state.selected.id) : null;
}

function renderVerdict(verdict) {
  const box = $("verdict");
  if (!verdict) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.hidden = false;
  box.textContent = verdict.text;
  box.className = `verdict ${verdict.ok ? "ok" : "bad"}`;
}

/** 输出里识别出的「下一步命令」：单条显示命令，多条给下拉选项，都带执行按钮。 */
function renderSuggestions() {
  const box = $("suggestions");
  const suggestionSelect = $("suggestion-select");
  const command = $("suggestion-command");
  const button = $("run-suggestion");
  const items = selectedLog()?.suggestions ?? [];
  if (items.length === 0) {
    box.hidden = true;
    suggestionSelect.hidden = true;
    suggestionSelect.textContent = "";
    command.textContent = "";
    button.disabled = true;
    return;
  }
  box.hidden = false;
  if (items.length > 1) {
    suggestionSelect.hidden = false;
    suggestionSelect.textContent = "";
    items.forEach((item, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = item.label ? `${item.command} — ${item.label}` : item.command;
      suggestionSelect.append(option);
    });
    suggestionSelect.value = "0";
    command.textContent = items[0]?.command ?? "";
  } else {
    suggestionSelect.hidden = true;
    suggestionSelect.textContent = "";
    command.textContent = items[0]?.command ?? "";
  }
  button.disabled = state.running;
}

/** 右侧输出面板只画当前选中工具那一份日志。 */
function renderOutput() {
  const log = selectedLog();
  $("output").textContent = log?.output ?? "";
  $("output").scrollTop = $("output").scrollHeight;
  renderVerdict(log?.verdict ?? null);
  renderSuggestions();
}

function appendTo(id, text) {
  const log = logFor(id);
  log.output += text;
  if (state.selected?.id === id) {
    $("output").textContent = log.output;
    $("output").scrollTop = $("output").scrollHeight;
  }
}

function setVerdictFor(id, text, ok) {
  const log = logFor(id);
  log.verdict = text ? { text, ok } : null;
  if (state.selected?.id === id) {
    renderVerdict(log.verdict);
  }
}

function setRunning(running) {
  state.running = running;
  if (!running) {
    state.controller = null;
    state.runningId = null;
  }
  const tool = state.selected;
  const blocked =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
    tool !== null &&
    ((tool.platform === "win32" && state.catalog?.platform !== "win32") || tool.command === "");
  $("run").disabled = running || blocked;
  $("stop").disabled = !running;
  setStatus(
    running ? "运行中…" : `就绪 · ${allTools().length} 个工具 · ${state.catalog?.platform ?? ""}`,
  );
  renderSuggestions();
}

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
