# HomeCards（家庭卡片库）开发文档 v0.1

> 目标：一个本地优先、文件即数据、可在 PC 快速录题、手机只阅读与复习的"家庭版 Anki"。
> 文档日期：2026-12-03　｜　适用设备：Windows（主） + Android（次）

---

## 一、路线决策（结论先行）

| 候选项 | 评价 | 结论 |
|---|---|---|
| Flutter 一套代码双端 | Windows 桌面端生态偏弱、富文本编辑器要从零造，两天出框架风险高 | ✗ |
| 纯 Obsidian + 插件 | 手机"拍照→框选→存卡"体验是死穴，正是你抛弃 Anki 的原因 | ✗ |
| 原生 Anki 改造 | 数据模型锁死，动态层级/收藏解耦做不到 | ✗ |
| **Web 技术栈 + Electron(PC) / Capacitor(Android)** | 一套前端复用、富文本/图片压缩是浏览器原生能力、文件系统有适配层 | ✓ **采用** |

**最终路线**

- **前端**：TypeScript + React + Vite（一套代码，两端复用）
- **PC 壳**：Electron（有真实文件读写，用户拿到的是可安装的桌面程序）
- **手机壳**：Capacitor（后期把同一套前端打包成 APK，用 `@capacitor/filesystem` 访问同步目录）
- **存储**：普通文件（JSON + 图片），不是数据库 → Syncthing 直接同步、Git 直接版本控制
- **同步**：Syncthing 主力 + Git 保底（就是你踩坑帖验证过的组合）

**为什么这样选**：你的时间线极紧（12/3–12/4 出 PC 框架，12/5 就要实际录题）。Web 栈的富文本、canvas 图片压缩、表单交互全是现成能力，是唯一能在两天内交出可用 PC 版的方案；同时用"存储适配层"把文件系统抽象掉，前端 95% 代码将来手机端能直接复用。

### 三条铁律（贯穿全程）

1. **文件即数据**：不引入 SQLite 这类二进制库。所有内容是可读文件，Syncthing/Git 才能正确同步与回滚。
2. **每台设备只写自己的日志**：卡片编辑走"一卡一文件"；复习记录走"一设备一日志"。从根上减少同步冲突。
3. **先 PC 后手机，先只读后可写**：手机端 P1 只做阅读/复习，卡片只在 PC 增删改。

---

## 二、目录结构（vault = 一个普通文件夹）

用户选定一个文件夹作为"知识库"（例如 `D:\HomeCards\vault`），Syncthing 同步的就是它。

```
vault/
├── tree.json                 # 分区（命名空间）树：id / 父id / 名称 / 排序
├── note-types.json           # 牌组格式预设（正面/背面/备注等字段组合）
├── cards/
│   └── <card-id>.json        # 一张卡片一个文件（正文、类型、归属、收藏、调度字段）
├── assets/
│   └── <hash>.webp           # 图片（最长边 720，WebP，质量 80）
├── reviews/
│   └── <deviceId>.jsonl      # 追加式复习日志，每台设备只写自己的文件
├── sync/
│   └── <deviceId>.log        # 变更日志（可选，用于冲突裁决/迁移）
└── .git/                     # Git 保底版本控制（Syncthing 失控时救火）
```

**为什么一卡一文件**：500 张卡片就是 500 个小文件，Syncthing 按文件同步，两端同时改不同卡片零冲突；Git diff 可读；单文件损坏不影响全局。

---

## 三、数据模型（JSON Schema）

### 3.1 `tree.json` — 分区树

```json
{
  "version": 1,
  "nodes": [
    { "id": "n1", "parent": null, "name": "小学", "order": 0 },
    { "id": "n2", "parent": "n1", "name": "数学", "order": 0 },
    { "id": "n3", "parent": "n2", "name": "六年级下-分数除法", "order": 0 }
  ]
}
```

