# Android Dexopt Studio Web (WebADB ART 效能最佳化工具)

[![Deploy to GitHub Pages](https://github.com/abc0922001/android-dexopt-web/actions/workflows/deploy.yml/badge.svg)](https://github.com/abc0922001/android-dexopt-web/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

純前端 WebADB Android ART Dexopt 效能最佳化管理工具。透過瀏覽器 WebUSB API 與 Android 裝置進行 ADB 通訊，提供視覺化的 ART 編譯狀態檢視、**智慧分級編譯（Smart Adaptive AOT，依靜態硬體與 ZRAM 配置分級）**、過度編譯降級瘦身、多尺度對數衰減常用度排序、用戶/系統分類、單一/批次 App 手動編譯（`speed` / `speed-profile` / `everything`）、應用程式強制停止（Force Stop），以及全局觸發系統級 `bg-dexopt-job`。

---

## 🌟 核心功能特色

* **純靜態單頁應用 (SPA)**：無需在電腦安裝 Python、Node.js 伺服器或 Android SDK 命令列工具，直接使用支援 WebUSB 的現代瀏覽器（Chrome、Edge、Brave、Opera）即可操作。
* **智慧分級編譯與專屬工作台 (Smart Adaptive AOT)**：
  * **低延遲特徵採集**：連線掃描時整合 `pm list packages -f -i`（安裝來源）、`dumpsys usagestats`（啟動頻率、待機分組與 `user=0` 多用戶隔離）、單次 `sh -c` 複合探測（預設/啟用輸入法、預設桌面啟動器、`SystemUI`、`/proc/meminfo` 記憶體總量與靜態 ZRAM／VM 配置：`swappiness`、`page-cluster`、壓縮演算法、`disksize`）及分批 `stat`（APK 總體積與 `.dm` 雲端剖析檔），權限受限時自動優雅降級。
  * **去狀態化兩階段決策（v1.11.0）**：目標模式完全由**靜態硬體／ZRAM 規格**與 **App 固有屬性／使用統計**決定，不依賴即時 ZRAM 使用率或套件目前編譯狀態，確保重整冪等、結果可預測；第二階段再比對目前狀態，僅對未達目標者建議編譯或降級。
  * **硬體分級配額**（`RAM_TIER_PROFILES`，`>= 12 GB` 再依靜態參數微調：`swappiness > 100` 配額 `-2`、`swappiness <= 60` 配額 `+2`、`zstd` 演算法配額 `+2` 且大型門檻 `+5 MB`）：

    | RAM 級距 | `everything` 配額 | `speed` 上限 | 大型門檻 | 核心元件上限 |
    | :--- | ---: | ---: | ---: | ---: |
    | 4–6 GB | 0 | 12 | 40 MB | 90 MB |
    | 8 GB | 0 | 15 | 45 MB | 100 MB |
    | 12 GB（預設基準） | 8 | 25 | 50 MB | 120 MB |
    | 16 GB | 14 | 40 | 70 MB | 150 MB |
    | 24 GB+ | 20 | 55 | 90 MB | 180 MB |

  * **嚴格優先序決策**：
    * `skip`（前置過濾）：系統純背景守護服務與 WebAPK 直接略過；`GMS` 與 `Google Play 商店` 固定歸 `speed-profile`。
    * `speed`（核心互動元件）：預設/啟用輸入法、預設桌面啟動器與 `SystemUI`，體積在核心元件上限內歸 `speed` 確保零 JIT 卡頓，超過則改 `speed-profile`。
    * `speed-profile`（大型活躍應用）：體積達大型門檻或含大量動態 Split 的活躍應用鎖定剖析導向模式，維持 4KB 頁面局部性並防止 I-Cache 與 ZRAM 污染；大型但冷門者歸 `skip`。
    * `everything`（嚴格配額池）：在硬體配額與體積上限內，依啟動次數與優先級評分挑選短時高頻啟動或側載活躍工具；`<= 8 GB` 機型配額為 0，候選自動轉為 `speed` / `speed-profile`。
    * `speed`（輕量高頻工具）：小於大型門檻、待機分組 `<= 20` 且位於活躍前 30%（上限為該級距 `speed` 上限）者歸 `speed`；其餘日常活躍應用歸 `speed-profile`，冷門／殭屍套件歸 `skip`。
    * **過度編譯降級瘦身**：大型過度編譯套件直接以 `-m speed-profile -f` 降級（保留本地 `.prof` 熱點），冷門非系統過度編譯套件（目前為 `everything` / `speed`）則以 `-m verify -f` 回收空間。
  * **工作台互動控制**：提供 RAM 級距與 ZRAM 配置摘要卡片、子分級篩選、已達最佳狀態預設免勾選重編、單列目標模式下拉覆寫、重新整理分析與隨時中斷執行。
* **高階智慧分層掃描 (Smart App Categorization)**：
  * **Smart AOT**：智慧分級工作台與推薦待最佳化數量徽章。
  * **常用應用 (Frequently Used)**：多尺度對數衰減評分整合 `dumpsys usagestats` 前景活躍度與桌面啟動器（Launcher）活動，收錄最常用的前 50 款核心應用，並標註近期前景使用時間（如 `⏱️ 1h 30m`）與優先級評分。
  * **用戶安裝應用 (User Apps)**：自動區隔使用者自 Google Play 或手動安裝的第三方應用程式。
  * **系統內建應用 (System Apps)**：清晰識別系統預載與底層架構應用程式。
  * **一般應用 (General)**：完整收錄其餘可進行 AOT 編譯的背景服務與工具程式。
  * **不支援 AOT (Cannot AOT)**：自動識別純資源包、無程式碼模組（`hasCode=false`）、主題覆蓋包（Overlay）與無 Dex 檔案之套件。
* **一鍵批次 AOT 編譯 (Batch Optimization)**：
  * 支援「全部 speed」與「全部 speed-profile」批次編譯。
  * **極速全機模式 (`-f -a`)**：直接下達單一原生指令 `cmd package compile -m <mode> -f -a`，由 Android 系統原生批次編譯全機所有應用，免除個別通訊與畫面往返延遲，執行最高效迅速（Issue #7）。
  * **自訂範圍循序編譯**：提供彈性操作範圍選擇（僅用戶安裝 App、僅系統 App、或全部 App），逐一處理並即時更新個別卡片動態。
  * 即時進度條（百分比、目前處理應用名稱、成功/失敗計數）與隨時中斷（Cancel）機制。
  * 批次編譯效能最佳化：編譯過程略過單一 App 逐次查詢，全部完成或中途取消時統一單次批次同步最新狀態。
* **應用強制停止 (Force Stop - `am force-stop`)**：
  * 單一卡片與頂部批次雙重支援，點擊後彈出安全確認視窗。
  * 迅速終止目標應用的進行中進程與快取服務，確保下次啟動時立即重新載入全新編譯的 AOT 最佳化機器碼。
* **彈性排序與卡片穩定就地更新 (Stable In-place Update & Flexible Sorting)**：
  * 支援多種排序維度：預設排序、狀態 Unknown 優先、狀態 Speed 優先、名稱 A→Z、使用時間 高→低。
  * 排序由使用者明確觸發，並提供專屬「🔄 重新排序」按鈕。
  * 單一或批次編譯完成後，卡片維持於原位置就地更新狀態與標籤，避免清單突發性跳動移位。
* **智慧狀態降級與按鈕指引 (Smart Button Fallback)**：
  * 若在 `speed-profile` 模式下因尚無 Profile 暫退回 `verify`，系統將自動把該 App 的按鈕切換為醒目的琥珀色 `Optimize (speed)`，方便一鍵補行完整編譯。
* **寬螢幕最佳化排版 (Wide-screen & Ultrawide Responsive)**：
  * 針對 21:9 超寬螢幕（如 2560×1080）與各類解析度進行格線自適應優化，完整呈現長名稱與套件名稱不截斷。
* **三段編譯模式選擇器 (Dexopt Mode Selector)**：
  * **`speed`**：完整 AOT 編譯所有位元碼，啟動速度最快，但消耗較多儲存空間。
  * **`speed-profile`**：依據 JIT 熱點設定檔進行重點編譯，平衡空間與效能（同系統預設）。
  * **`everything`**：強制全量編譯所有類別與方法（含靜態初始化與超大方法），追求零 JIT，空間佔用最大。
  * 支援進階溫控與硬體調度設定（`-r cmdline` / `bg-dexopt`）、次要 DEX（`--secondary-dex`）自動最佳化與 Root 專家級 `dex2oat` 調校。
* **全域系統排程控制**：支援一鍵觸發 Android 系統級 `bg-dexopt-job`，並提供隨時中斷任務（`cancel-bg-dexopt-job`）機制。
* **即時終端輸出抽屜 (Live Terminal Drawer)**：即時串流顯示所有 ADB 指令輸出、執行時間與狀態，支援一鍵複製與清空。
* **明暗雙色主題 (Dark / Light Mode)**：完美適配高對比深色與淺色精緻介面，自動偵測系統喜好並持久化設定。
* **內建模擬示範模式 (Interactive Demo Mode)**：即便手邊暫無實體 Android 裝置，也能立即一鍵進入模擬環境，體驗完整操作流程。

---

## 📸 視覺介面預覽

| 深色模式 (Dark Theme) | 淺色模式 (Light Theme) |
| :---: | :---: |
| ![Dark Theme](./img/Dark.png) | ![Light Theme](./img/Light.png) |

---

## 🛠️ 本地開發與建置

### 前置需求
* Node.js 24+ LTS (或最新穩定版)
* npm 10+

### 常用指令

```bash
# 1. 安裝相依套件
npm install

# 2. 啟動本地開發伺服器 (支援熱重載)
npm run dev

# 3. 執行單元測試
npm test

# 4. 建置靜態發布包至 dist/
npm run build

# 5. 本地預覽生產建置成果
npm run preview
```

---

## 🚀 部署至 GitHub Pages

本專案已配置好標準 GitHub Actions 自動部署腳本（[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)）。

1. 將本儲存庫推送至 GitHub 的 `main` 分支。
2. 進入 GitHub Repository **Settings** > **Pages**。
3. 在 **Build and deployment** > **Source** 下拉選單中選擇 **GitHub Actions**。
4. 部署工作流完成後，即可在 `https://<YOUR-USERNAME>.github.io/<REPO-NAME>/` 上直接使用！

---

## 📱 Android 手機連線指引

1. **開啟開發人員選項**：
   * 前往手機【設定】>【關於手機】> 連續快速點擊「版本號碼」7 次，直到出現「您已成為開發人員」。
2. **啟用 USB 偵錯**：
   * 前往【系統】>【開發人員選項】> 開啟「USB 偵錯」。
3. **USB 連接與授權**：
   * 將傳輸線連接至電腦。
   * 在網頁右上角點選「連接裝置 (Connect)」。
   * 手機螢幕會跳出提示視窗，請務必勾選「永遠允許這台電腦進行偵錯」並按下「確定」。

### 常見問題排查

* **出現 `claimInterface` 或連線介面被鎖定**：
  * 若電腦本機已安裝 Android Studio 或背景正在運行 `adb` 伺服器，可能導致 WebUSB 接口被佔用。
  * 請在電腦終端機輸入：`adb kill-server` 後重試連線。
* **瀏覽器不支援**：
  * WebUSB API 僅支援 Chromium 核心瀏覽器（Google Chrome、Microsoft Edge、Brave、Opera 等）。
  * 瀏覽器安全性規範要求必須於 HTTPS 或 `localhost` 環境下才能存取 WebUSB。
* **編譯為 `speed-profile` 後狀態顯示 `[status=verify]`**：
  * 代表該應用程式尚未在手機上累積足夠的使用記錄（Profile 未就緒），ART 編譯器會自動退回 verify。
  * 系統會自動為該 App 切換按鈕為琥珀色的 `Optimize (speed)`，再次點擊即可強制進行無條件的完整 AOT 編譯。
* **強制停止 (Force Stop) 的功用**：
  * Android 應用在背景運行或快取中時，即使完成了 AOT 編譯，記憶體中仍可能在執行未最佳化的舊進程。
  * 使用卡片上的「強制停止」按鈕終止該應用，能確保下次啟動時直接重新載入最新編譯的機器碼。

---

## 📄 開源授權

本專案基於 [MIT License](LICENSE) 條款開源。
