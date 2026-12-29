/* 計算與資料轉換：不碰畫面也不碰 localStorage，所以可以直接用 Node 測試 */

/** 顯示在設定頁，要和 sw.js 的 VERSION 一致（有測試檢查） */
export const APP_VERSION = 12;

export const DEFAULT_SHELF_LIFE = {
  '蔬果': 5,
  '蛋豆魚肉': 3,
  '乳製品': 7,
  '飲料': 30,
  '冷凍': 90,
  '調味料': 180,
  '其他': 14,
};

/* ── 日期 ──────────────────────────────── */

/** 今天的 YYYY-MM-DD（本地時區，非 UTC） */
export function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' → 本地當天零時的 Date */
export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(dateStr, days) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + Number(days));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysBetween(fromStr, toStr) {
  return Math.round((parseDate(toStr) - parseDate(fromStr)) / 86400000);
}

/** 剩餘天數 → 顯示文字與警示等級 */
export function expiryLabel(expiry, today = todayStr()) {
  const left = daysBetween(today, expiry);
  if (left < 0) return { text: `過期 ${-left} 天`, level: 'is-danger', left };
  if (left === 0) return { text: '今天到期', level: 'is-danger', left };
  if (left === 1) return { text: '剩 1 天', level: 'is-danger', left };
  if (left <= 3) return { text: `剩 ${left} 天`, level: 'is-warn', left };
  return { text: `剩 ${left} 天`, level: '', left };
}