- 层级完全由 `parent` 决定，任意深度、任意名称、随时改父节点（改一个字段即可搬家）。
- 用户的需求"每一级非必须、可随时调整归属"天然满足。

### 3.2 `cards/<id>.json` — 卡片

```json
{
  "id": "c-7f3a",
  "type": "standard",
  "partition": "n3",
  "favorite": true,
  "front": "<p>甲数是乙数的 3/4…</p>",
  "back": "<p>解：设乙数为 x…</p>",
  "remark": "<ul><li>易错点：单位"1"找错</li></ul>",
  "images": ["assets/a1b2.webp"],
  "sched": {
    "ease": 2.5,
    "interval": 1,
    "due": "2026-12-06",
    "reps": 2,
    "lapses": 0,
    "lastReviewed": "2026-12-04"
  },
  "updated": "2026-12-04T09:12:00Z",
  "updatedBy": "PC-DESKTOP"
}
```

- `front/back/remark` 均为 **HTML 字符串**，对应富文本编辑区。
- `type` 指向 `note-types.json` 中的预设，决定编辑/阅读时显示哪些字段。
- `favorite` 与复习解耦：**收藏 = 进入复习池的开关**（周一晚上你逐题标记的就是它）。

### 3.3 `note-types.json` — 牌组格式预设（仿 Anki 笔记类型）

```json
{
  "types": [
    { "id": "standard",  "name": "标准题",   "fields": ["front", "back", "remark"] },
    { "id": "front_only","name": "仅正面",   "fields": ["front", "remark"] },
    { "id": "blank",     "name": "空白自由", "fields": ["front"] },
    { "id": "qa",        "name": "问答",     "fields": ["front", "back"] }
  ]
}
```

- P0 先做这 4 种；后期可加"填空(cloze)""图片遮挡""多选"等，前端按 `fields` 动态渲染编辑区。

### 3.4 `reviews/<deviceId>.jsonl` — 复习日志（追加写，不覆盖）

```jsonl
{"card":"c-7f3a","at":"2026-12-06T20:31:00Z","rating":"pass","interval":1,"due":"2026-12-07"}
{"card":"c-9d11","at":"2026-12-06T20:32:00Z","rating":"sure","interval":7,"due":"2026-12-13"}
```

- 每次复习**追加一行**，永不修改旧行 → 多设备合并只需拼接去重。

---

## 四、复习算法设计

### 4.1 今日任务的定义

> `favorite == true` 且 `sched.due <= 今天` 的卡片，一张卡算一个任务。

- 阅读模式进入某分区时，显示"今日任务数" = 该分区**及所有子孙分区**中满足上述条件的卡片数。

### 4.2 四个按钮 → 调度规则

| 按钮 | 语义 | 下次间隔 | ease 变化 |
|---|---|---|---|
| **过** | 正常，按记忆曲线自动算 | `reps==0 ? 1 : round(interval × ease)` | `+0.10`（上限 3.0） |
| **不确定** | 模糊 | 固定 2 天 | `-0.20`（下限 1.3） |
| **确定** | 记得 | 固定 7 天 | 不变 |
| **已掌握** | 很熟 | 固定 30 天 | `+0.15`（上限 3.0） |

- 四个按钮都会：`reps += 1`，写入一条 `reviews/<deviceId>.jsonl`，更新卡片的 `interval/due/ease`，然后切换到下一张。
- **"过"用 SM-2 简化曲线**（间隔随 ease 递增），其余三个按你指定的固定天数，完全符合你的描述。
- 后期可平滑升级到 FSRS（Anki 现主推），只需替换调度函数，数据结构兼容。

### 4.3 回顾流程

1. 在当前筛选条件 + 今日任务的双重判定下取出卡片集合。
2. **随机打乱**顺序，但保证集合内**全覆盖**（洗牌算法 Fisher–Yates）。
3. 逐张呈现：正面 → 点"背面"看答案/备注 → 四个按钮之一评分 → 下一张。
4. 每张卡的正/反面都可临时编辑（P1 手机端先只读，P2 再开放编辑）。

