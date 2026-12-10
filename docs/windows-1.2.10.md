# Gitty Windows 1.2.10 — 合并分道、图例与密集标签

2026-12-10 本地构建；未签名，未自动发布 GitHub Release。

- PaperCraft 的 `8296ddb`（光标跳动修复）通过第二父提交合并进 `a0dd957`（prototype）。不同链即使历史时间区间不重叠，也不能共享合并节点的车道；实线仍严格连接真实父子提交，合并显示为菱形。
- 横版标签避让不再被原 SVG 右边界截断；自动扩展可滚动的画布。细小的真实字形交叠也会避让，当前分支和 main 名称优先保持在原尖端旁。分支尖端仍只保留短刻度，不增加引线。
- FETCH 检查时间不再常显在图例旁；Windows 仍保留无障碍状态与 FETCH 悬停提示。图例打开后点击其它位置（包括会阻止事件冒泡的仓库菜单）或按 Esc 关闭。

## 验证

`npm test`、`node scripts/smoke-ref-geometry.mjs --repo=D:/Projects/Active/PaperCraft`（只读）、Windows 构建与原生安装。安装包位于 `artifacts/windows-1.2.10/`。Windows 分支为 `windows/1.2.5`，不覆盖 macOS `main`。
