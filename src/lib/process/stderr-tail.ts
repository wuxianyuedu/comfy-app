/** stderr 尾部截断（纯叶子）：把子进程的 stderr 攒成一段有上限的文本，供错误消息与日志用。
 *
 * 为什么单独一份：`server/film/compose-film.ts` 与 `server/codefilm/render-*.ts` 都要它，
 * 而 compose-film 会拖进仓储 → `~/server/db` → `~/env` 那条链。执行器（尤其要在纯 Node
 * 下被冒烟脚本 import 的 Blender 执行器）不该为一行截断去背数据库依赖。
 */

/** 攒 stderr 并只保留尾部 `maxChars` 个字符（默认 256 KiB，够放一条完整 traceback）。 */
export function createStderrTailSink(maxChars = 256 * 1024): {
  sink: (chunk: Buffer) => void;
  text: () => string;
} {
  const parts: Array<string> = [];
  let total = 0;
  return {
    sink: (chunk: Buffer) => {
      const text = chunk.toString();
      parts.push(text);
      total += text.length;
      while (total > maxChars && parts.length > 1) {
        const dropped = parts.shift();
        total -= dropped?.length ?? 0;
      }
      if (total > maxChars && parts.length === 1) {
        const only = parts[0] ?? "";
        parts[0] = only.slice(only.length - maxChars);
        total = parts[0]?.length ?? 0;
      }
    },
    text: () => parts.join(""),
  };
}
