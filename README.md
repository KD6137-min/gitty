# Gitty

一条贴在桌面上的 Git 分支雷达，支持横 / 竖两种形态：

- **横版**：约 6cm 高的深色毛玻璃横条贴在屏幕底部，时间轴横向（最新在右），分支为车道
- **竖版**：深色毛玻璃竖条贴在屏幕左侧，时间轴纵向（最新在上），分支为列，分支名按 `/` 水平分行

横 / 竖可随时切换：Linux 在系统托盘菜单里，Windows/macOS 用顶栏按钮；窗口会自动重新定位。

**1.1**：Windows 桌面版已可用（Tauri + WebView2 + 原生 Acrylic）；macOS 版已在 Mac 上适配（vibrancy + 菜单栏图标）；Linux/X11 本地版可用（贴主屏工作区，无系统级背景模糊时以深色叠层降级）。

## Windows 1.2.0（本地构建）

以 Ubuntu 1.1.6 的已验证代码为基线，保留本地包豪斯/长标签/合并历史改进，补全 Windows 随包 Node、多屏 DPI 吸附、单实例托盘和安全的动态端口服务。

- 安装包：`artifacts/windows-1.2.0/`（EXE 或 MSI 选一种）。
- 构建：`npm ci`，然后 `npm run windows:build`。
- 版本来源、安装/测试/排错：[Windows 1.2.0 说明](docs/windows-1.2.0.md)。
- 这是本地整合版，尚未向 GitHub 发布。

## 界面

- 本地提交：实心彩色小圆点
- 远端提交：空心圆环，与本地同心；环内镂空，线不穿环
- 本地与远端共有：大圆套小点；只有远端：空环；只有本地：小点
- 玻璃带：覆盖本地与远端的分歧区，merge-base 留在框外
- Tag：提交上方三角 + 标签名
- rebase / cherry-pick：旧副本和新提交用虚线 + `rebase` 标注关联（按 author time、作者、标题匹配）
- 顶部时间轴：release / tag 实心点，可吸附；当前位置为分支色菱形
- 新提交 1s 点亮 + 「N 个新提交」提示

## 功能

- 横 / 竖两种形态，运行时一键切换（竖版时间轴竖直、分支名按 `/` 分行）
- 风格切换：顶栏「包豪斯 / 原版」按钮，随时切换并记忆选择（包豪斯为纸面、黑规线、红蓝黄三原色）
- 系统托盘菜单（Linux）：显示 / 隐藏、横版 / 竖版、隐藏已删除分支（默认隐藏；只隐藏没有当前 ref 的历史侧链，已合并但仍有 ref 的分支保留；不影响 Git 数据）
- 窗口移动：拖顶栏可把横条 / 竖条拖到任意显示器，松手后按落点自动吸附到该屏的上/下边（横版）或左/右缘（竖版）并记住；竖版默认半屏宽，拖内侧边可调宽
- 本地 / 远端视角切换（0.5s 过渡）
- 聚焦模式：点击分支名或提交点；显示汇入分支名；方向键切换（上下切车道、左右切同车道相邻分支）；点击外部或 Esc 退出
- 提交详情：双击提交点查看作者、时间、提交信息、文件增删
- 工作区状态：已暂存 / 未暂存 / 未跟踪计数
- Windows 系统托盘：左键菱形显示/隐藏；右键横竖切换、隐藏已删除分支、重置位置、退出 Gitty
- 仓库切换：点击路径下拉，最近仓库持久化；可手动输入路径（支持 `~`），或从系统文件管理器选择文件夹
- FETCH 手动拉取；AUTO 每 60 秒自动 fetch（记忆开关）
- 快捷键：`T` 视角、`F` 聚焦、`R` 刷新、`End` 回到最新、`Esc` 退出聚焦
- 只读：不执行 checkout / push / rebase 等写操作

## 桌面版

窗口：无边框、透明、跳过任务栏、置底不抢焦点；横版贴在任意显示器工作区的上边或下边（全宽×6cm），竖版贴左缘或右缘（macOS 6cm 宽；Windows/Linux 默认半屏宽，可拖内侧边调整）。Windows 使用原生 Acrylic，macOS 使用 vibrancy。Linux/X11 用 RandR + `_NET_WORKAREA` 定位，并按显示器分别吸附；Linux 托盘菜单提供横/竖切换和“隐藏已删除分支”（默认开启，只影响绘制）。X11 没有通用的窗口背后模糊 API，因此改用不透明深色底 `#1e1e1b`（透明窗口在软件合成下会逐渐累积变暗），内层的虚焦层级、玻璃带与点线语义保持不变。

```powershell
npm install
npm run tauri:dev      # 开发运行
npm run windows:build # Windows：校验 Node、测试并生成 EXE/MSI
```

构建前置条件：

- Node.js 24 LTS（安装包已内置，无需用户单独安装）
- Rust（rustup，MSVC toolchain）
- Visual Studio Build Tools（C++ 工作负载 + Windows SDK）
- WebView2 Runtime（Win10/11 通常已自带）

