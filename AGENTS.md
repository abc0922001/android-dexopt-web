# Android Dexopt Studio Web — AI Agent 指南

本文件旨在讓接手的 AI Agent 能在最短時間內精確掌握專案架構、底層原理、核心模組職責與開發規範，省去無謂的探索時間。

---

## 1. 專案概述與架構定位（Overview & Architecture）

`Android Dexopt Studio Web` 是一套**純前端、零後端（Pure Client-side, Zero Backend）** 的 Android ART (Android Runtime) Dexopt AOT 編譯效能管理工具。

### 核心運作機制：
1. **WebUSB 直連：** 透過瀏覽器的 WebUSB API 與 `@yume-chan/adb` (Tango ADB) 實作 ADB 協定，在不需要電腦安裝 ADB 指令列工具的情況下，直接透過瀏覽器與手機溝通。
2. **純靜態部署：** 專案構建後為純靜態 HTML/JS/CSS，部署於 GitHub Pages。
3. **100% 離線運作支援（PWA + Service Worker）：** 
   - 透過 `public/sw.js` 實作 Cache-First / Stale-While-Revalidate 與導航離線快取。
   - 使用者在平板／電腦無 Wi-Fi、無行動網路的環境下，仍可直接開啟網頁，透過 USB 線對手機執行所有 AOT 指令（WebUSB 操作完全在本機 USB 控制器運作，不依賴網路）。
4. **示範模式（Demo Mode）：** 內建模擬裝置資料與指令回傳，無需硬體設備即可在任何瀏覽器完整測試所有 UI 與編譯邏輯。

---

## 2. Android ART 與 Dexopt 領域知識（Domain Knowledge）

### 什麼是 Dexopt / ART AOT？
Android 應用程式打包為 APK 時內含 Dalvik Bytecode (`.dex`)。Android Runtime (ART) 在執行時可透過 AOT (Ahead-of-Time) 編譯將 Dex 字節碼預先編譯為本機機器碼（ELF / OAT），大幅減少 JIT 運行時開銷與掉幀，提升啟動速度與流暢度。

### 編譯過濾器（Compilation Filter / Mode）：
- `everything`：**極致全量編譯**。連同靜態初始化子（`<clinit>`）與超大方法全數編譯為機器碼。適合短時高頻、未達 Profile 寫入門檻或無 `.dm` 的中小型工具，但對大型應用容易造成 `.art`/`.odex` 膨脹、破壞 4KB 頁面局部性並推高 ZRAM 飽和度。
- `speed`：**高階完整方法編譯**。將 App 的所有方法編譯為機器碼（避開 `<clinit>` 無謂編譯），啟動快且不依賴 Profile。
- `speed-profile`：**設定檔引導編譯（Profile-guided）**。僅編譯熱點代碼（Hot Code），為大型應用最佳頁面局部性與空間平衡標準。若 App 剛安裝尚無 profile，系統常會自動退回 `verify`。
- `verify` / `run-from-apk`：**僅校驗或未編譯執行**。不進行機器碼 AOT 編譯，運行時仰賴 JIT 解釋執行。
- `quicken` / `vdex`：輕度最佳化，僅進行部分 DEX 操作碼優化。

### 核心 ADB 指令對應：
- 單一 App 編譯：`cmd art compile -m <mode> [-f] <package>`（Android 14+ SDK 34+ 優先，若缺少 `art` 服務自動回退 `cmd package compile` 與 `pm compile`）
  - `-f` (force)：強制重新編譯（即使系統認為已是該狀態）。
  - 無 `-f`（快速 AOT 模式）：若 App 已滿足條件則跳過，專門針對 `verify` 快速拉升至 `speed` 或 `speed-profile`。
  - `--secondary-dex`：針對具備可編譯次要 DEX 的套件同步編譯（`verify` 降級模式時對應使用 `-m verify`）。
