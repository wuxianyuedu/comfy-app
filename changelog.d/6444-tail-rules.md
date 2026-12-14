## Changed

- **`typescript/no-dynamic-delete` 9 处归零**：setState updater 里的 6 处改用 `omitKey()`
  （`Reflect.deleteProperty` 的裸调用语句会被 `check-react-updater-purity` 判红），
  局部对象 1 处直接用 `Reflect.deleteProperty`，`WorkflowLibraryList` 两处 toggle 顺手收成三元。
- **`typescript/use-unknown-in-catch-callback-variable` 1 处归零**：`scripts/dev-launcher.mjs` 的
  `.catch(cb)` 在 `.mjs` 里没法给参数注解 `unknown`，改 `try/catch`。
- 挂账名单删掉这两份数据件，`LEDGERED_RULES` 14 → 12，`ZERO_RULES` 补登两条，台账摘掉登记。