---

## 五、同步方案

### 5.1 Syncthing 配置

- PC：安装 Syncthing，共享 `vault` 文件夹。
- 手机：装 Syncthing-Fork，同一 WiFi 下配对，同步 `vault` 到手机存储（如 `/storage/emulated/0/HomeCards/vault`）。
- 外出用中继即可，无需公网 IP（已在踩坑帖验证）。
- **权限设计**：
  - PC：`vault` 为 `Send & Receive`（主库，可写）。
  - 手机：卡片/图片目录设为 `Receive Only`（只读，符合 P1 约束）；`reviews/` 目录允许手机写入自己的日志。
  - 若 Syncthing 不支持目录级区分，则整体 `Send & Receive`，由 App 在手机端**强制只读卡片**（UI 不提供编辑入口）。

### 5.2 Git 保底

- 在 `vault` 内 `git init`，每天或每次录题后自动 `git add -A && git commit -m "auto"`。
- Syncthing 出现"互相污染"时，用 `git log` / `git checkout` 回滚。
- 图片是压缩后的小文件，Git 仓库体积可控。

### 5.3 冲突处理

- 卡片：一卡一文件，两端改不同卡 → 无冲突；同卡同时改 → Syncthing 生成冲突副本 + Git 可回滚，人工裁决。
- 复习日志：一设备一文件 → 天然无冲突。
- 分区树/牌组预设：低频改动，冲突概率极低；冲突时按文件内 `updated` 时间戳取新。

### 5.4 手机端同步策略（P1，只读题库）

| 方向 | 内容 | 说明 |
|---|---|---|
| PC → 手机 | 卡片、图片、树、牌组预设 | 手机只读，不修改、不新增 |
| 手机 → PC | `reviews/<phoneId>.jsonl` | 复习记录回传 |
| 触发 | 手动"同步"按钮 + 进入 App 时检测 | P1 先手动，避免后台写冲突 |

---

## 六、功能规格

### P0 — 本周 PC 版（12/3–12/6）

| 功能 | 说明 | 优先级 |
|---|---|---|
| 选库 | 打开/新建一个 vault 文件夹 | 必须 |
| 分区树 | 新增/改名/删除/拖拽改归属；树形显示在左侧 | 必须 |
| 阅读模式 | 树形浏览，点分区逐级下钻，显示该分支及以下的卡片列表 | 必须 |
| 新增卡片 | 选牌组格式 → 填正面/背面/备注（富文本工具栏） | 必须 |
| 图片导入 | 本地截图/图片导入，canvas 压缩到最长边 720、WebP、质量 80 | 必须 |
| 富文本工具栏 | 加粗/斜体/下划线/颜色/字号/有序无序列表 | 必须 |
| 收藏标记 | 卡片列表/阅读界面一键收藏/取消 | 必须 |
| 牌组格式预设 | 4 种预设，新增卡片时可选 | 必须 |
| 今日任务数 | 分区节点旁显示收藏且到期的卡片数 | 必须 |
| 筛选器 | 跨分支勾选分区，显示每分区名+题数，确认后进入预览 | 次要（可次日） |
| 编辑 | 修改已有卡片正文/归属/格式 | 必须 |
| Git 自动提交 | 每次保存后自动 commit | 建议 |

### P1 — 手机端（12/13 前）

| 功能 | 说明 |
|---|---|
| 阅读模式 | 树形浏览 + 卡片列表 + 正反面查看（只读） |
| 回顾模式 | 今日任务 → 开始回顾 → 随机全覆盖 → 四按钮评分 |
| 收藏 | 阅读界面可标记收藏（写回卡片文件的一个字段） |
| 同步策略 | 手动拉取题库；回传复习日志 |
| 更新检测 | 检查 GitHub Releases，提示下载新 APK |

### P2 — 后续（插件化）