- 過度編譯降級瘦身（Smart AOT）：
  - **大型活躍套件降級**（目前為 `everything` / `speed`）：直接執行 `cmd package compile -m speed-profile -f <package>`（**嚴禁**加 `--reset` 或 `-c`），藉由 `-f` 覆寫縮小 `.odex`/`.art` 同時保留本地 `.prof` 熱點。
  - **冷門非系統過度編譯套件**（目前為 `everything`）：執行 `cmd package compile -m verify -f <package>` 回收機器碼空間。
- 全機極速批次編譯：`cmd package compile -m <mode> -f -a`（全機原生最佳化，最高效迅速，免除單一 App 來回通訊延遲，Issue #7）。
- 系統全局背景最佳化：`cmd package bg-dexopt-job`（舊版系統 fallback 為 `pm bg-dexopt-job`）。
- 中斷全局背景最佳化：`cmd package cancel-bg-dexopt-job`。
- 強制停止應用：`am force-stop <package>`（強制終止 App 背景進程，確保下次啟動立即載入最新 AOT 機器碼）。
- 查詢與低延遲探測：
  - 套件清單與安裝來源：`pm list packages -f -i`（不支援 `-i` 時退回 `-f`）。
  - 使用統計與待機分組：`dumpsys usagestats`。
  - 批次 Dexopt 狀態：`dumpsys package dexopt`（備援 `pm art dump` / `dumpsys package`）；單一查詢：`dumpsys package <package>`。
  - 系統角色與靜態硬體／ZRAM 配置：單次 `sh -c` 複合指令讀取 `settings get secure default_input_method`、`ime list -s`、`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME`、`cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`、`cat /proc/meminfo` 與靜態核心交換設定（`/proc/sys/vm/swappiness`、`page-cluster`、`/sys/block/zram0/comp_algorithm`、`disksize`）。
  - APK 體積與 `.dm` 檢測：依已知路徑分批執行 `stat -L -c "%s %n"`（每批 30 筆）。

### 智慧分級編譯（Smart Adaptive AOT）去狀態化與硬體分級決策：
`src/smart-aot.js` 內的 `classifySmartAotApps` 採「**兩階段解耦架構**」——目標模式（`recommendedFilter`）完全由**靜態硬體／ZRAM 規格**與 **App 固有屬性／使用統計**決定，**完全不依賴即時 ZRAM 使用率（`SwapFree`）或套件目前編譯狀態（`app.status`）**；第二階段再比對 `目前狀態 !== 最佳目標` 嚴格對齊：
- **硬體分級與靜態 ZRAM 修正（`RAM_TIER_PROFILES` + `resolveHardwareProfile`）**：
  - `4–6 GB`：`everything` 配額 `0`、`speed` 上限 `12`、大型門檻 `40 MB`、核心元件上限 `90 MB`
  - `8 GB`：`everything` 配額 `0`、`speed` 上限 `15`、大型門檻 `45 MB`、核心元件上限 `100 MB`
  - `12 GB`（預設基準）：`everything` 配額 `8`、`speed` 上限 `25`、大型門檻 `50 MB`、核心元件上限 `120 MB`
  - `16 GB`：`everything` 配額 `14`、`speed` 上限 `40`、大型門檻 `70 MB`、核心元件上限 `150 MB`
  - `24 GB+`：`everything` 配額 `20`、`speed` 上限 `55`、大型門檻 `90 MB`、核心元件上限 `180 MB`
  - `>= 12 GB` 依靜態核心參數微調：`swappiness > 100` 配額 `-2`、`swappiness <= 60` 配額 `+2`、`zstd` 演算法配額 `+2` 且大型門檻 `+5 MB`。
