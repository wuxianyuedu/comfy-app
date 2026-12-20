/**
 * 这一行里出现了**会被误当成 shell 语法**的东西 —— 给出一条用户看得懂的提示。
 *
 * 为什么需要它：解析器不解释 `;` `|` `>` `&` `$(…)` `%VAR%`（见 `parseConsoleLine`
 * 的文件头），于是 `node -v && pnpm -v` 会变成「`node` 带上 `-v` `&&` `pnpm` `-v`
 * 四个参数」。**实测** `node` 会静默忽略多余参数、以退出码 0 结束 —— 界面上看起来
 * 一切正常，而用户以为跑过了两条命令。这是最坏的一种「看着对、其实不是你要的」，
 * 所以要在提交前说出来，而不是等他自己发现结果不对。
 *
 * 判据是**提示**不是拒绝：这些字符在某些命令里是合法实参
 * （`echo "a|b"`、`git log --format=%H`），拒绝会连带挡掉正当用法；
 * 「提醒一句」的成本远低于「排查为什么只跑了一半」。
 *
 * 返回 null 表示没看到可疑形态。返回值里带上**命中的具体片段** ——
 * 一句泛泛的「含有特殊字符」用户不知道该改哪里。
 */
export function shellSyntaxWarning(line: string): string | null {
  const raw = line.trim();
  if (!raw) {
    return null;
  }
  /** 命中片段（去重、保持首次出现顺序，便于文案里逐个点名）。 */
  const found: Array<string> = [];
  const hit = (fragment: string) => {
    if (!found.includes(fragment)) {
      found.push(fragment);
    }
  };
  /* 逐字符扫一遍：每个控制符只需判一次，比叠一串互相干扰的正则好读也好测。
   * 引号**不参与**这里的判断 —— `echo "a|b"` 里的 `|` 确实是普通字符，
   * 而本函数是「提醒」不是「拒绝」，多提醒一句的代价远低于漏提醒。 */
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === ";") {
      hit(";");
    } else if (ch === "|") {
      hit("|");
    } else if (ch === ">") {
      hit(">");
    } else if (ch === "<") {
      hit("<");
    } else if (ch === "&") {
      hit("&");
    } else if (ch === "`") {
      hit("`…`（命令替换）");
    } else if (ch === "$" && (raw[i + 1] === "(" || raw[i + 1] === "{")) {
      hit("$(…) / ${…}（变量展开）");
    }
  }
  /* Windows 形态的 `%VAR%`：必须成对出现才算（`git log --format=%H` 的单个
   * `%H` 不是变量展开，不该被点名）。 */
  if (/%[A-Za-z_][A-Za-z0-9_]*%/.test(raw)) {
    hit("%VAR%");
  }
  if (found.length === 0) {
    return null;
  }
  return (
    `这行里有 ${found.join("、")} —— 控制台**不经过 shell**，它们会被当成普通参数` +
    `（例如 \`a && b\` 只会执行 a，退出码还可能是 0）。要串联多条命令请写进一个小脚本。`
  );
}