- OCR 自动框选题目、手写涂鸦、AI 生成答案/错因、填空题型、批量管理、多孩子 PIN 隔离。

---

## 七、关键实现要点

### 7.1 图片压缩（canvas）

```ts
async function compressImage(file: File, maxEdge = 720, quality = 0.8): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise(res => canvas.toBlob(b => res(b!), 'image/webp', quality));
}
```

- 错题以文字为主，720 边长通常够清晰；如实际看不清，把 `maxEdge` 调到 960 即可。

### 7.2 富文本编辑

- P0 用 `contenteditable` + `document.execCommand`（bold/italic/underline/foreColor/fontSize/insertOrderedList 等），两天内可落地。
- 保存时取 `innerHTML` 存入卡片 JSON。
- 已知 `execCommand` 被标记废弃但仍全浏览器可用；后期可无痛升级到 Tiptap（ProseMirror）。

### 7.3 平台存储适配层

```ts
interface VaultStorage {
  list(dir: string): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  append(path: string, line: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}
// PC: ElectronStorage（Node fs） / 手机: CapacitorStorage（@capacitor/filesystem）
```

- 核心逻辑（`core/`）只依赖这个接口，不碰具体平台 API → 前端通用。

### 7.4 项目骨架（建议）

```
homecards/
├── package.json               # vite + react + electron
├── electron/main.ts           # Electron 主进程：窗口 + fs 桥接
├── src/
│   ├── core/                  # 纯逻辑：模型、调度算法、筛选、合并（无平台依赖）
│   ├── storage/               # VaultStorage 接口 + 各平台实现
│   ├── ui/                    # React 组件
│   └── main.tsx
└── vite.config.ts
```

---

## 八、开发排期（按你的时间表）

| 日期 | 目标 | 交付物 |
|---|---|---|
| **12/3(四)–12/4(五)** | PC 框架：选库、分区树、阅读模式、新增卡片、图片压缩、富文本、收藏、牌组预设、今日任务数 | 可运行的 Electron 程序 |
| **12/5(六)** | 你实际录题：截图 → 导入 → 存卡；边录边验证压缩清晰度与录入速度 | 录好的题库 + 体感反馈 |
| **12/6(日)** | 阅读模式实战：腾讯会议逐题讲解，标记收藏 → 形成今日复习池 | 一批已收藏的卡片 |
| **12/7–12/12** | 筛选器、编辑、Git 自动提交；手机端阅读/回顾/同步/更新检测 | P0 收尾 + P1 完成 |
| **12/13(日)前** | 手机端联调：Syncthing 拉题 → 回顾 → 复习日志回传 | 两端可用 |

**两天出框架的关键取舍**：12/3–12/4 只做"能录题、能浏览、能收藏"的最小闭环；筛选器、编辑细节、Git 自动化放到周中。先把周六要用的东西做出来。

---

## 九、风险与取舍

| 风险 | 应对 |
|---|---|
| 两天工期紧，富文本/编辑器做不完 | 优先保证"能存正文 HTML"，工具栏先做最常用的 5 个 |
| 720 压缩后文字看不清 | `maxEdge` 做成可配置，默认 720，可临时调 960 |
| Syncthing 同步冲突 | 一卡一文件 + 一设备一日志；Git 保底可回滚 |
| 手机端 File System Access 限制 | 用 Capacitor 文件系统插件，绕开浏览器限制 |
| 卡片数据被锁死 | 纯 JSON + 图片文件，随时可用任何编辑器打开；提供导出 .apkg 后期可做 |

---

## 十、下一步

1. 确认路线（Electron + React + 文件即数据 + Syncthing/Git）。
2. 我可以按本文档直接生成 `homecards` 项目骨架（含 Electron 主进程、存储适配层、数据模型与调度算法的 TypeScript 实现），你拿去就能在 PC 上跑起来。
3. 你先确认 vault 文件夹放在哪（如 `D:\HomeCards\vault`），我据此写默认配置。
