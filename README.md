# HomeCards 家庭卡片库

本地优先、多端可同步的闪卡笔记软件。基本逻辑参考 Anki，针对家庭/亲子场景做了更自由的分区、收藏和背诵体系，并支持手机拍照裁剪快速录题。

## 主要功能

- **分区树**：任意深度的知识分区，支持新增、重命名、删除、搬家（改父节点）。点击分区只看该节点及子节点的卡片。
- **收藏与背诵解耦**：★ 收藏、📚 背诵是两个独立状态；设置里可开启「收藏时自动加入背诵」。
- **两种复习模式**：
  - 常规复习：以背诵牌组为准，按 SM-2 简化算法安排复习，每日新学数量可配置，跨设备汇总学习日志。
  - 临时复习（考前突击）：从高级筛选范围复制临时牌库，随机抽卡，只有「过 / 掌握」两个按钮，掌握即移出牌库，直到清空。
- **高级筛选**：按分区（树形层级展示）、卡片、标签组合筛选，筛选结果优先级最高；筛选生效时单击分区不会切换，双击行或点「跳转」才切换并清除筛选。
- **标签体系**：一张卡片多个标签，支持批量打标签、按标签筛选。
- **复习变形**：卡片可设置复习时交换正反面、正面只显示图片、指定文字挖空，用于单词卡、古诗词卡；显示背面后恢复完整内容。
- **图片建卡**：正反面均可拍照/上传、裁剪、预览；图片数量无上限，显示自适应，点击看大图，压缩尺寸可调。
- **源码编辑**：每个字段可切换 HTML / Markdown 源码编辑，方便导入 OCR 识别文本、手工微调高级格式。
- **涂鸦挖空牌型**：导入图片后选此牌型，在图片上自由涂鸦遮挡（画笔/橡皮/换色/粗细/撤销），正面显示遮挡、背面恢复原图。懒人式填空卡，不用手打文字。
- **快速录题**：手机端式页面，拍摄或上传题目图片后裁剪、预览、保存；自动记住上次分区，可选牌组类型（默认标准）。
- **多用户切换**：牌库内容（卡片、分区、图片）全员共用；收藏、背诵牌组、复习进度、学习日志按用户独立。首次启用时旧数据自动迁入「默认用户」。

## 快速开始

### 方式一：Windows 安装包（推荐给不懂电脑的成员）

到 GitHub Releases 下载 `HomeCards-Setup-xxx.exe`，双击安装，按提示下一步即可。安装后从开始菜单或桌面快捷方式启动。

### 方式二：源码启动