- **嚴格優先序**：
  0. **系統純背景與 WebAPK 過濾**：無互動背景守護服務與 `org.chromium.webapk.*` 歸 `skip`；`com.google.android.gms` 與 `com.android.vending` 固定歸 `speed-profile`。
  1. **核心互動元件**：預設/啟用 IME、預設桌面 Launcher 與 `com.android.systemui`，依 `coreRoleMaxBytes` 歸 `speed` 或 `speed-profile`。
  2. **大型活躍套件**：依 `largeAppMinBytes` 或動態 Split 判定，近期活躍歸 `speed-profile`，冷門歸 `skip`。
  3. **`everything` 配額池**：不限目前編譯狀態，依硬體配額與體積上限挑選短時高頻或側載活躍工具；`<= 8 GB` 機型自動轉為 `speed`。
  4. **輕量高頻工具**：小於 `largeAppMinBytes`、`standbyBucket <= 20` 且位於活躍前 30%（上限 `speedCap`）歸 `speed`。
  5. **日常活躍應用**：其餘活躍應用歸 `speed-profile`。
  6. **冷門 / 殭屍套件**：歸 `skip`（第二階段比對中，非系統套件若目前為 `everything` 或 `speed` 統一降級為 `verify`）。

### Android 14+ ART Service 差異：
Android 14 引進模組化 ART Service，`dumpsys` 輸出格式發生重大變化：
- 舊版 Android：`[status=speed-profile] [reason=bg-dexopt]`
- Android 14+：`compilation_filter=speed-profile, compilation_reason=cmdline`
`src/parser.js` 內的 `parseDumpsysPackageStream` 已同時相容這兩種格式。修改 Parser 時務必保留正則雙軌解析相容性。

---

## 3. 檔案地圖與模組職責（File Map & Responsibilities）

```
android-dexopt-web/
├── index.html              # 應用主結構、Tailwind 樣式標籤、卡片網格、互動對話框 (Modal)
├── public/                 # 靜態資源 (Vite build 會原樣複製到 dist/)
│   ├── sw.js               # Service Worker：快取 App Shell、支援 100% 離線運作 (Issue #1)
│   ├── manifest.webmanifest# PWA Web App Manifest 配置
│   ├── icon.svg            # 向量 App 圖標
│   ├── icon-192.png        # 192x192 PWA 圖標
│   └── icon-512.png        # 512x512 PWA 圖標
├── src/
│   ├── main.js             # 主控制層：UI 事件綁定、狀態機、Modal 控制、Smart AOT 工作台與卡片渲染
│   ├── adb-controller.js   # ADB 控制層：WebUSB 連線認證、Subprocess 指令執行、低延遲探測與示範模式 Mock
│   ├── parser.js           # 純資料解析層：Dumpsys 串流解析、多用戶 usagestats 解析、套件分類與排序
│   ├── smart-aot.js        # 智慧分級引擎：meminfo/系統角色/待機分組/APK 體積解析與四級純函式分類器
│   ├── queue-manager.js    # AOT 佇列管理員：單一 App 連續點擊循序調度、去重、即時狀態流
│   ├── version.js          # 版本號管理模組：提供統一語意化版本號 (SemVer)
│   ├── style.css           # Tailwind CSS v4 入口、CSS Container Queries (.app-card)、自訂滾動條
│   └── icons.js            # SVG 圖示字典與套件專屬圖示對應
├── test/                   # 單元測試 (Node.js Native Test Runner)
│   ├── smart_aot.test.js           # Smart Adaptive AOT 解析、多用戶隔離、配額冪等與安全閥測試
│   ├── parser.test.js              # Parser、分類演算法、排序演算法測試
│   ├── layout.test.js              # 平板/桌面斷點排版與 Headless Chrome 容器查詢計算測試
│   ├── modern_web_guidance.test.js # 原生 <dialog>、color-scheme 與無障礙標記契約測試
│   ├── advanced_compile_args.test.js # 進階 dex2oat 旗標、cmd art 回退與 Root 調校測試
│   ├── secondary_dex.test.js       # 次要 DEX 解析、編譯與徽章顯示測試
│   ├── fastaot.test.js             # 快速 AOT 模式 (無 -f、僅 verify、支援 speed 與 speed-profile) 測試
│   ├── batch_all.test.js           # 全機極速批次編譯 (-f -a) 選項、指令生成與執行測試 (Issue #7)
│   ├── queue.test.js               # AOT 任務佇列循序執行、取消等待、去重測試
│   ├── queue_isolation.test.js     # 佇列跨連線清理與示範資料隔離測試
│   ├── offline.test.js             # PWA、Service Worker 快取策略與離線註冊測試
│   ├── profile.test.js             # Profile 熱點檢查、UI 與多軌檢測相容性測試
│   ├── usage_badge.test.js         # 前景使用時長與優先級評分徽章測試
│   ├── google_search.test.js       # 套件 Google 搜尋連結安全性與渲染測試
│   └── version.test.js             # 語意化版本號 (SemVer) 格式與全站同步測試
├── package.json            # 依賴定義、版本號 (version) 與 npm scripts (test, build, preview)
└── vite.config.js          # Vite 設定：base: './' (適應 GitHub Pages 子路徑)
```

