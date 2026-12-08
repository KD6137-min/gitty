# Gitty 1.2.0 · Windows 桌面版

## 安装与使用

- 推荐 `Gitty_1.2.0_x64-setup.exe`：按当前用户安装，无需管理员权限。
- 也提供中/英文 MSI；**选择一种安装方式即可，不要混装 EXE 和 MSI**。更新旧版前请从托盘退出 Gitty。
- 支持 x64 Windows 10/11；需要 Git for Windows 和 Microsoft Edge WebView2 Runtime。安装器可联网引导安装 WebView2；离线机器请预先准备该运行时。
- 已携带 Node.js 24.23.0，不需要额外安装 Node、Rust 或 Visual Studio。
- 安装后首次点击左上角路径框 →「浏览…」选择仓库。也可输入带空格/中文的路径。
- 左键托盘菱形：显示/隐藏；右键：横竖切换、隐藏已删除分支、重置窗口位置、退出。
- 拖动顶栏到目标显示器：横版吸附上/下边，竖版吸附左/右边；竖版内侧边缘可以调宽。位置、方向、宽度会记忆。
- 顶栏可切换深色玻璃/包豪斯两套风格、本地/远端视角。`T` 切换视角，`F` 聚焦，`R` 刷新，双击提交查看详情。
- FETCH 仅更新远端跟踪引用（`git fetch --all --prune`），不执行 checkout、merge、reset、push；AUTO 开启后每 60 秒 fetch。首次建议先在终端配置好 Git 的 SSH/凭据。
- 窗口定位为桌面雷达，不长期压在其它应用上方；关闭窗口会隐藏到托盘，真正退出请用托盘菜单。

## 版本来源与取舍（2026-12-05 核实）

| 来源 | 版本/提交 | 处理 |
| --- | --- | --- |
| GitHub Windows Release | v1.0.0 | 下载 EXE/MSI 留作参考，不拿旧二进制补丁升级 |
| 实际使用的 Ubuntu Release | Gitty_1.1.6_amd64.deb，位于 v1.0.0-macos | 解包比对：server.mjs、app.js、style.css 的 Git blob 与 27e1d9a 完全一致 |
| 最新远端 main | 026c4f3（v1.1.7-macos） | 已 fetch，并归档源码；主要是 macOS 专用适配与删除竖版，不整体覆盖 Windows |
| 本地 main | 881a00c，另有未提交的 Windows 改造 | 保留全部 4 个本地提交及已有修改，补全测试和打包 |

这是一份**本地构建的 Windows 1.2.0**，不是声称 GitHub 已经发布了 1.2.0。没有推送分支、打标签或发布 Release。

## 保留的 Ubuntu 体验

- 本地实心点、远端空心环、共有提交环套点；分歧带、标签、聚焦、提交详情。
- 默认隐藏已删除分支，保留仍有 ref 的分支和有意义的合并历史。
- 数据不变不重建 SVG，降低闪烁；工具提示、图层虚焦和本地/远端切换。
- 横/竖两种布局、跨屏拖动吸附、显示器和边缘位置记忆。
- 额外保留本地改进：包豪斯主题切换、长分支名避让、rebase 副本收拢、远端合入提交保留。

## Windows 专项补强

- 自带校验过 SHA256 的 Node sidecar，安装目录只读时也能正常运行；用户配置写入用户数据目录。
- Git 自动发现支持 PATH、Program Files、用户安装目录，亦可用 `GITTY_GIT` 指定路径；子进程不弹黑框。
- 服务绑定动态回环端口，不抢占固定 4173；桌面 API 随机令牌和 Origin/Host 校验，禁止其它网页跨源操作。
- 单实例、退出清理服务进程、服务启动日志与可见错误提示。
- 原生按显示器工作区定位，避免压住任务栏；DPI/负坐标/小屏几何测试，拖动时不强制拉回。
- 图形内容指纹：linked worktree 或文件监听失效时，轮询仍能发现提交变化；工作区状态变化不会无谓重绘图形。
- 修复 detached HEAD、空仓库、中文/空格/重命名文件详情、畸形请求导致服务异常等边界。

## 自行构建与测试

需要 Node 24、Rust stable MSVC、Visual Studio C++ Build Tools 和 Windows SDK：

```powershell
npm ci
powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1
```

脚本自动下载并校验 Node sidecar，运行 Node 与 Rust 测试，构建 NSIS/MSI，并将安装包及 SHA256SUMS.txt 放在 `artifacts/windows-1.2.0/`。已有校验过的 sidecar 时可加 `-SkipRuntime`。

额外浏览器 UI 回归（使用本机 Edge）：

```powershell
npm install --prefix .tools/browser playwright
node scripts/smoke-ui.mjs
```

UI 截图在 `artifacts/smoke/`。原有修改分别保存在 `.backup-windows-20261203/` 和 `.backup-windows-20261205/`；下载的参考安装包和远端源码归档在 `downloads/reference/`。

## 本机验收记录

- Node 自动测试：12 项通过（含服务集成子测试）。
- Rust 原生几何测试：3 项通过。
- Edge UI 回归：深色/包豪斯、本地/远端、主题记忆、横竖布局、短窗口选仓菜单、不重绘轮询、合并历史和拓扑排序通过。
- MSI 行政解包成功；不是覆盖安装到你现有应用目录，也未改动你现有用户配置。
- 从解包后的程序启动，移除 PATH 中的 Git/Node 后，仍能使用内置 Node 和自动发现 Git。
- 真正 WebView2 窗口和系统托盘验证通过：工作区/DPI 尺寸、半屏竖版、单实例、左键显示隐藏、菜单横竖切换、主题下调宽入口、分支过滤记忆、重置位置、正常退出后 Node 清理。
- 未覆盖的环境：所有真实混合 DPI/多屏热插拔组合、无 WebView2 的离线机器、旧版就地升级/卸载全流程。

可重复原生测试（需先退出当前 Gitty，并已安装上述 Playwright 工具）：

```powershell
msiexec /a "artifacts\windows-1.2.0\Gitty_1.2.0_x64_en-US.msi" /qn TARGETDIR="D:\Assets\Proj\Gitty\artifacts\install-smoke"
node scripts/smoke-native.mjs
```

测试使用独立的 `GITTY_DATA_DIR` 绝对路径，同时隔离配置、日志和 WebView2 数据；常规启动不设置该变量即可沿用正常用户配置。其它解包路径可用 `GITTY_SMOKE_EXE` 指定 exe。原生测试结果保存在 `artifacts/smoke/native-smoke-results.json`。

## 排错与限制

- 用户数据和日志通常位于 `%APPDATA%\com.gitty.radar\`：`server.log`、`.recent-repos.json`、`windows-dock.json`。如当前系统重定向了 AppData，以实际用户数据路径为准。
- 没找到 Git：安装 Git for Windows 后重启 Gitty，或设置 `GITTY_GIT` 为 git.exe 完整路径。
- 窗口跑到看不见的屏幕：右键托盘 →「重置窗口位置」。
- 包未做商业代码签名，Windows SmartScreen 可能提示未知发布者；可用同目录 SHA256 清单核对文件。SHA256 只能核对文件一致性，不等同于签名。
- 保留最近 150 条可达提交的雷达定位；不是完整 Git 客户端，不替代终端处理提交、合并冲突等工作。
- 自动化几何测试不能替代每一种真实多显示器/DPI/任务栏组合的人工检查。