先安装 [Node.js](https://nodejs.org) 18 或更高版本，然后双击项目文件夹里的：

1. `1-安装依赖.bat`（只需第一次）
2. `2-启动HomeCards.bat`

### 方式三：Android APK

到 GitHub Releases 下载 APK 安装。也可在本机运行 `4-构建安卓APK.bat` 自行构建。

构建环境：**JDK 21** + **Android SDK Platform 36 / Build Tools 36**。脚本会自动使用 `D:\Android\jdk-21\jdk-21.0.13.1+2`（如果按此路径安装），否则用系统 `JAVA_HOME`。首次构建需要下载 Gradle 分发包，建议提前把 `gradle-8.14.3-all.zip` 放进 Gradle wrapper 缓存目录以加速。

## 数据存在哪里

一个普通文件夹就是知识库，结构如下：

```text
vault/
├── tree.json           分区树
├── note-types.json     牌组类型定义
├── settings.json       设置
├── cards/*.json        一卡一个 JSON 文件
├── assets/*            图片
├── reviews/*.jsonl     全局学习日志（兼容旧统计）
├── users/
│   ├── users.json      用户列表与当前用户
│   ├── <uid>/state.json   每人的收藏/背诵/调度状态
│   └── <uid>/reviews/  每人的学习日志
└── sync/               预留给同步层
```

首次启动会让你选择文件夹作为知识库（不选默认用 `D:\homeCard\vault`）。数据**只存在本地**，不会上传任何服务器。

浏览器预览模式下数据存在浏览器本地存储里，仅用于开发预览；正式录题请用桌面版或 APK。

## 两种模式

- **📖 预览模式**：原主界面，浏览/制卡/筛选全功能。
- **🧠 记忆模式**：只显示你订阅/加入背诵的分区与今日任务（蓝=新学、红=复习、绿=排队），分区展开状态会记住。点 ⚙ 可订阅分区、更换选项组（单词/常规/理解三套预设，含每日新学与新学/复习间隔）、暂停计划。点分区直接进学习。
- 顶栏「📖/🧠」按钮切换；设置里可改默认主页。

## 多端同步（本地点对点）

采用 **Syncthing** 点对点同步：数据只在你的设备间直传，**不经任何云端、无容量/限流限制**（10GB 级别也能同步，首次慢些）。版本冲突由 Syncthing 按修改时间+版本向量判断，冲突文件保留副本不丢失。

**懒人配置（家长做一次，孩子以后只点同步）：**
1. 电脑双击 `5-配置Syncthing.bat`：自动下载 Syncthing、生成配置、把 `vault` 设为共享文件夹，并打印**电脑设备 ID** 和 **API Key**。
2. 手机安装 **Syncthing-Fork** APK，与电脑**互相扫码添加设备**；电脑端把 vault 文件夹共享给手机，手机接受并选同一目录。
3. 两端 Syncthing 保持后台运行（建议仅 Wi-Fi / 仅充电同步）。以后 Syncthing 自动同步；也可在 App 顶栏点「🔄 同步」手动触发并看进度（需在同步设置里填 API Key / 地址 / 文件夹标签）。

**未来接家庭 NAS**：把 NAS 作为第三个设备加入 Syncthing 即可，App 侧设置不用改。

**关于云存储的调研结论**（供以后参考）：
- 腾讯云 COS：个人新用户有 50GB 标准存储免费包（6个月），但**外网下行流量约 0.5 元/GB**、请求另计费，且 COS 只存文件不做双向合并，自己做同步逻辑成本高。
- 坚果云：免费版每月约 1GB 上传 / 3GB 下载，图片多的知识库可能不够。
- 结论：当前选本地点对点最省事省钱；等有 NAS 或明确需要异地同步时再评估云方案。

## 打包与发布

### Windows 安装包

```bat
:: 双击 3-打包Windows安装包.bat，或命令行：
npm run pack:win
```

产物在 `release/` 目录，包含 NSIS 安装包和免安装便携版。

### Android APK

```bat
:: 首次会自动创建 android/ 项目，之后只同步前端
npm run apk:build
```

产物在 `android/app/build/outputs/apk/debug/app-debug.apk`，并会复制到 `E:\AI工作区\03_产出` 供交付。

### 发布新版本（GitHub）

统一流程：

1. 改 `package.json` 里的 `version`
2. `git add . && git commit -m "release: v0.x.x"`
3. `git tag v0.x.x && git push && git push --tag`
4. GitHub Actions 自动构建 **Windows 安装包 + Android APK** 并上传到该 Tag 的 Release
5. 如需同步到 Gitee 镜像，见下方「Gitee 镜像」

## Git 说明

项目当前只在本机 `D:\homeCard` 有 Git 仓库和历史提交，**没有配置远程仓库**，所以还没有推送到 GitHub。

首次推送到 GitHub：

```bash
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git branch -M main
git push -u origin main
```

提交身份用的是本机 Git 全局配置（`git config --global user.name / user.email`），如需改成自己的账号：

```bash
git config --global user.name "你的名字"
git config --global user.email "你的邮箱"
```

### Gitee 镜像（国内下载加速）

GitHub Release 在国内可能较慢，可把仓库镜像到 Gitee：

```bash
# 首次：在 Gitee 网页建一个同名公开仓库后
git remote add mirror https://gitee.com/<你的用户名>/<仓库名>.git
git push mirror main --force

# 以后每次发布后同步镜像
bash mirror-push.sh
```

`mirror-push.sh` 会把当前 main 分支和所有 tag 推到 Gitee。Release 附件（exe/apk）需手动从 GitHub 下载后传到 Gitee 发行版。

## 开发命令

| 命令 | 用途 |
|---|---|
| `npm run dev` | 浏览器预览（热更新） |
| `npm run dev:electron` | 桌面版开发模式（热更新） |
| `npm run build` | 类型检查 + 构建前端 |
| `npm start` | 启动桌面版（需先 build） |
| `npm run pack:win` | 打包 Windows 安装包 |
| `npm run apk:build` | 构建 Android APK |

## 常见问题

**预览页顶部显示「browser-vault」「打开」「切换知识库」是什么？**
那是桌面版的知识库文件夹入口。浏览器预览模式没有真实文件夹，数据存在本浏览器的 localStorage 里，所以这几个按钮点了没反应；新版本已把它们替换为「🧪 浏览器预览」标识，正式使用请装桌面版或 APK。

**点删除/跳转没反应？**
确认使用的是最新版本；所有确认弹窗已改为应用内弹窗，不依赖浏览器原生弹窗。

**卡片删不掉？**
示例卡只在全新知识库第一次初始化时写入一次，删光后不会复活。删除后立即刷新列表；如仍异常，看右下角提示信息。

**手机和电脑怎么同步？**
当前版本同步层未接入，先用 Syncthing 同步 vault 文件夹。APK 初版数据存在手机本地。
