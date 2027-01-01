import fs from "node:fs";
import path from "node:path";

export type ScriptSpec = { description?: string; fallback: string; name: string };

export const SCRIPT_GROUPS: Array<{
  hint: string;
  id: string;
  label: string;
  scripts: Array<ScriptSpec>;
}> = [
  {
    id: "design",
    label: "设计审计",
    hint: "按屏 / 按渲染态量设计契约；只出候选，不进硬闸",
    scripts: [
      {
        name: "design:audit",
        fallback: "逐界面设计审计的静态层：按屏读数 + 评审项候选（只看源码文本）",
      },
      {
        name: "design:audit:json",
        fallback: "同上的结构化输出（给人 / 脚本消费）",
      },
      {
        name: "design:audit:render",
        fallback: "渲染态层：起应用在真浏览器里逐屏量 axe / 焦点环 / 截断 / 命中区",
      },
    ],
  },
  {
    id: "quality",
    label: "质量门禁",
    hint: "提交前 / 合并前的本仓判据；与钩子同一批执行者",
    scripts: [
      { name: "check:toolchain", fallback: "工具链自检（node / pnpm 能不能用、装多久）" },
      { name: "lint", fallback: "oxlint 零警告（唯一 lint 判决口）" },
      {
        name: "typecheck",
        fallback: "全仓类型检查（tsc --noEmit）",
        /* 组合命令：第一个 node 目标是清旧生成物的辅助件，不能拿它的注释当说明。 */
        description: "全仓类型检查：先清 .next/types 旧生成物，再跑 tsc --noEmit。",
      },
      { name: "check", fallback: "lint + 类型检查两条一起跑" },
      { name: "test", fallback: "vitest 全量单测" },
      { name: "check:all", fallback: "本地完整质量门禁（quality-gate.mjs）" },
      { name: "check:premerge", fallback: "合并前复算（平台 squash 不跑本地钩子）" },
      { name: "format:check", fallback: "oxfmt 格式检查（不改文件）" },
      { name: "check:standalone", fallback: "standalone 产物两层检查（不该有的 / 必须有的）" },
      { name: "check:secrets", fallback: "被跟踪文字里的凭据形状扫描（只报位置，不回显内容）" },
      { name: "check:daily-attendance", fallback: "每日档出勤读数（在册 ≠ 出勤）" },
      { name: "check:scripts-types", fallback: "scripts 档 tsc 全量面的类型棘轮" },
      { name: "check:idempotency", fallback: "幂等写法判据（重复执行不应改变结果）" },
      { name: "check:comment-headers", fallback: "注释头形态检查（文件头 / 段落头）" },
      { name: "check:merged-side-loss", fallback: "合并有没有把一侧整份覆盖掉" },
    ],
  },
  {
    id: "governance",
    label: "治理与取证",
    hint: "许可证 / 诊断包 / 盘点类入口；会写文件的会二次确认",
    scripts: [
      { name: "license:check", fallback: "许可证履约检查（deny 清单 + 退出码）" },
      { name: "sbom:generate", fallback: "生成 SBOM（写到本机文件）" },
      { name: "diag:pack", fallback: "打一个本机诊断包（日志 / 环境读数）" },
      { name: "deps:triage", fallback: "依赖变更分诊（lockfile / 风险读数）" },
      { name: "version:set", fallback: "改产品版本号三处（package / tauri.conf / Cargo）" },
      { name: "tw4:scan", fallback: "Tailwind v4 迁移扫描（只读候选）" },
      { name: "theme:scan", fallback: "主题色扫描（只读候选）" },
      { name: "ui:primitives:report", fallback: "UI 基元复用报告（只读候选）" },
      { name: "code:dup-candidates", fallback: "跨文件重复候选（只出候选，不判定）" },
      { name: "doc:toc", fallback: "规范章节目录（标题 → 行号，可过滤）" },
    ],
  },
  {
    id: "env",
    label: "环境与诊断",
    hint: "起不来、依赖对不上、开工前先跑",
    scripts: [
      { name: "doctor:env", fallback: "开发期环境体检（十项三态 + 下一步）" },
      { name: "env:init", fallback: "生成 / 补齐本地 .env（随机密钥 + 本地 OAuth 占位值）" },
      { name: "env:preflight", fallback: ".env 预检的独立入口（与启动前预检同一份判据）" },
      { name: "check:deps-freshness", fallback: "依赖新鲜度（远端基线 / 本地安装是否对得上）" },
      { name: "deps:guard", fallback: "装依赖前的安全闸（本检出应用在跑时拦下）" },
      { name: "deps:unused", fallback: "未使用依赖 / 未引用文件 / 幽灵依赖只读盘点" },
      { name: "agent:index", fallback: "本地代码索引就绪读数（--init 才建索引）" },
      { name: "status:checkout", fallback: "本检出状态（分支 / 脏文件 / 在跑实例）" },
      {
        name: "work:status",
        fallback: "开发状态一屏只读总览（领取中 / 高优待办 / 开放 PR 与 CI / 可收分支）",
      },
      {
        name: "dev:report",
        fallback: "AI 开发过程日志按周聚合（耗时分布 / 门禁四态 / Top 摩擦点，只读）",
      },
      { name: "inspect:runtime", fallback: "运行期读数（进程 / 端口 / 库）" },
      { name: "dev:status", fallback: "各检出开发实例总览（端口 / 内存 / 连接数，只读）" },
      { name: "dev:clean", fallback: "收掉孤儿开发实例（默认只列计划，--apply 才真收）" },
      { name: "logs", fallback: "按分区看日志（launcher / nextjs / services / tools）" },
      { name: "fetch:daily-shell", fallback: "从 CNB 每日档取纯壳并补齐本地快捷方式" },
    ],
  },
  {
    id: "docs",
    label: "规范与文档",
    hint: "文档引用、生成物与入口清单的同步判据",
    scripts: [
      { name: "doc:check", fallback: "文档里的引用 / 值与权威源一致" },
      { name: "doc:render", fallback: "把编辑态占位符渲染成原文（只写本机 docs/generated）" },
      { name: "qoder:ignore:check", fallback: "代码索引排除表与生成器是否一致" },
    ],
  },
  {
    id: "test",
    label: "测试与取证",
    hint: "真浏览器 / 截图 / 性能 trace；多数是分钟级",
    scripts: [
      { name: "test:coverage", fallback: "全量测试 + 覆盖率报告" },
      { name: "test:e2e:dry", fallback: "E2E 干跑（只列计划，不起浏览器）" },
      { name: "a11y:pages", fallback: "页面级 a11y 审计（axe 全规则）" },
      { name: "screenshot", fallback: "截「改后真实运行」截图（明暗两态）" },
      { name: "perf:trace", fallback: "录一段页面性能 trace（按需取证）" },
      { name: "perf:report", fallback: "运行时性能采集汇总（LoAF / 长任务 / 慢交互）" },
      { name: "gates:which", fallback: "按改动面给出门禁 / 用例 / 规范阅读建议" },
      { name: "gates:roi", fallback: "门禁 ROI 盘点（成本 / 维护热度读数，候选不是判决）" },
      { name: "e2e:which", fallback: "按改动面给出相关 e2e spec 与复跑命令" },
    ],
  },
  {
    id: "build",
    label: "构建与发布",
    hint: "Next standalone / 桌面包 / 产物清理；会改产物",
    scripts: [
      { name: "build", fallback: "Next 生产构建（standalone）+ 剥私有输入 + 数产物 + 冒烟" },
      { name: "build:tracked:dry", fallback: "产物级护栏干跑（只列计划）" },
      { name: "package:portable", fallback: "组装免安装版 portable zip" },
      { name: "target:prune", fallback: "清 Rust 构建产物（磁盘吃紧时先跑）" },
      { name: "deps:prune", fallback: "清 pnpm 虚拟 store 里不在依赖图的残留" },
      { name: "check:app-version", fallback: "产品版本号三处同步检查" },
    ],
  },
  {
    id: "db",
    label: "数据库",
    hint: "改完 schema 之后；写库操作会二次确认",
    scripts: [
      { name: "db:push", fallback: "同步 Drizzle schema 到 db.sqlite（写库）" },
      { name: "db:migrate", fallback: "跑数据库迁移（写库）" },
      { name: "db:backup", fallback: "备份 SQLite（VACUUM INTO + 完整性校验）" },
      { name: "db:inspect", fallback: "只读查看库里的表 / 行数 / 迁移账本" },
    ],
  },
];

