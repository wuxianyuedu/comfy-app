/**
 * 把 `ensureSchemaCurrent` 的结果翻成给用户看的行。
 *
 * 收在这里而不是三个入口各写一份：dev / start / 启动器要讲的是同一件事，
 * 分散写必然分叉（这个仓库吃过太多次两处口径不一致的亏）。
 *
 * @param {{ state: string, detail?: string }} result
 * @returns {{ level: "info" | "warn", lines: string[] } | null} null = 无需打印
 */
export function schemaNotice(result) {
  switch (result.state) {
    case "ready": {
      return null;
    }
    case "synced": {
      return {
        level: "info",
        lines: ["数据库 schema 已自动同步到当前版本（这次改动不涉及丢数据）。"],
      };
    }
    case "missing": {
      return {
        level: "warn",
        lines: [
          "数据库表还没建，且自动建表没能完成（库文件缺失 / 不可写 / 起不了 drizzle）——真实业务页面会 500。",
          "先执行：pnpm db:push（见 docs/standards/launch-and-build.md §9.1）",
        ],
      };
    }
    case "stale": {
      return {
        level: "warn",
        lines: [
          `数据库结构与当前 schema 不一致，自动同步没能完成：${result.detail ?? "原因未知"}。`,
          "先执行：pnpm db:push（它带 --force，会自动执行「会丢数据」的语句，",
          "请先确认这次 schema 变更确实可以丢弃那些数据）",
        ],
      };
    }
    default: {
      return {
        level: "warn",
        lines: [
          `schema 自检没能完成：${result.detail ?? "原因未知"}。`,
          "必要时手动跑一次：pnpm db:push",
        ],
      };
    }
  }
}