---

## 4. 關鍵技術規則與踩坑防範（Critical Rules & Gotchas）

### 規則 1：WebUSB 單一通道限制（Serial Command Pipeline）
WebUSB 上的 ADB 通道為單一傳輸連線。**絕對不可在同一個 WebUSB 連線上同時並行發送多個子進程編譯指令**，否則會造成封包穿插或斷線。
- 連續點擊單一 App 卡片時，必須透過 `queueManager.enqueue()` 循序處理。
- 當佇列尚有任務進行中時，批次編譯與 Fast AOT 會被鎖定或需防護阻擋。

### 規則 2：CSS 容器查詢自我樣式陷阱（Container Query Scoping）
根據 CSS Container Queries Module Level 3 規範：
- 宣告了 `container-type: inline-size` 的容器元素（例如 `.app-card`）**不能**在 `@container` 內為自身設定排版樣式。
- 只有其**子代元素**（例如 `.app-card-header`、`.app-card-info`）才會受到容器查詢的尺寸驅動。
- 請勿將 `@container` 的選取器直接指向容器本身。

### 規則 3：相對路徑與 GitHub Pages 部署相容性
- `vite.config.js` 設定為 `base: './'`。
- HTML、Service Worker 與 JS 中引用資源時，請使用相對路徑（`./` 或相對 URL），切勿寫死絕對根目錄 `/`，以確保專案部署於 `https://<user>.github.io/<repo>/` 子目錄時資源不會 404。

### 規則 4：`dumpsys usagestats` 多使用者（`user=0` vs `user=10`）隔離規範
Android 11~17 具備工作設定檔／私密空間（`user=10`），直接解析全文會發生跨使用者狀態覆蓋：
- 頂層使用者標頭必須對**未 `trim` 的原始行**匹配 0~2 格縮排（`/^\s{0,2}(?:user\s*=\s*(\d+)|User\s+(\d+):?)\s*$/i`），避免 Android 17 `Broadcast response stats:` 內 4 格縮排的 `    User 10:` 子標題誤改全域 `currentUser`。
- 巢狀無前綴 `App Standby States:` 必須繼承目前的 `currentUser`，不可強制重置回 `0`。
- `parseUsageStats` 與 `parseExtendedUsageStats` 皆須忽略 `user !== 0` 區段與行內含 `u=<非0>` / `user=<非0>` 的項目，並排除跨時區 Epoch 預設時間（`0`、`1970-01-01*`、`1969-12-31*`）。

### 規則 5：`adbd` 命令緩衝限制與非 Root 路徑讀取規範
- `@yume-chan/adb` 會將陣列以 `command.join(" ")` 直接送進 `/system/bin/sh -c` 而不自動轉義引號，因此 `exec()` 必須先透過 `prepareShellArgs`（`escapeArg`）安全包裹含空白、引號、分號或 `~` 的參數；`stat` 批次路徑須在單引號 `sh -c '...'` 內改用雙引號 `"${p}"`（避免內層單引號展開膨脹超過緩衝區上限）。
- `sh -c 'stat -L -c "%s %n" ...'` 單次參數數量嚴格限制為 `chunkSize = 30`，確保命令長度低於 `adbd` 4 KB 緩衝區上限。
- 若裝置 SELinux 封鎖 `stat` 讀取（`apkSizeBytes === 0`），分類器必須優雅降級以動態功能 Split 數量與 `isKnownLargePackage` 判斷，不可阻塞掃描流程。

