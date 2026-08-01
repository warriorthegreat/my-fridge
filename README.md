# 我的冰箱

一個給自己用的冰箱庫存 PWA。記錄買了什麼、還能放幾天，吃掉或丟掉就從清單移除。

## 目前進度

- **第一階段（已完成）**：手動新增、清單依到期日排序、吃掉／丟棄／編輯、可裝到手機主畫面、離線可開。
- **第二階段（已完成）**：貼上全聯發票文字 → Gemini 解析成品項清單 → 逐項確認後加入。
- **推播提醒**：決定不做。iOS 的 PWA 推播需要自架伺服器，跟「不需要後端」的架構衝突，
  而清單頂端的「共 N 項，其中 X 項該吃了」已經夠用。

## 怎麼用

1. 第一次使用先到設定頁貼上 Gemini API key，按「測試連線」確認可用。
2. 買完東西後，用 iPhone 相機對著發票，長按辨識出來的文字並複製。
3. 打開 app 按 `+`，貼到「貼上發票」的文字框，按「AI 解析」。
4. 確認畫面會列出解析結果，逐項檢查名稱、數量、保存天數，不要的按 `×` 移除。
5. 按「加入冰箱」。

沒有發票或只想加單筆時，在 `+` 畫面切到「手動輸入」分頁。

## 檔案

| 檔案 | 用途 |
|---|---|
| `index.html` | 三個畫面：清單／新增／設定 |
| `style.css` | 樣式，自動跟隨系統深色淺色模式 |
| `app.js` | 所有邏輯（資料存取、日期計算、畫面渲染） |
| `manifest.json` | 讓瀏覽器知道這是可安裝的 app |
| `sw.js` | Service worker，負責離線快取 |
| `icons/` | 主畫面圖示 |
| `docs/adr/` | 架構決策紀錄——為什麼這樣做、為什麼不那樣做 |

## 本機測試

```bash
python3 -m http.server 8765
```

然後開 http://localhost:8765

> Service worker 需要 http 或 https 環境，直接用 `file://` 開啟不會運作。

## 線上網址

<https://warriorthegreat.github.io/my-fridge/>

用 iPhone Safari 開 → 分享鈕 → 「加入主畫面」。
之後從主畫面圖示開啟就是全螢幕，沒有網址列。

## 改完程式怎麼更新線上版

```bash
git add -A && git commit -m "說明改了什麼" && git push
```

推上去約一分鐘後 GitHub Pages 會自動重新建置。

記得同時把 `sw.js` 裡的 `VERSION` 加一（例如 `fridge-v4` → `fridge-v5`），
否則手機上可能還是讀到舊的快取檔案。

## 資料存在哪

全部存在瀏覽器的 localStorage，只在這支手機上，不會上傳。

- `fridge.items.v1` — 食材清單
- `fridge.settings.v1` — API key、型號、各分類預設保存天數

清除 Safari 網站資料會一併刪掉，所以設定頁有「匯出備份」可以存一份 JSON。

## 本機測試時的注意事項

Service worker 會快取檔案，改完 CSS/JS 後在瀏覽器看不到變化是正常的。
開發時可以在主控台跑這段清掉快取：

```js
navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister()));
caches.keys().then(ks => ks.forEach(k => caches.delete(k)));
```
