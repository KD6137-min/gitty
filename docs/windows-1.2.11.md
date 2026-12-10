# Gitty Windows 1.2.11 — 双仓并排

本地 Windows 构建；未签名，未自动发布 GitHub Release。Windows 分支 `windows/1.2.5`；macOS/Linux 的原始单仓入口不变。

- 在同一个底边窗口中左右并排展示两个仓库；拖动中间分隔条调整宽度，比例保存在本机。
- 左右仓库分别选取目录、查看图形和提交、执行 fetch；仓库选择保存在本机用户数据目录 `.split-repos.json`，重启后恢复。
- Windows 单仓视图可通过 `2 REPOS` 返回双仓，双仓顶部可切换单仓。

## 验证

`npm test`、`cargo test --release --locked --manifest-path src-tauri/Cargo.toml --features tray`、`node scripts/smoke-split.mjs`，以及 Windows 原生安装检查。安装包位于 `artifacts/windows-1.2.11/`。
