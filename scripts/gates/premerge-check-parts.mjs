/**
 * @param {string[]} argv
 * @returns {{json: boolean, only: string | null, skip: Set<string>, light: boolean, full: boolean, unknown: string[]}}
 */
export function parseArgs(argv) {
  /** @type {{json: boolean, only: string | null, skip: Set<string>, light: boolean, full: boolean, unknown: string[]}} */
  const out = {
    json: false,
    only: null,
    skip: new Set(),
    light: false,
    full: false,
    unknown: [],
  };
  for (const a of argv) {
    if (a === "--json") {
      out.json = true;
    } else if (a === "--light") {
      out.light = true;
    }
    /* `--full` 是**显式**写出默认档的那一枚：行为与不给它逐字相同，但「我加了全套」这句话
     * 从此有判据可依（AGENTS.md 与 ship Skill 多处写着它 —— 入口不认它却不报错，
     * 是相关记录的立案根因）。冲突与档位判定在 `main()` 里做。 */
    else if (a === "--full") {
      out.full = true;
    } else if (a.startsWith("--only=")) {
      out.only = a.slice("--only=".length);
    } else if (a.startsWith("--skip-")) {
      out.skip.add(a.slice("--skip-".length));
    }
    /* 没有 else 的那些年：一条拼错的旗标既不报错也不生效，于是「我跑的是全套」这句话
     * 没有任何依据 —— 而这一档恰恰是被当作「本地全套凭证」用的。退 2 是这里唯一的
     * 诚实读数：没跑起来 ≠ 跑了且绿。 */
    else {
      out.unknown.push(a);
    }
  }
  return out;
}