Linux（X11）前置条件：

```bash
sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev \
  libayatana-appindicator3-dev librsvg2-dev libssl-dev \
  libxdo-dev libdbus-1-dev build-essential pkg-config
npm install
npm run tauri:dev
```

Linux release 打包前会额外拉取随包 Node 运行时（不提交到仓库，约 100MB）：

```bash
bash scripts/fetch-node.sh
npm run tauri:build -- --bundles deb
```

安装包会自带 `gitty-node` sidecar，优先于系统 Node；开发模式仍使用系统 `node`。

## 浏览器版

```powershell
npm run demo           # 打开 demo/showcase
# 或指定仓库
npm run dev -- --repo=C:\path\to\repo
```

打开 http://localhost:4173，每 2.2 秒刷新。

## 演示仓库

```powershell
bash scripts/build-demo.sh
```

生成 `demo/showcase`（被观察仓库）、`demo/origin.git`（模拟远端）、`demo/contributor`（模拟另一位开发者），包含多次合并、双向分歧、远端独有与本地独有分支。

## 结构

```
server.mjs           零依赖 Node 服务：git 读取 + status/tags/commit/fetch/仓库切换 API
public/              前端（原生 JS + SVG，无框架）
src-tauri/           Tauri 桌面壳（Rust）：窗口、Acrylic、贴底
scripts/build-demo.sh 演示仓库构建脚本
```

## 已知边界

- 图上展示 150 条提交；远端归属与领先/落后计数使用本机 Git 可用的完整历史，浅克隆仍受本机历史范围限制
- rebase 副本注释是基于 author time + 作者 + 标题的启发式提示，不改变真实分支指针
- 远端实线按真实 Git 父子关系连接唯一节点位置，包含合并的第二及后续父提交
- 没有 upstream 的本地分支不画玻璃带（无远端可比较）
- Stash 不展示（只读定位）

## License

MIT © 2026 KD6137-min


### Windows 1.2.1：fetch 自动回退

GitHub SSH 连接/认证失败时，Gitty 会临时通过 HTTPS 重试一次，不改 origin 或 push 配置。手动 FETCH 和 AUTO 均生效，界面显示回退结果。完整说明见 `docs/windows-1.2.1.md`；本地安装包在 `artifacts/windows-1.2.1/`。

### Windows 1.2.2：车道布局修复

修复首次显示图区域时错误使用 200px 高度的问题；横版车道最小间距提高到 32px，溢出可滚动，并保留无变化时不重绘。详见 `docs/windows-1.2.2.md`。

### Windows 1.2.3：真实分支状态与自动远端检查

圆圈、领先/落后计数改用完整 Git 祖先关系，不再遗漏 merge 的第二父分支，也不再按相似提交移动分支位置。默认 AUTO 每 60 秒 fetch，显示最近检查时间及失败状态。详见 `docs/windows-1.2.3.md`。

### Windows 1.2.4：分支尖端与合并线修复

移除共享远端历史在不同车道上的重复投影，所有提交实线连接真实父子节点；标签增加尖端引线，不同本地/上游位置显示短哈希。详见 `docs/windows-1.2.4.md`。

### Windows 1.2.5：简化标签

按使用反馈移除分支标签短哈希和虚线引线，保留同步状态及悬停详情；真实提交连线修复不变。详见 `docs/windows-1.2.5.md`。Windows 源码在 `windows/1.2.5` 分支维护，不覆盖 macOS 主线。

### Windows 1.2.6：保留尖端刻度

根据使用反馈恢复分支实际节点上的短刻度，继续去掉标签短哈希和虚线引线。详见 `docs/windows-1.2.6.md`；源码沿用 `windows/1.2.5` 分支。

### Windows 1.2.7：真实更新路径与合并语义

沿真实父子关系（含合并的第二父提交）把上游更新连续画在本地分支车道；菱形区分合并提交，“共”提示当前可见更新路径重叠。线条交叉不代表合并。尖端改为节点内右向三角形，标签不显示同步状态追加文字，不加回短哈希或虚线。详见 `docs/windows-1.2.7.md`。

### Windows 1.2.8：尖端恢复短刻度

撤销 1.2.7 的右向三角形，恢复尖端短刻度；合并节点仍用菱形。继续保持真实父子连线与“共”标记，分支名不再带“已同步”或领先/落后计数。详见 `docs/windows-1.2.8.md`。

### Windows 1.2.9：横版车道适配窗口

能放下的车道按窗口高度压紧，不再因为固定 32px 行距产生多余上下滚动；分支特别多时保留滚动以避免重叠。详见 `docs/windows-1.2.9.md`。

### Windows 1.2.10：合并分道与密集标签

合并提交的不同父链不再错误共用一条车道；密集横版分支名按实际字形避让，并扩展画布保留完整标签；远端检查时间不再常显，图例点外关闭。已在 PaperCraft 实际历史验证，详见 `docs/windows-1.2.10.md`。