### 規則 6：原生 `<dialog>` 無障礙與雙網格測試契約
- 所有對話框必須維持原生 `<dialog closedby="any">` 與安全關閉鈕 `autofocus`，禁止添加 `role="dialog"` 或 `aria-modal="true"`（見 `test/modern_web_guidance.test.js`）。
- `index.html` 的卡片網格容器維持僅 `gridApps` 與 `gridCannotAot` 兩個 `id="grid..."` 元素，工作台清單使用 `#sectionSmartAot` / `#smartAotList`（見 `test/layout.test.js`）。

### 規則 7：`cmd package compile` / `pm compile` 之 `-m` 與 `-r` 互斥規範
- Android `PackageManagerShellCommand.runCompile()` 與 `ArtShellCommand.handleCompile()` 嚴格禁止同時傳入 `-m <filter>` 與 `-r <reason>`，否則必報 `Must specify exactly one of compilation filter ("-m"), compilation reason ("-r"), or compile layouts ("--compile-layouts")`。
- `buildCompileCommand` 必須保證 `-m` 與 `-r` 嚴格互斥（XOR）：`-m <filter>` 本身即以 `cmdline` 互動排程執行，不得再附加 `-r cmdline`；僅當目標為 `speed-profile`（且未指定其他 filter 或為預設 `bg-dexopt` 剖析模式）時才單獨使用 `-r bg-dexopt` 觸發背景溫控執行緒池。

---

## 5. 測試與構建驗證流程（Quality Gate）

專案採用 Node.js 內建測試運行器 (`node:test` + `node:assert/strict`)，不額外依賴重型測試套件。

在進行任何 Git Commit 之前，必須執行：
```bash
# 1. 執行全套單元測試 (含 Parser、Layout、Queue、FastAOT、Offline)
npm test

# 2. 執行 Vite 生產打包，確認產物無錯誤
npm run build
```

### 套件升級與 CI/CD 連動檢查（Dependency & GitHub Actions Sync）
每次升級專案相依套件（`package.json`）或 Node.js 版本時，**必須同步檢查 `.github/workflows/deploy.yml`**：
1. 確認 `package-lock.json` 與 `package.json` 同步更新，並滿足 CI 環境之 `node-version`（維持 LTS 穩定版）與套件 `engines` 需求。
2. 同步檢查並維持 GitHub Pages 部署相關 Actions（`actions/checkout`、`actions/setup-node`、`actions/configure-pages`、`actions/upload-pages-artifact`、`actions/deploy-pages`）於**最新穩定主版號且彼此配對相容**，避免因舊版 `upload-pages-artifact` 使用已淘汰的 artifact API 而導致 `deploy-pages` 找不到 `github-pages` artifact 失敗。

---

## 6. Git Commit 時機與執行協議（Git Commit Protocol）

你在執行程式碼撰寫與修改時，必須嚴格遵守以下 Git Commit 時機與原則：

### 1. 觸發 Commit 的時機（When to Commit）
你必須在滿足以下任一「原子條件」且驗證通過時，立即執行 Commit：
* **綠燈時刻（Task Completed & Verified）：** 完成單一函式、模組或功能改動，且已執行相關測試（Unit Tests / Build / Type Check）確認通過。
* **重構與格式化隔離（Style/Refactor Shift）：** 剛完成純程式碼重構、排版整理、重新命名或 Lint 修正時，必須立即獨立 Commit，絕不與業務邏輯修改混雜。
* **冒險前錨點（Pre-Exploration Checkpoint）：** 在準備進行高風險架構重構、大規模套件更換或嘗試不確定解法前，先將目前穩定的狀態 Commit 作為還原基準點。
* **缺陷根因修復（Bug Isolated & Fixed）：** 成功定位並修復單一 Bug、驗證有效後立即 Commit，不可夾帶任何「順手修改」的無關程式碼。
* **子任務切分點（Sub-task Boundary）：** 當使用者指派複合型任務時，每完成計畫中的一個子步驟並確認無誤，即刻 Commit 一次。

