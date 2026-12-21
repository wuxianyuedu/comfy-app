"use client";

/**
 * 「AI 指挥」分区的纯展示视图（规范 17 §17.2 第③层）：显示应用内 MCP 地址与随包 CLI
 * 的路径、示例命令，各带一键复制。IO 与拼串都在 `useAgentCommand` hook 里；本组件只渲染
 * controller，不挂 TRPCProvider 也能渲染（§17.3.1 提示级组件不持有 IO）。
 */
import { Copy } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { copyFailureText } from "~/components/ui/use-copy-feedback";
import {
  useAgentCommand,
  type AgentCommandController,
  type CopyableField,
} from "../hooks/use-agent-command";

/** 一段「只读文本 + 复制按钮」：成败都改口（§16.2.4.43），失败文案走统一出口。 */
const CopyableRow = ({ field, label }: { field: CopyableField; label: string }) => {
  const failed = field.failed;
  return (
    <div className={SETTINGS_ROW_CLASS}>
      <div className="text-ink-muted text-xs">{label}</div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <code className="text-ink custom-scrollbar min-w-0 flex-1 truncate font-mono text-xs">
          {field.text}
        </code>
        <Hint label={failed ? copyFailureText("上方文本") : `复制${label}`}>
          <Button
            aria-label={`复制${label}`}
            className="text-ink-muted h-auto shrink-0 gap-1 rounded-lg px-2 py-1 text-xs"
            onClick={field.copy}
            size="xs"
            variant="outline"
          >
            <Copy data-icon="inline-start" size={14} />
            {failed ? "复制失败" : field.copied ? "已复制" : "复制"}
          </Button>
        </Hint>
      </div>
    </div>
  );
};

/** 纯展示视图：只收 controller，不自己取数、不自己写剪贴板。 */
export const AgentCommandSectionView = ({ c }: { c: AgentCommandController }) => {
  return (
    <div className="flex flex-col gap-4">
      <SettingsCard
        description="应用已内托管工坊 MCP（HTTP，随应用启停、只在本机回环）；CLI 随桌包分发，不需要另装 Node 或 pnpm。"
        title="对外入口"
      >
        <div className="flex flex-col gap-2">
          <CopyableRow field={c.mcpUrl} label="MCP 地址（Streamable HTTP）" />
          <CopyableRow field={c.cliPath} label="CLI 路径" />
          <CopyableRow field={c.exampleCommand} label="示例命令" />
        </div>
        <p className="text-ink-muted mt-3 text-xs leading-relaxed">
          外部 AI 客户端填上面的 MCP 地址即可连接；本机脚本可直接把示例命令粘进终端。
          开发检出里仍可用 <code className="font-mono">pnpm mcp:stdio</code> 与{" "}
          <code className="font-mono">pnpm mcp:http</code>，桌包只分发上面这两条入口。
        </p>
      </SettingsCard>
    </div>
  );
};

/** 宿主容器（唯一持有 hook 的一层）：调 hook 后把 controller 交给纯展示视图。 */
export const AgentCommandSection = () => {
  return <AgentCommandSectionView c={useAgentCommand()} />;
};
