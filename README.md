# 我的冰箱

記錄冰箱裡有什麼、哪天到期，以及丟掉了多少錢。收據由 **iPhone 上的裝置端小模型**整理，不需要 API key，也不必把收據送到雲端。

**[試用範例](https://warriorthegreat.github.io/my-fridge/?demo=1)**：資料全部虛構，只放在記憶體，重新整理就會還原。

| 庫存清單 | 確認匯入結果 | 消費紀錄 |
|---|---|---|
| ![依到期日排序的庫存清單](docs/images/list.png) | ![確認頁提醒香蕉的價格不在收據原文裡](docs/images/confirm.png) | ![總支出、丟掉的錢與各分類花費](docs/images/stats.png) |

## 收據怎麼變成紀錄

1. **讀出文字：** iPhone「捷徑」從收據截圖擷取文字。
2. **整理欄位：** Apple 內建的裝置端語言模型，把文字整理成品名、分類、數量、單位和總價。
3. **程式檢查：** app 排除常見的非食品，並檢查品名和價格是否出現在收據原文裡。
4. **人工確認：** 逐項確認或修改後才會儲存。

小模型會出錯，所以提示詞只要求簡單的一行一項格式，看不懂的行會列出來，不會默默丟掉。
模型是 Apple 提供的，這個專案沒有自行訓練模型。設計理由見 [ADR-0010](docs/adr/0010-shortcut-on-device-model.md)。

## 目前限制

- 捷徑匯入需要 iOS 26 以上，以及可用 Apple Intelligence 的 iPhone，並要自己建立一次捷徑。
- 只用**一張**全聯收據截圖實測過。修正提示詞與檢查規則後，同一張截圖的結果正確；長訂單、多張截圖和其他商店尚未確認。
- 價格檢查只能確認數字出現在原文裡，不能確認配對到正確的品項。
- 紀錄只存在這支手機的瀏覽器，換手機要用備份還原。

## 怎麼用

1. 用 iPhone Safari 開 <https://warriorthegreat.github.io/my-fridge/>，按分享鈕，選「加入主畫面」。
2. 到設定頁，照步驟建立「冰箱收據」捷徑（只要一次）。
3. 買完東西後截下訂單明細，執行捷徑並選圖。
4. 回到 app 按 `+`，在「捷徑」分頁按「貼上捷徑結果」，逐項確認後加入。
5. 吃掉或丟棄時，點清單上的品項更新。

其他加入方式：手動輸入，或自備 Gemini API key，用「上傳圖片」「貼上文字」解析。
**使用 Gemini 時，收據圖片或文字會送到 Google。**

不做推播提醒：iOS 的網頁 app 推播需要自架伺服器，和「不需要後端」的架構衝突。

## 消費紀錄

清單右上角的長條圖圖示可以看消費紀錄：總支出、丟掉多少錢、
各分類花費、最常買的品項，以及可點擊編輯的明細。

點明細裡的任一筆可以補價格或寫註解——已經吃掉或丟棄的品項也能改，
因為它們只是從清單隱藏，資料一直都在。

要做進一步分析就按「匯出 CSV」，丟進 Excel 或 Google 試算表。
單價用 `總價 / 數量` 自己算。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 所有畫面：清單、新增、確認、消費紀錄、設定 |
| `style.css` | 樣式，自動跟隨系統深色淺色模式 |
| `app.js` | 畫面與資料存取 |
| `logic.js` | 日期、統計、解析結果檢查，不碰畫面，可單獨測試 |
| `demo.js` | 範例模式的虛構資料 |
| `test/` | 單元測試 |
| `manifest.json` | 讓瀏覽器知道這是可安裝的 app |
| `sw.js` | Service worker，負責離線快取 |
| `icons/` | 主畫面圖示 |
| `docs/adr/` | 架構決策紀錄——為什麼這樣做、為什麼不那樣做 |

## 本機測試

```bash
python3 -m http.server 8765
```

然後開 http://localhost:8765 ，範例模式是 http://localhost:8765/?demo=1

> Service worker 需要 http 或 https 環境，直接用 `file://` 開啟不會運作。

單元測試（需要 Node 22，不必安裝套件）：

```bash
npm test
```

## 改完程式怎麼更新線上版

```bash
git add -A && git commit -m "說明改了什麼" && git push
```

推上去約一分鐘後 GitHub Pages 會自動重新建置。

記得同時把 `sw.js` 的 `VERSION` 和 `logic.js` 的 `APP_VERSION` 加一（測試會檢查兩者一致）。
手機上可以在設定頁最下面看到目前版本，並按「重新載入最新版」。

## 資料存在哪

紀錄存在瀏覽器的 localStorage，沒有自己的伺服器。
使用 Gemini 解析時，API key 和收據圖片或文字會送到 Google；
用捷徑的「裝置端」模型則不會離開手機。

- `fridge.items.v1` — 食材清單
- `fridge.settings.v1` — API key、型號、各分類預設保存天數

清除 Safari 網站資料會一併刪掉，所以設定頁有「匯出備份」可以存一份 JSON，換手機時用「從備份還原」匯入。
備份不含 API key；還原只加入缺少的紀錄，不會覆蓋或刪除現有資料。
2026-12-28 以前匯出的備份檔含有 API key，請刪除或妥善保管。

## 本機測試時的注意事項

Service worker 會快取檔案，改完 CSS/JS 後在瀏覽器看不到變化是正常的。
開發時可以在主控台跑這段清掉快取：

```js
navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister()));
caches.keys().then(ks => ks.forEach(k => caches.delete(k)));
```
