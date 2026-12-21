/**
 * 「AI 指挥」分区的逻辑层：把两条对外入口的地址 / 命令拼好，交给纯展示视图。
 * 视图层不得新增 IO（硬规则 10）——这里只做两件事：从 `window.location.origin` 派生
 * 当前应用的 MCP 地址（读浏览器事实，不发请求），以及把复制交给 `useCopyFeedback`
 * 的统一出口（成功与失败都给反馈，§16.2.4.43）。命令里的路径与
 * `scripts/platform/agent-film.mjs` 同源；桌包里这份脚本随 standalone 进
 * `static/scripts/`（见 RUNTIME_SCRIPTS）。
 */
"use client";

import { useCallback, useState, useSyncExternalStore } from "react";

import { useCopyFeedback, type CopyFeedback } from "~/components/ui/use-copy-feedback";
import { useFlashState } from "~/components/ui/use-flash-state";

/** 一段可复制文本 + 它的反馈态；视图只消费，不自己拼串、不自己写剪贴板。 */
export type CopyableField = {
  copied: boolean;
  copy: () => void;
  failed: boolean;
  text: string;
};

/** 本分区对外暴露的纯数据 + 动作。 */
export type AgentCommandController = {
  cliPath: CopyableField;
  exampleCommand: CopyableField;
  mcpUrl: CopyableField;
};

/** 复制一段文本 + 成功亮一下 / 失败改口。失败恒驻到用户重试，不另起定时器。 */
function useCopyField(text: string): CopyableField {
  const copied = useFlashState();
  const [failed, setFailed] = useState(false);
  const onSuccess: CopyFeedback = useCallback(() => {
    setFailed(false);
    copied.flash();
  }, [copied]);
  const onFailure: CopyFeedback = useCallback(() => {
    setFailed(true);
  }, []);
  const copy = useCopyFeedback({ onSuccess, onFailure });
  const run = useCallback(() => {
    copy(text);
  }, [copy, text]);
  return { text, copy: run, copied: copied.on, failed };
}

/** 纯派生：origin 为空（SSR 快照）时用相对路径，避免把假端口写进出厂件。 */
export function mcpUrlFromOrigin(origin: string): string {
  return origin === "" ? "/api/mcp" : `${origin}/api/mcp`;
}

const subscribeToNothing = (): (() => void) => () => undefined;
const serverOrigin = (): string => "";
const clientOrigin = (): string => (typeof window === "undefined" ? "" : window.location.origin);

export function useAgentCommand(): AgentCommandController {
  /* 与 /settings 的 hash 读取同一形态：SSR 给空串、水合后取真实 origin，
     经 useSyncExternalStore 保证两态一致（不在 effect 里 setState）。 */
  const origin = useSyncExternalStore(subscribeToNothing, clientOrigin, serverOrigin);
  const mcpUrl = mcpUrlFromOrigin(origin);
  const cliPath = "scripts/platform/agent-film.mjs";
  const exampleCommand = `node ${cliPath} --project <proj_xxx> --idea "<一句话创意>" --approval shot`;

  const mcp = useCopyField(mcpUrl);
  const cli = useCopyField(cliPath);
  const example = useCopyField(exampleCommand);

  return { mcpUrl: mcp, cliPath: cli, exampleCommand: example };
}