### 2. 嚴禁 Commit 的情境（When NOT to Commit）
* **編譯失敗或測試未過：** 程式碼處於 Broken 狀態時絕不 Commit。
* **混雜多重意圖：** 單次改動涵蓋兩個以上不相關的檔案修改或意圖時，不可合併 Commit，必須拆分暫存（Staging）。
* **邏輯半成品：** 功能僅完成一半、尚未形成閉環邏輯時不可 Commit（除非使用者明確要求建立 WIP Checkpoint）。

### 3. 提交前檢查清單（Pre-Commit Checklist）
在執行 `git commit` 前，你必須於背景執行以下自我檢驗：
1. 執行 `git status` 與 `git diff`，確認 Staged 變更僅包含該任務的最小相關檔案。
2. 確認此 Commit 具備**可獨立編譯性**與**可安全回滾性（Revertible）**。
3. 確認 Commit Message **嚴格使用正體中文（繁體中文）** 撰寫。
4. **確認已修改版本號：每次更新必須依變更性質同步遞增 `package.json` 與 `src/version.js` 的版本號（符合 SemVer 規範）。**

### 4. 訊息語言與格式規範（Commit Message Language & Format）
* **強制使用正體中文：** 所有 Git Commit Message（包含標題與內文說明）**一律強制使用正體中文（繁體中文）** 撰寫，嚴禁使用簡體中文或純英文 Commit（Conventional Commits 類型標籤如 `feat:`、`fix:` 可保留英文前綴）。
* **格式範例：**
  - `feat: 支援快速 AOT 模式 (僅處理 verify 應用且不加 -f)`
  - `fix: 修復平板模式卡片標題擠壓與排版過窄問題`
  - `docs: 完善 AGENTS.md 架構說明、領域知識與開發規範`
  - `refactor: 抽離 AOT 佇列管理至獨立模組`

---

## 7. 語意化版本號管理規範（Semantic Versioning Protocol）

**重要規則：每次更新任務或提交前，必須嚴格修改版本號！**

版本號由 `package.json` 中的 `"version"` 與 `src/version.js` 中的 `APP_VERSION` 統一維護，並自動渲染於網頁頂部標題徽章（Header Badge）與頁尾（Footer）。

在主流軟體工程規範中（以 **語意化版本語意（Semantic Versioning，簡稱 SemVer）** 為標準），版本號 **1.2.3** 的格式代表 **主版號.次版號.修訂號（Major.Minor.Patch）**。

### 各數字定義與遞增規則

| 位置 | 數字 | 名稱 | 定義與升級時機 | 向下相容性 |
| --- | --- | --- | --- | --- |
| **第 1 位** | **1** | **主版號（Major）** | 做了**不向下相容的重大變更**（Breaking changes），如 API 規格重構、舊版函式或介面遭移除，使用者升級可能需要修改程式碼。 | **不相容** |
| **第 2 位** | **2** | **次版號（Minor）** | 增加了**新功能（Feature）**，但整體維持向下相容，不影響既有功能的呼叫方式。 | **相容** |
| **第 3 位** | **3** | **修訂號（Patch）** | 僅進行**問題修復（Bug fix）**、安全性修補或內部優化，無新增功能，完全向下相容。 | **相容** |

---

### 遞增與歸零邏輯

* **修改 Patch（3）**：修復問題時遞增，例如 `1.2.3` $\rightarrow$ `1.2.4`。
* **修改 Minor（2）**：加入新功能時遞增，後方的 Patch 必須**歸零**，例如 `1.2.3` $\rightarrow$ `1.3.0`。
* **修改 Major（1）**：有破壞性變更時遞增，後方的 Minor 與 Patch 均必須**歸零**，例如 `1.2.3` $\rightarrow$ `2.0.0`。

> **補充規則：**
> * **先行版本（Pre-release）**：若有測試需求，通常在 Patch 後加上連字號標記，例如 `1.2.3-alpha.1`、`1.2.3-beta`、`1.2.3-rc.1`。
> * **初期開發（0.y.z）**：主版號為 `0` 時代表軟體處於初期開發階段，API 尚未穩定，任何微調都可能不相容。