/** ISO 時間戳 → 本地時區的 YYYY-MM-DD */
export function isoToDateStr(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/* ── 數字與價格 ────────────────────────── */

/**
 * 轉成 0 以上的數字，讀不出來就回 null。
 * 不能直接用 Number()：Number(null) 和 Number('') 都是 0，會把「沒填」當成「0」。
 */
export function numberOrNull(v) {
  if (v == null) return null;
  const s = String(v).normalize('NFKC').replace(/[$,元\s]|NT/gi, '');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** 分辨「0 元」和「沒填價格」 */
export function hasPrice(it) {
  return numberOrNull(it.price) !== null;
}

export function priceOf(it) {
  return numberOrNull(it.price) ?? 0;
}

/* ── 消費統計 ──────────────────────────── */

/**
 * from 是起始日（YYYY-MM-DD），null 代表全部。
 * wasted      這段期間「丟掉」的金額，不管何時買的。
 * wastePct    這段期間「買的」食材中，已經丟掉的金額比例。
 * 兩者看的是不同批食材，所以 wastePct 不能用 wasted 去除。
 */
export function summarize(items, from = null) {
  const inRange = (dateStr) => !from || (!!dateStr && dateStr >= from);
  const sum = (list) => list.reduce((s, it) => s + priceOf(it), 0);

  const bought = items.filter((it) => inRange(it.bought));
  const discarded = items.filter(
    (it) => it.status === 'discarded' && inRange(isoToDateStr(it.removedAt)),
  );
  const totalSpent = sum(bought);
  const boughtThenWasted = sum(bought.filter((it) => it.status === 'discarded'));

  return {
    bought,
    discarded,
    totalSpent,
    wasted: sum(discarded),
    boughtThenWasted,
    wastePct: totalSpent > 0 ? Math.round((boughtThenWasted / totalSpent) * 100) : null,
    missingPrice: bought.filter((it) => !hasPrice(it)).length,
  };
}

/* ── 解析結果 → 待確認的品項 ───────────── */

/** AI 的輸出不可信：缺欄位、分類不存在、數字異常都要有合理的退路 */
export function toDraft(r, shelfLife) {
  const category = Object.hasOwn(shelfLife, r.category) ? r.category : '其他';
  const price = numberOrNull(r.price);
  const days = numberOrNull(r.shelfDays);
  return {
    name: String(r.name || '').trim() || '未命名',
    category,
    quantity: numberOrNull(r.quantity) || 1,
    unit: String(r.unit || '').trim(),
    // 提示詞約定「看不出金額就填 0」，所以 0 代表不知道，不是免費
    price: price ? Math.round(price) : null,
    days: Math.round(days ?? shelfLife[category] ?? DEFAULT_SHELF_LIFE['其他']),
    note: '',
  };
}

/* ── iPhone 捷徑匯入 ───────────────────── */

export const ITEMS_MARK = '[品項]';
export const SOURCE_MARK = '[原文]';

/** 貼進捷徑「使用模型」動作的提示詞。裝置端模型較小，規則要短、格式要簡單 */
export function buildShortcutPrompt(categories) {
  return `從下面的購物明細找出食品，每項寫成一行，用 | 分隔五個欄位：
品名|分類|數量|單位|總價

規則：
1. 品名要完整照抄，包含品牌、口味和規格，不要縮短或改寫。品名分成兩行就接起來。品名最前面的兩位數代號不要寫。
2. 分類只能是：${categories.join('、')}。豆漿、果汁、茶是飲料，不是冷凍；只有冷凍食品才算冷凍。
3. 總價是這一項實際付的金額，只寫數字。看不出來就寫 0。
4. 數量是購買的件數，不是金額，看不出來就寫 1。單位看不出來就留空，不要猜。
5. 不要列出非食品，例如兩用袋、購物袋、垃圾袋、洗潔精、印花貼紙。也不要列出折扣、小計、合計、點數、發票號碼。
6. 只能寫明細裡有的東西，不要自己增加。
7. 品名和價格可能分開排列，請依照出現的順序配對。
8. 只輸出清單，不要標題和說明。

格式範例（不要輸出這行）：
林鳳營鮮乳936ml|乳製品|2|瓶|178

購物明細：`;
}

/** 提示詞已要求排除，但小模型會漏掉。只放明確不是食品的詞，寧可漏抓也不要誤刪 */
const NOT_FOOD = /兩用袋|購物袋|塑膠袋|垃圾袋|印花|貼紙|洗潔精|清潔劑|洗衣精|洗髮|衛生紙|牙膏|電池/;

/** 全聯明細的品名前面有兩位數代號，例如「91 香蕉」 */
const ITEM_CODE = /^\d{2}\s+(?=\D)/;

/**
 * 解析捷徑複製的文字。格式：
 *   [品項]
 *   品名|分類|數量|單位|總價
 *   [原文]
 *   文字辨識的原始結果
 * 看不懂的行放進 skipped、非食品放進 excluded 告訴使用者，不要默默丟掉。
 */
export function parseShortcutText(text) {
  const all = String(text || '').replace(/\r\n?/g, '\n')
    // 手機輸入法可能打成全形括號
    .replace(/[［【\[]\s*(品項|原文)\s*[\]】］]/g, '[$1]');
  const cutAt = all.indexOf(SOURCE_MARK);
  const source = cutAt === -1 ? '' : all.slice(cutAt + SOURCE_MARK.length).trim();
  let body = cutAt === -1 ? all : all.slice(0, cutAt);
  const start = body.indexOf(ITEMS_MARK);
  if (start !== -1) body = body.slice(start + ITEMS_MARK.length);

  const rows = [];
  const skipped = [];
  const excluded = [];
  for (const raw of body.split('\n')) {
    let line = raw.replace(/｜/g, '|').trim().replace(/^(?:[-*•]|\d+[.、)])\s+/, '');
    // 頭尾都有分隔線才是表格；只有尾端有，代表最後的價格是空的
    if (/^\|.*\|$/.test(line)) line = line.slice(1, -1);
    if (!line || /^```/.test(line) || /^[\s|:-]+$/.test(line)) continue;

    const cells = line.split('|').map((c) => c.trim());
    if (cells[0] === '品名') continue;
    if (cells.length !== 5 || !cells[0]) {
      skipped.push(raw.trim());
      continue;
    }
    const [name, category, quantity, unit, price] = cells;
    if (NOT_FOOD.test(name)) excluded.push(name);
    else rows.push({ name, category, quantity, unit, price });
  }

  // 每一項都有兩位數開頭才當成代號拿掉，避免誤刪品名本身的數字
  if (rows.length > 1 && rows.every((r) => ITEM_CODE.test(r.name))) {
    for (const r of rows) r.name = r.name.replace(ITEM_CODE, '');
  }
  return { rows, skipped, excluded, source };
}

/** 價格有沒有出現在原文裡。用來抓模型自己編出來的數字 */
export function priceInSource(price, source) {
  const numbers = source.normalize('NFKC').replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || [];
  return numbers.some((n) => Number(n) === price);
}

/** 比對時忽略空白、全形半形和大小寫，這些是文字辨識常見的差異 */
function squash(s) {
  return String(s).normalize('NFKC').replace(/\s/g, '').toLowerCase();
}

/**
 * 找出品名在原文的哪裡，回傳那一行（品名跨行時回傳相連的兩行）。
 * 找不到回空字串，代表品名被改寫過，或是模型自己編的。
 */
export function sourceLineFor(name, source) {
  const key = squash(name);
  if (!key) return '';
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean);
  // 只寫「鮮乳」會同時符合好幾個品牌，全部列出來讓使用者判斷，不要猜
  const matches = [...new Set(lines.filter((l) => squash(l).includes(key)))];
  if (matches.length) return matches.join('／');
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (squash(lines[i] + lines[i + 1]).includes(key)) return `${lines[i]} ${lines[i + 1]}`;
  }
  return '';
}

/* ── CSV ───────────────────────────────── */

export const STATUS_TEXT = { in_fridge: '在冰箱', used: '已吃掉', discarded: '已丟棄' };

/** 單價要算的話在試算表裡用 總價 / 數量 就好 */
export function buildCsv(items) {
  const header = ['名稱', '分類', '數量', '單位', '總價', '購買日', '到期日', '狀態', '處理日期', '註解'];
  const rows = items.map((it) => [
    it.name,
    it.category,
    it.quantity ?? '',
    it.unit || '',
    hasPrice(it) ? priceOf(it) : '',
    it.bought || '',
    it.expiry || '',
    STATUS_TEXT[it.status] || it.status,
    isoToDateStr(it.removedAt),
    it.note || '',
  ]);
  const escape = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(escape).join(',')).join('\r\n');
}

/* ── 備份與還原 ────────────────────────── */

/** 備份檔可能被傳到雲端或給別人，所以不放 API key */
export function buildBackup(items, settings) {
  const { apiKey, ...safe } = settings;
  return JSON.stringify({ items, settings: safe }, null, 2);
}

function isDateStr(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && addDays(s, 0) === s;
}

function isValidItem(it) {
  return !!it && typeof it === 'object'
    && typeof it.id === 'string' && it.id !== ''
    && typeof it.name === 'string' && it.name.trim() !== ''
    && Object.hasOwn(STATUS_TEXT, it.status)
    && isDateStr(it.bought) && isDateStr(it.expiry);
}

/**
 * 讀備份檔，挑出目前沒有的紀錄。只新增、不覆蓋也不刪除，
 * 所以選錯檔案或重複還原都不會弄丟現有資料。
 * 格式不對就丟出錯誤；個別壞掉的紀錄略過並回報筆數。
 */
export function readBackup(text, currentItems) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('這不是冰箱的備份檔。');
  }
  if (!Array.isArray(data?.items)) throw new Error('這不是冰箱的備份檔。');

  const seen = new Set(currentItems.map((it) => it.id));
  const added = [];
  let duplicate = 0;
  let invalid = 0;
  for (const it of data.items) {
    if (!isValidItem(it)) {
      invalid += 1;
    } else if (seen.has(it.id)) {
      duplicate += 1;
    } else {
      seen.add(it.id);
      added.push({
        ...it,
        category: Object.hasOwn(DEFAULT_SHELF_LIFE, it.category) ? it.category : '其他',
        unit: String(it.unit ?? ''),
        note: String(it.note ?? ''),
      });
    }
  }

  const shelfLife = {};
  for (const cat of Object.keys(DEFAULT_SHELF_LIFE)) {
    const days = numberOrNull(data.settings?.shelfLife?.[cat]);
    if (days !== null) shelfLife[cat] = days;
  }
  return { added, duplicate, invalid, shelfLife };
}
