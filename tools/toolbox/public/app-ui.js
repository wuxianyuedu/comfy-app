"use strict";
/* 独立工具台的 UI 渲染与交互工厂：状态对象由 app.js 每页创建并传入，
 * 模块本身不持有可变状态，便于每次挂载拿到独立状态。 */
export const $ = (id) => document.getElementById(id);

export function setStatus(text) {
  $("status").textContent = text;
}

export /**
 * 应用内确认（替换 `window.confirm`，相关记录）：原生 confirm 是**阻塞**对话框，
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

export function createUi(state) {
  function allTools() {
    if (!state.catalog) {
      return [];
    }
    return state.catalog.groups.flatMap((group) => group.items);
  }

  function filteredGroups() {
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
      tool !== null &&
      ((tool.platform === "win32" && state.catalog?.platform !== "win32") || tool.command === "");
    $("run").disabled = running || blocked;
    $("stop").disabled = !running;
    setStatus(
      running ? "运行中…" : `就绪 · ${allTools().length} 个工具 · ${state.catalog?.platform ?? ""}`,
    );
    renderSuggestions();
  }

  return {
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
  };
}