/** 剥 BOM / 统一换行。 */
export function normalize(source: string): string {
  return source.replace(/^\uFEFF/u, "").replaceAll(/\r\n?/gu, "\n");
}

/** 脚本文件头的第一段说明（优先文件头 `//`，其次紧贴文件头的 `/** … *\/`）。 */
export function firstCommentParagraph(source: string): string {
  const normalized = normalize(source);
  const lines = normalized.split("\n");
  let index = 0;
  /* 跳过 shebang / 空的头部 / 文件级指令（`// @ts-nocheck` 等）。 */
  while (index < lines.length) {
    const trimmed = (lines[index] ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("#!") || trimmed.startsWith("// @ts-")) {
      index += 1;
      continue;
    }
    break;
  }
  const first = (lines[index] ?? "").trim();
  let raw: Array<string> = [];
  if (first.startsWith("//")) {
    /* 文件头是连续 `//`：只收到第一行代码为止，别把后面函数上的 JSDoc 拼进来。 */
    for (let i = index; i < lines.length; i += 1) {
      const trimmed = (lines[i] ?? "").trim();
      if (trimmed.startsWith("//")) {
        raw.push(trimmed.replace(/^\/\/\s?/u, ""));
        continue;
      }
      break;
    }
  } else if (first.startsWith("/*")) {
    /* 文件头是块注释：只从**文件头这一块**里取，不在文件后半段找。 */
    const end = normalized.indexOf("*/", normalized.indexOf("/*", 0) + 2);
    if (end !== -1) {
      raw = normalized
        .slice(normalized.indexOf("/*"), end + 2)
        .replace(/^\/\*+/u, "")
        .replace(/\*\/$/u, "")
        .split("\n")
        .map((line) => line.replace(/^\s*\*\s?/u, "").trimEnd());
    }
  }
  const paragraph: Array<string> = [];
  for (const line of raw) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (paragraph.length > 0) {
        break;
      }
      continue;
    }
    paragraph.push(trimmed);
  }
  return paragraph.join(" ").slice(0, 600);
}

/** 读目标脚本文件头；读不到返回 null（不抛）。 */
export function scriptDescription(root: string, command: string): string | null {
  const match = /(?:^|\s)(?:node|tsx)\s+(?<file>[^\s&|]+)/u.exec(command);
  const rel = match?.groups?.["file"]?.replaceAll(/^["']|["']$/gu, "");
  if (!rel) {
    return null;
  }
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs)) {
    return null;
  }
  try {
    return firstCommentParagraph(fs.readFileSync(abs, "utf8"));
  } catch {
    return null;
  }
}
