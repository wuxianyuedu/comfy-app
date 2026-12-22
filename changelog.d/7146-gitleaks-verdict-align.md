## Fixed

§13.5.32 的密钥扫描裁决与仓里那把按需 gitleaks 全历史扫描两处说法相反（前者写「不引入 gitleaks…不引第二把尺」，后者是一份 `run: false` 的按需脚本），已改成一处出处说清：

- 规范 §13.5.32 改写该条：「不引入」的准确含义是不进 CI 常驻第二道闸（日常判决只有 `check-tracked-secrets.cjs` 那三类形状表 / `PREFIX_SHAPES`）；按需人工档另有一把 `check-secrets-history.mjs` 的 gitleaks 全历史扫描（`quality-gate.mjs` 的 `secretsHistory`，`run: false`，执行者登记在 `scripts/gates/.on-demand-duties.json` 的 `secrets-history` 行），只补「历史上提交过、后来删掉仍在仓里」那一格；两把尺的分工与复评触发各归各（形状缺口扩 `PREFIX_SHAPES`，白名单只改 `.gitleaks.toml`）。
- `.gitleaks.toml` 白名单收紧成**最窄锚定**：删掉两条无界子串正则（`LLM_API_KEY=` 会把 `api_key: LLM_API_KEY=<真凭据>` 那一行一起放走；`probe-2363-b-stage` 会放走带了随机后缀的写法），改成正则整串锚定与 `regexTarget = "line"` 的整行锚定；删掉两条按整笔提交豁免的 `commits` 条目（改为按值锚定，实测全历史仍 0 命中）。
- `scripts/gates/check-secrets-history.mjs` 文件头写明与 §13.5.32 的关系与白名单口径（不互抄两套规则源）。
- 顺手核过两套名单的关系并写进同一节：`PREFIX_SHAPES` 是**形状名单**（哪些形态算凭据），`.gitleaks.toml` 是 **gitleaks 默认规则 + 白名单**（哪些已核实不是凭据）——两份东西回答两个不同的问题，刻意不互抄，不是互相矛盾的两套。
- 用例 `tests/check-secrets-history.test.ts` 补三条守卫：正则必须 `^…$` 整串锚定、不许 `commits = […]` 整笔豁免、每块 allowlist 都要有 `description`。
