# ADR-0007：部署到 GitHub Pages，使用公開 repo

- **狀態**：已接受
- **日期**：2026-08-01

## 背景

PWA 要能「加入主畫面」並註冊 service worker，**必須透過 HTTPS 提供**
（`localhost` 是唯一例外）。所以需要一個有 HTTPS 的靜態網站空間。

專案是純靜態檔案，沒有建置步驟，總共不到 100 KB。

使用者有 GitHub 帳號，且為免費方案。

## 考慮過的選項

### 選項 A：GitHub Pages

免費、自動 HTTPS、`git push` 即部署。
但**免費方案的 Pages 只能從公開 repo 發布**——
私有 repo 要發布 Pages 需要 Pro 以上的付費方案。

### 選項 B：Cloudflare Pages 直接上傳

同樣免費且自動 HTTPS，用 `npx wrangler pages deploy` 直接上傳檔案，
連 repo 都不用建，原始碼可以完全不公開。
但需要另外註冊 Cloudflare 帳號並授權。

### 選項 C：區域網路自架

用 `python3 -m http.server` 在 Mac 上跑，手機連區網 IP。
但那是 HTTP 不是 HTTPS，**service worker 不會註冊、也不能加入主畫面**，
而且 `crypto.randomUUID()` 在非安全環境下不存在。只能當測試用，不能當正式方案。

## 決定

選 **A**，公開 repo：<https://github.com/warriorthegreat/my-fridge>
網址：<https://warriorthegreat.github.io/my-fridge/>

判斷公開原始碼可接受的理由：

- 程式碼裡沒有任何金鑰（推送前有掃描確認）
- 使用者資料存在各自的瀏覽器裡，不在 repo 裡
- 別人打開那個網址只會看到一個空的冰箱 app

## 後果

### 得到什麼

- 免費、自動 HTTPS、有版本紀錄
- 更新流程極簡：`git push` 後約一分鐘自動重新建置

### 失去什麼

- **原始碼公開**。以這個專案來說沒有損失，但要意識到這是被方案限制決定的，
  不是主動選擇
- **網站本身也是公開的**。這點值得特別澄清：即使用了付費方案 + 私有 repo，
  發布出來的**網站依然是公開的**。私有 repo 保護的只有原始碼，不是網站。
  要連網站都限制存取需要 GitHub Enterprise Cloud

### 之後要注意什麼

- 部署在**子目錄** `/my-fridge/` 而非網域根目錄，
  所以 manifest 的 `start_url` 與 `scope` 都必須是相對路徑 `"."`，
  service worker 也必須用相對路徑註冊。
  已實測確認 scope 正確落在 `/my-fridge/`。
  **如果將來改用自訂網域（根目錄），這些相對路徑仍然成立，不需要改**
- 每次改版記得把 `sw.js` 的 `VERSION` 加一，否則手機會讀到舊快取
- 如果哪天原始碼需要保密（例如加入了商業邏輯），改用選項 B
