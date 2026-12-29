/* 我的冰箱：畫面與資料存取。計算都在 logic.js */
import {
  APP_VERSION, DEFAULT_SHELF_LIFE, STATUS_TEXT,
  todayStr, addDays, daysBetween, expiryLabel, isoToDateStr,
  hasPrice, priceOf, summarize, toDraft, buildCsv,
  buildShortcutPrompt, parseShortcutText, priceInSource, sourceLineFor,
  buildBackup, readBackup,
} from './logic.js';
import { isDemo, buildDemoItems, DEMO_SHORTCUT } from './demo.js';

/** 範例模式：資料只放在記憶體，不讀也不寫使用者的紀錄和設定 */
const DEMO = isDemo(location.search);

const ITEMS_KEY = 'fridge.items.v1';
const SETTINGS_KEY = 'fridge.settings.v1';

const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'gemini-3.6-flash',
  shelfLife: { ...DEFAULT_SHELF_LIFE },
};

const $ = (sel) => document.querySelector(sel);

/**
 * 產生唯一 id。
 * crypto.randomUUID 只存在於安全環境（https 或 localhost），
 * 用區域網路 IP 連進來時沒有，所以要有備援。
 */
function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ── 儲存 ──────────────────────────────── */

function loadItems() {
  if (DEMO) return buildDemoItems();
  try {
    const raw = JSON.parse(localStorage.getItem(ITEMS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveItems(items) {
  if (DEMO) return;
  localStorage.setItem(ITEMS_KEY, JSON.stringify(items));
}

function loadSettings() {
  if (DEMO) return structuredClone(DEFAULT_SETTINGS);
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      shelfLife: { ...DEFAULT_SHELF_LIFE, ...(saved.shelfLife || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

function saveSettings(s) {
  if (DEMO) return;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

let items = loadItems();
let settings = loadSettings();
let editingId = null;
let sheetTargetId = null;
let undoTimer = null;
let addFormReturnView = 'view-list';   // 從哪個畫面進到新增／編輯，儲存後就回哪裡

/* ── 畫面切換 ──────────────────────────── */

function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-active', v.id === id));
  window.scrollTo(0, 0);
}

/* ── 清單 ──────────────────────────────── */

function render() {
  const inFridge = items
    .filter((it) => it.status === 'in_fridge')
    .sort((a, b) => a.expiry.localeCompare(b.expiry) || a.name.localeCompare(b.name));

  const list = $('#item-list');
  list.innerHTML = '';

  $('#empty').hidden = inFridge.length > 0;

  const urgent = inFridge.filter((it) => daysBetween(todayStr(), it.expiry) <= 1).length;
  const summary = $('#summary');
  if (inFridge.length === 0) {
    summary.hidden = true;
  } else {
    summary.hidden = false;
    summary.innerHTML = urgent
      ? `共 ${inFridge.length} 項，其中 <b>${urgent} 項該吃了</b>`
      : `共 ${inFridge.length} 項`;
  }

  for (const it of inFridge) {
    const { text, level } = expiryLabel(it.expiry);
    const li = document.createElement('li');
    li.className = 'row';
    li.dataset.id = it.id;

    const main = document.createElement('div');
    main.className = 'row-main';

    const name = document.createElement('div');
    name.className = 'row-name';
    name.textContent = it.name;

    const meta = document.createElement('div');
    meta.className = 'row-meta';
    const qty = it.quantity ? `${formatQty(it.quantity)} ${it.unit || ''}`.trim() : '';
    meta.textContent = [it.category, qty].filter(Boolean).join(' · ');

    main.append(name, meta);

    const badge = document.createElement('span');
    badge.className = `badge ${level}`.trim();
    badge.textContent = text;

    li.append(main, badge);
    list.append(li);
  }
}

function formatQty(n) {
  const num = Number(n);
  return Number.isInteger(num) ? String(num) : String(num);
}

/* ── 新增 / 編輯 ───────────────────────── */

function fillCategorySelect() {
  const sel = $('#f-category');
  sel.innerHTML = '';
  for (const cat of Object.keys(settings.shelfLife)) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    sel.append(opt);
  }
}

function updateExpiryHint() {
  const bought = $('#f-bought').value;
  const days = $('#f-days').value;
  const hint = $('#expiry-hint');
  if (!bought || days === '') {
    hint.textContent = '';
    return;
  }
  const expiry = addDays(bought, days);
  hint.textContent = `到期日：${expiry}`;
}

function showPane(id) {
  document.querySelectorAll('#view-add .pane').forEach((p) => p.classList.toggle('is-active', p.id === id));
  document.querySelectorAll('#add-tabs .tab').forEach((t) => t.classList.toggle('is-active', t.dataset.pane === id));
}

function openAddForm(item, returnView) {
  editingId = item ? item.id : null;
  addFormReturnView = returnView || 'view-list';

  // 進來時一定要把上一次可能卡住的解析狀態清乾淨，
  // 否則按鈕會停在 disabled 的「解析中…」，之後再也按不動
  cancelParse();
  resetParseButtons();

  fillCategorySelect();

  $('#view-add').querySelector('h1').textContent = item ? '編輯食材' : '新增食材';
  $('#form-add').querySelector('.primary-btn').textContent = item ? '儲存' : '加入冰箱';

  // 編輯既有品項時不需要匯入分頁
  $('#add-tabs').hidden = !!item;
  if (item) {
    showPane('form-add');
  } else {
    clearImages();
    $('#f-receipt').value = '';
    $('#f-shortcut').value = DEMO ? DEMO_SHORTCUT : '';
    $('#shortcut-status').textContent = '';
    $('#parse-status').textContent = '';
    $('#image-status').textContent = '';
    // 沒有 Gemini 金鑰就不能上傳圖片，直接給捷徑分頁
    showPane(settings.apiKey ? 'pane-image' : 'pane-shortcut');
  }

  if (item) {
    $('#f-name').value = item.name;
    $('#f-category').value = item.category;
    $('#f-qty').value = item.quantity ?? '';
    $('#f-unit').value = item.unit || '';
    $('#f-bought').value = item.bought;
    $('#f-days').value = daysBetween(item.bought, item.expiry);
    $('#f-price').value = hasPrice(item) ? item.price : '';
    $('#f-note').value = item.note || '';
  } else {
    $('#form-add').reset();
    $('#f-qty').value = 1;
    $('#f-unit').value = '個';
    $('#f-bought').value = todayStr();
    $('#f-category').value = '蔬果';
    $('#f-days').value = settings.shelfLife['蔬果'];
    $('#f-price').value = '';
    $('#f-note').value = '';
  }

  updateExpiryHint();
  showView('view-add');
}

/** 離開新增／編輯畫面，回到當初進來的地方 */
function leaveAddForm() {
  const target = addFormReturnView;
  editingId = null;
  addFormReturnView = 'view-list';
  // 還在跑的解析要中止，不然它稍後回來會把使用者硬拉到確認頁
  cancelParse();
  resetParseButtons();
  render();
  if (target === 'view-history') renderHistory();
  showView(target);
}

function submitForm(e) {
  e.preventDefault();
  const name = $('#f-name').value.trim();
  if (!name) {
    $('#f-name').focus();
    return;
  }

  const bought = $('#f-bought').value || todayStr();
  const days = $('#f-days').value === '' ? 0 : Number($('#f-days').value);
  const rawPrice = $('#f-price').value;

  const data = {
    name,
    category: $('#f-category').value,
    quantity: $('#f-qty').value === '' ? null : Number($('#f-qty').value),
    unit: $('#f-unit').value.trim(),
    price: rawPrice === '' ? null : Math.max(0, Math.round(Number(rawPrice))),
    note: $('#f-note').value.trim(),
    bought,
    expiry: addDays(bought, days),
  };

  if (editingId) {
    const idx = items.findIndex((it) => it.id === editingId);
    if (idx !== -1) items[idx] = { ...items[idx], ...data };
  } else {
    items.push({
      id: newId(),
      ...data,
      status: 'in_fridge',
      addedAt: new Date().toISOString(),
    });
  }

  saveItems(items);
  leaveAddForm();
}

/* ── AI 解析 ───────────────────────────── */

let drafts = [];
let pendingImages = [];          // { id, file, url }

/** 超過這個邊長就先縮圖，避免單次請求撞到 20MB 上限 */
const MAX_IMAGE_EDGE = 2000;

function buildPrompt(categories, fromImages) {
  const source = fromImages
    ? `以下的圖片是台灣全聯福利中心（PX Mart）app 的訂單明細截圖，或是紙本發票的照片。
可能有多張，那是同一次購買因為畫面太長而分次截圖的結果——請當成同一份訂單合併處理，
上下重疊的部分不要把同一個品項算兩次。`
    : `以下是台灣全聯福利中心（PX Mart）的購物明細文字，可能是 OCR 辨識的結果，
格式凌亂、有錯字、有多餘的欄位。`;

  return `你是一個幫忙整理冰箱庫存的助手。${source}

請找出「買回家會放進冰箱或廚房的食品」，整理成清單。

規則：
1. name 要完整照抄明細上的商品名稱，包含品牌、口味、產地和規格。
   例如「林鳳營鮮乳936ML」就寫「林鳳營鮮乳936ML」，不要縮短成「鮮奶」。
   不要翻譯、改寫，也不要補上明細裡沒有的品牌。品名分成兩行時請接起來。
2. 另外從品名或欄位中抽出數量與單位。「300G」→ quantity=300、unit="克"；
   「936ML」→ quantity=936、unit="毫升"；沒寫重量的就用包裝數，例如 quantity=1、unit="盒"。
3. price 填「這一項總共付了多少錢」的整數台幣金額，也就是明細上那一行的小計，**不是單價**。
   買 2 盒雞蛋共 178 元，price 就填 178，不要填 89。
   有折扣或促銷價時以實際付款金額為準。看不出金額就填 0。
4. 完全排除非食品：塑膠袋、購物袋、衛生紙、清潔劑、洗髮精、電池等等；
   也排除不是商品的行：統一編號、發票號碼、小計、總計、折扣、找零、點數、會員資訊。
5. category 必須是這幾個之一：${categories.join('、')}。
6. shelfDays 填「從今天算起還能放幾天」的合理估計值。
   生鮮蔬果肉類抓短一點，冷凍與調味料可以長一點。
7. 如果找不到任何食品，回傳空陣列。`;
}

/** 呼叫 Gemini，把文字或圖片轉成品項陣列 */
async function callGemini({ text = '', imageParts = [], signal }) {
  const categories = Object.keys(settings.shelfLife);
  const parts = [{ text: buildPrompt(categories, imageParts.length > 0) }];

  for (const part of imageParts) parts.push({ inlineData: part });
  if (text) parts.push({ text: `\n明細文字：\n"""\n${text}\n"""` });

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            name: { type: 'STRING' },
            category: { type: 'STRING', enum: categories },
            quantity: { type: 'NUMBER' },
            unit: { type: 'STRING' },
            price: { type: 'INTEGER' },
            shelfDays: { type: 'INTEGER' },
          },
          required: ['name', 'category', 'quantity', 'unit', 'price', 'shelfDays'],
        },
      },
    },
  };

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/` +
    `${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(settings.apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    let detail = '';
    try {
      const err = await res.json();
      detail = err?.error?.message || '';
    } catch { /* 回應不是 JSON 就算了 */ }
    throw new Error(`HTTP ${res.status}${detail ? `：${detail}` : ''}`);
  }

  const data = await res.json();
  const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!out) throw new Error('AI 沒有回傳內容，可能是內容太長或被安全機制擋下。');

  // 保險：萬一模型多包了一層 ``` 圍欄
  const clean = out.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  const parsed = JSON.parse(clean);
  return Array.isArray(parsed) ? parsed : [];
}

/* ── 圖片處理 ──────────────────────────── */

function readAsInlineData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve({ mimeType: file.type || 'image/jpeg', data: url.slice(url.indexOf(',') + 1) });
    };
    reader.onerror = () => reject(new Error(file.name || '未命名檔案'));
    reader.readAsDataURL(file);
  });
}

/**
 * 把檔案轉成 Gemini 的 inlineData。
 * 太大的照片先縮圖，但縮圖需要瀏覽器能解碼該格式——
 * 解不開就原檔送出，Gemini 本身支援 HEIC / HEIF。
 */
async function fileToImagePart(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest > MAX_IMAGE_EDGE) {
      const scale = MAX_IMAGE_EDGE / longest;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const url = canvas.toDataURL('image/jpeg', 0.85);
      return { mimeType: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
    }
    bitmap.close();
  } catch { /* 解不開就照原檔送 */ }
  return readAsInlineData(file);
}

function addImages(fileList) {
  for (const file of fileList) {
    if (!file.type.startsWith('image/') && !/\.(heic|heif)$/i.test(file.name)) continue;
    pendingImages.push({ id: newId(), file, url: URL.createObjectURL(file) });
  }
  renderPreviews();
}

function removeImage(id) {
  const idx = pendingImages.findIndex((p) => p.id === id);
  if (idx === -1) return;
  URL.revokeObjectURL(pendingImages[idx].url);
  pendingImages.splice(idx, 1);
  renderPreviews();
}

function clearImages() {
  for (const p of pendingImages) URL.revokeObjectURL(p.url);
  pendingImages = [];
  renderPreviews();
}

function renderPreviews() {
  const box = $('#image-previews');
  box.innerHTML = '';
  box.hidden = pendingImages.length === 0;

  for (const p of pendingImages) {
    const cell = document.createElement('div');
    cell.className = 'preview';

    const img = document.createElement('img');
    img.src = p.url;
    img.alt = p.file.name;
    // 瀏覽器不認得的格式（例如部分 HEIC）就退回顯示檔名
    img.addEventListener('error', () => {
      const fallback = document.createElement('div');
      fallback.className = 'preview-fallback';
      fallback.textContent = p.file.name;
      img.replaceWith(fallback);
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'preview-del';
    del.textContent = '×';
    del.setAttribute('aria-label', `移除 ${p.file.name}`);
    del.addEventListener('click', () => removeImage(p.id));

    cell.append(img, del);
    box.append(cell);
  }
}

/* ── 解析流程 ──────────────────────────── */

function showError(el, msg) {
  el.className = 'hint is-bad';
  el.textContent = msg;
}

function hasApiKey(el) {
  if (settings.apiKey) return true;
  showError(el, '還沒設定 API key，請先到設定頁填入。');
  return false;
}

/** 網路卡住時不能無限等下去，時間到就中止並告訴使用者 */
const PARSE_TIMEOUT_MS = 60000;
const PARSE_IDLE_LABEL = 'AI 解析';

let parseAbort = null;   // 進行中的解析，離開畫面時要中止掉

function setParseBusy(btn) {
  btn.disabled = true;
  btn.textContent = '解析中…';
}

/**
 * 讓兩個解析按鈕都回到可以按的狀態。
 * 一律用固定字串還原，不要從 DOM 讀當下的文字——
 * 那樣一旦讀到「解析中…」就會把它永久寫回去。
 */
function resetParseButtons() {
  for (const id of ['#btn-parse', '#btn-parse-image']) {
    const btn = $(id);
    btn.disabled = false;
    btn.textContent = PARSE_IDLE_LABEL;
  }
}

/** 使用者離開新增畫面時，把還在跑的解析中止掉 */
function cancelParse() {
  if (parseAbort) {
    parseAbort.abort();
    parseAbort = null;
  }
}

async function runParse({ text, imageParts, statusEl, btn, emptyMsg }) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, PARSE_TIMEOUT_MS);

  parseAbort = controller;
  setParseBusy(btn);
  statusEl.className = 'hint';
  statusEl.textContent = `正在請 AI 讀取，最多等 ${PARSE_TIMEOUT_MS / 1000} 秒。`;

  try {
    const result = await callGemini({ text, imageParts, signal: controller.signal });

    // 使用者已經離開了就什麼都別做，不要把人硬拉回確認頁
    if (controller.signal.aborted) return;

    if (!result.length) {
      showError(statusEl, emptyMsg);
      return;
    }

    statusEl.textContent = '';
    openConfirm(result, 'AI 猜的保存天數不一定準，尤其生鮮，請自己調整。');
  } catch (err) {
    if (timedOut) {
      showError(statusEl, '等太久沒有回應，可能是網路不穩或圖片太大。請再按一次，或改用「貼上文字」。');
    } else if (err.name === 'AbortError') {
      statusEl.textContent = '';   // 使用者自己離開畫面取消的，不是錯誤
    } else {
      showError(statusEl, `解析失敗：${err.message}`);
    }
  } finally {
    clearTimeout(timer);
    if (parseAbort === controller) parseAbort = null;
    resetParseButtons();
  }
}

async function parseReceiptText() {
  const statusEl = $('#parse-status');
  const text = $('#f-receipt').value.trim();

  if (!hasApiKey(statusEl)) return;
  if (!text) {
    showError(statusEl, '請先貼上明細文字。');
    return;
  }

  await runParse({
    text,
    imageParts: [],
    statusEl,
    btn: $('#btn-parse'),
    emptyMsg: '這段文字裡沒有找到食品，請確認貼上的內容是否正確。',
  });
}

async function parseImages() {
  const statusEl = $('#image-status');
  const btn = $('#btn-parse-image');

  if (!hasApiKey(statusEl)) return;
  if (!pendingImages.length) {
    showError(statusEl, '請先選擇圖片。');
    return;
  }

  setParseBusy(btn);
  statusEl.className = 'hint';
  statusEl.textContent = '正在處理圖片…';

  let imageParts;
  try {
    imageParts = await Promise.all(pendingImages.map((p) => fileToImagePart(p.file)));
  } catch (err) {
    resetParseButtons();
    showError(statusEl, `圖片讀取失敗：${err.message}`);
    return;
  }
  // 這裡刻意讓按鈕保持 disabled 到 runParse 接手，中間沒有可以連點兩次的空窗

  await runParse({
    text: '',
    imageParts,
    statusEl,
    btn,
    emptyMsg: '圖片裡沒有找到食品，請確認截到的是訂單明細的部分。',
  });
}

/** 把解析結果放進確認頁。不管來源是哪一種，都要經過這一頁才會存 */
function openConfirm(rows, note, source = '') {
  drafts = rows.map((r) => {
    const d = { id: newId(), ...toDraft(r, settings.shelfLife) };
    if (source) {
      const warnings = [];
      d.sourceLine = sourceLineFor(d.name, source);
      if (!d.sourceLine) warnings.push('原文裡找不到這個品名，請對照收據。');
      if (d.price !== null && !priceInSource(d.price, source)) {
        warnings.push('原文裡找不到這個價格，請對照收據。');
      }
      d.warning = warnings.join('\n');
    }
    return d;
  });
  $('#confirm-note').textContent = note;
  renderDrafts();
  showView('view-confirm');
  fitDraftNames();   // 畫面顯示之後才量得到高度
}

/* ── iPhone 捷徑匯入 ───────────────────── */

function importShortcut() {
  const statusEl = $('#shortcut-status');
  const { rows, skipped, excluded, source } = parseShortcutText($('#f-shortcut').value);

  if (!rows.length) {
    showError(statusEl, '沒有讀到品項。請先執行「冰箱收據」捷徑，再貼上它複製的結果。');
    return;
  }
  statusEl.textContent = '';
  const notes = ['保存天數用的是設定頁的分類預設值。請對照收據確認品名、數量和價格。'];
  if (!source) notes.push('結果裡沒有附上收據原文，所以無法檢查品名和價格。請確認捷徑的「文字」動作有 [原文] 和「重複結果」。');
  if (excluded.length) notes.push(`已排除非食品：${excluded.join('、')}`);
  if (skipped.length) notes.push(`有 ${skipped.length} 行看不懂，沒有匯入：${skipped.join('；')}`);
  openConfirm(rows, notes.join('\n'), source);
}

/** 讀剪貼板需要使用者同意；讀不到就請他自己貼到文字框 */
async function pasteShortcut() {
  try {
    $('#f-shortcut').value = await navigator.clipboard.readText();
  } catch {
    showError($('#shortcut-status'), '讀不到剪貼板。請長按下面的文字框貼上，再按「匯入」。');
    return;
  }
  importShortcut();
}

async function copyShortcutPrompt() {
  const statusEl = $('#prompt-status');
  const text = buildShortcutPrompt(Object.keys(settings.shelfLife));
  $('#shortcut-prompt').value = text;
  try {
    await navigator.clipboard.writeText(text);
    statusEl.className = 'hint is-ok';
    statusEl.textContent = '已複製提示詞。';
  } catch {
    showError(statusEl, '無法自動複製，請長按上面的文字全選後複製。');
  }
}

function fitDraftNames() {
  document.querySelectorAll('.draft-head textarea').forEach(fitHeight);
}

function fitHeight(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

function renderDrafts() {
  const box = $('#confirm-list');
  box.innerHTML = '';

  for (const d of drafts) {
    const card = document.createElement('div');
    card.className = 'draft';

    // 名稱 + 刪除
    const head = document.createElement('div');
    head.className = 'draft-head';

    // 用 textarea 才能換行顯示完整品名；內容本身仍是一行
    const nameInput = document.createElement('textarea');
    nameInput.rows = 1;
    nameInput.value = d.name;
    nameInput.setAttribute('aria-label', '品名');
    nameInput.addEventListener('input', () => {
      if (/\n/.test(nameInput.value)) nameInput.value = nameInput.value.replace(/\n/g, '');
      d.name = nameInput.value;
      fitHeight(nameInput);
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'draft-del';
    del.textContent = '×';
    del.setAttribute('aria-label', `移除 ${d.name}`);
    del.addEventListener('click', () => {
      drafts = drafts.filter((x) => x.id !== d.id);
      renderDrafts();
      fitDraftNames();
    });

    head.append(nameInput, del);

    // 分類 / 數量 / 單位 / 天數
    const grid = document.createElement('div');
    grid.className = 'draft-grid';

    const catSel = document.createElement('select');
    for (const cat of Object.keys(settings.shelfLife)) {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      catSel.append(opt);
    }
    catSel.value = d.category;
    catSel.addEventListener('change', () => { d.category = catSel.value; });

    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.inputMode = 'decimal';
    qtyInput.min = '0';
    qtyInput.step = 'any';
    qtyInput.value = d.quantity;
    qtyInput.addEventListener('input', () => { d.quantity = Number(qtyInput.value); });

    const unitInput = document.createElement('input');
    unitInput.type = 'text';
    unitInput.value = d.unit;
    unitInput.addEventListener('input', () => { d.unit = unitInput.value; });

    const daysInput = document.createElement('input');
    daysInput.type = 'number';
    daysInput.inputMode = 'numeric';
    daysInput.min = '0';
    daysInput.value = d.days;

    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.inputMode = 'numeric';
    priceInput.min = '0';
    priceInput.step = '1';
    priceInput.value = d.price ?? '';
    priceInput.placeholder = '沒讀到';
    priceInput.addEventListener('input', () => {
      d.price = priceInput.value === '' ? null : Math.max(0, Math.round(Number(priceInput.value)));
      // 使用者已經自己確認過價格，只留下品名的提醒
      warning.textContent = (d.warning || '').split('\n').filter((w) => !w.includes('價格')).join('\n');
      warning.hidden = !warning.textContent;
    });

    // 品名可能被模型縮短，附上原文那一行方便對照
    const sourceLine = document.createElement('p');
    sourceLine.className = 'draft-source';
    sourceLine.textContent = d.sourceLine ? `原文：${d.sourceLine}` : '';
    sourceLine.hidden = !d.sourceLine;

    const warning = document.createElement('p');
    warning.className = 'draft-warning';
    warning.textContent = d.warning || '';
    warning.hidden = !d.warning;

    const expiryLine = document.createElement('p');
    expiryLine.className = 'draft-expiry';
    const paintExpiry = () => { expiryLine.textContent = `到期日：${addDays(todayStr(), d.days)}`; };
    daysInput.addEventListener('input', () => {
      d.days = daysInput.value === '' ? 0 : Number(daysInput.value);
      paintExpiry();
    });
    paintExpiry();

    grid.append(
      labelled('分類', catSel, 'col-wide'),
      labelled('數量', qtyInput),
      labelled('單位', unitInput),
    );

    const grid2 = document.createElement('div');
    grid2.className = 'draft-grid';
    grid2.append(
      labelled('可放幾天', daysInput),
      labelled('總價（元）', priceInput),
    );

    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.placeholder = '註解（選填）';
    noteInput.value = d.note;
    noteInput.addEventListener('input', () => { d.note = noteInput.value; });

    card.append(head, sourceLine, grid, grid2, warning, noteInput, expiryLine);
    box.append(card);
  }

  const total = drafts.reduce((s, d) => s + (Number(d.price) || 0), 0);
  $('#btn-commit').textContent = total
    ? `加入冰箱（${drafts.length} 項・共 $${total}）`
    : `加入冰箱（${drafts.length} 項）`;
  $('#btn-commit').disabled = drafts.length === 0;
}

function labelled(text, control, cls) {
  const label = document.createElement('label');
  if (cls) label.className = cls;
  const span = document.createElement('span');
  span.textContent = text;
  label.append(span, control);
  return label;
}

function commitDrafts() {
  const today = todayStr();
  for (const d of drafts) {
    items.push({
      id: newId(),
      name: d.name.trim() || '未命名',
      category: d.category,
      quantity: Number.isFinite(d.quantity) ? d.quantity : null,
      unit: d.unit.trim(),
      price: d.price,
      note: d.note.trim(),
      bought: today,
      expiry: addDays(today, d.days),
      status: 'in_fridge',
      addedAt: new Date().toISOString(),
    });
  }
  const n = drafts.length;
  drafts = [];
  clearImages();
  $('#f-receipt').value = '';
  $('#f-shortcut').value = '';
  saveItems(items);
  render();
  showView('view-list');
  showToast(`已加入 ${n} 項`);
}

/* ── 消費紀錄 ──────────────────────────── */

let historyRange = '30';

function shortDate(dateStr) {
  return dateStr ? dateStr.slice(5).replace('-', '/') : '';
}

function money(n) {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function statCard(label, value, sub, danger) {
  const card = document.createElement('div');
  card.className = 'stat-card';

  const l = document.createElement('div');
  l.className = 'stat-label';
  l.textContent = label;

  const v = document.createElement('div');
  v.className = 'stat-value' + (danger ? ' is-danger' : '');
  v.textContent = value;

  const s = document.createElement('div');
  s.className = 'stat-sub';
  s.textContent = sub;

  card.append(l, v, s);
  return card;
}

function histSection(title) {
  const sec = document.createElement('div');
  sec.className = 'hist-section';
  const h = document.createElement('p');
  h.className = 'hist-title';
  h.textContent = title;
  sec.append(h);
  return sec;
}

function barRow(label, valueText, ratio) {
  const row = document.createElement('div');
  row.className = 'bar-row';

  const head = document.createElement('div');
  head.className = 'bar-head';
  const l = document.createElement('span');
  l.textContent = label;
  const v = document.createElement('b');
  v.textContent = valueText;
  head.append(l, v);

  const track = document.createElement('div');
  track.className = 'bar-track';
  const fill = document.createElement('div');
  fill.className = 'bar-fill';
  fill.style.width = `${Math.max(2, Math.round(ratio * 100))}%`;
  track.append(fill);

  row.append(head, track);
  return row;
}

function historyRow(it) {
  const li = document.createElement('li');
  li.className = 'hist-row';

  const main = document.createElement('div');
  main.className = 'hist-main';

  const name = document.createElement('div');
  name.className = 'hist-name';
  name.textContent = it.name;

  const meta = document.createElement('div');
  meta.className = 'hist-meta';

  const tagClass = { used: ' is-used', discarded: ' is-discarded' };
  const tag = document.createElement('span');
  tag.className = 'hist-tag' + (tagClass[it.status] || '');
  tag.textContent = STATUS_TEXT[it.status] || it.status;
  meta.append(tag);

  const qty = it.quantity ? `${formatQty(it.quantity)} ${it.unit || ''}`.trim() : '';
  const removed = it.removedAt ? `${shortDate(isoToDateStr(it.removedAt))} 處理` : '';
  meta.append(document.createTextNode(
    [it.category, qty, `買於 ${shortDate(it.bought)}`, removed].filter(Boolean).join(' · '),
  ));

  main.append(name, meta);

  if (it.note) {
    const note = document.createElement('div');
    note.className = 'hist-note';
    note.textContent = it.note;
    main.append(note);
  }

  const price = document.createElement('span');
  if (hasPrice(it)) {
    price.className = 'hist-price';
    price.textContent = money(Number(it.price));
  } else {
    price.className = 'hist-price is-none';
    price.textContent = '—';
  }

  li.append(main, price);
  li.addEventListener('click', () => openAddForm(it, 'view-history'));
  return li;
}

function renderHistory() {
  const box = $('#history-body');
  box.innerHTML = '';

  document.querySelectorAll('#range-tabs .range-tab').forEach((t) =>
    t.classList.toggle('is-active', t.dataset.range === historyRange),
  );

  const from = historyRange === 'all' ? null : addDays(todayStr(), -Number(historyRange));
  const { bought, discarded, totalSpent, wasted, boughtThenWasted, wastePct, missingPrice } =
    summarize(items, from);

  if (!bought.length && !discarded.length) {
    const empty = document.createElement('div');
    empty.className = 'hist-empty';
    empty.textContent = '這段期間還沒有紀錄。';
    box.append(empty);
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'stat-grid';
  grid.append(
    statCard('總支出', money(totalSpent), `${bought.length} 項`),
    statCard(
      '丟掉的錢',
      money(wasted),
      discarded.length ? `這段期間丟棄 ${discarded.length} 項` : '沒有丟棄',
      wasted > 0,
    ),
  );
  box.append(grid);

  if (boughtThenWasted > 0) {
    const line = document.createElement('p');
    line.className = 'hist-note-line';
    line.textContent =
      `這段期間買的食材，已丟掉 ${wastePct}%（${money(boughtThenWasted)} / ${money(totalSpent)}）。`;
    box.append(line);
  }

  if (missingPrice) {
    const note = document.createElement('p');
    note.className = 'hist-note-line';
    note.textContent = `其中 ${missingPrice} 項沒有填價格，沒有計入金額。`;
    box.append(note);
  }

  // 各分類花費
  const byCat = new Map();
  for (const it of bought) byCat.set(it.category, (byCat.get(it.category) || 0) + priceOf(it));
  const cats = [...byCat.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (cats.length) {
    const sec = histSection('各分類花費');
    const max = cats[0][1];
    for (const [cat, amount] of cats) sec.append(barRow(cat, money(amount), amount / max));
    box.append(sec);
  }

  // 最常買的品項
  const byName = new Map();
  for (const it of bought) {
    const cur = byName.get(it.name) || { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += priceOf(it);
    byName.set(it.name, cur);
  }
  const top = [...byName.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].amount - a[1].amount)
    .slice(0, 8);
  if (top.length) {
    const sec = histSection('最常買的品項');
    const max = top[0][1].count;
    for (const [name, v] of top) {
      // 金額 0 通常代表沒填價格，而不是真的免費，那就別顯示 $0
      const label = v.amount > 0 ? `${v.count} 次・${money(v.amount)}` : `${v.count} 次`;
      sec.append(barRow(name, label, v.count / max));
    }
    box.append(sec);
  }

  // 明細
  const detail = histSection('明細（點一下可以改價格或寫註解）');
  const list = document.createElement('ul');
  list.className = 'hist-list';
  const sorted = [...bought].sort(
    (a, b) => (b.bought || '').localeCompare(a.bought || '')
      || (b.addedAt || '').localeCompare(a.addedAt || ''),
  );
  for (const it of sorted) list.append(historyRow(it));
  detail.append(list);
  box.append(detail);

  const actions = document.createElement('div');
  actions.className = 'hist-actions';
  const csvBtn = document.createElement('button');
  csvBtn.type = 'button';
  csvBtn.className = 'secondary-btn';
  csvBtn.style.width = '100%';
  csvBtn.textContent = '匯出 CSV（可用 Excel 或試算表打開）';
  csvBtn.addEventListener('click', exportCsv);
  actions.append(csvBtn);
  box.append(actions);
}

function exportCsv() {
  // 開頭加 BOM，Excel 才會認得這是 UTF-8，中文不會變亂碼。
  // 寫成 \uFEFF 而不是直接打那個字元——它是隱形的，原始碼裡看不出來。
  const blob = new Blob(['\uFEFF' + buildCsv(items)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fridge-${todayStr()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ── 操作選單 ──────────────────────────── */

function openSheet(id) {
  const item = items.find((it) => it.id === id);
  if (!item) return;
  sheetTargetId = id;
  $('#sheet-title').textContent = item.name;
  $('#sheet').hidden = false;
  $('#sheet-backdrop').hidden = false;
}

function closeSheet() {
  sheetTargetId = null;
  $('#sheet').hidden = true;
  $('#sheet-backdrop').hidden = true;
}

function markStatus(id, status) {
  const idx = items.findIndex((it) => it.id === id);
  if (idx === -1) return;
  const item = items[idx];
  items[idx] = { ...item, status, removedAt: new Date().toISOString() };
  saveItems(items);
  render();
  showToast(
    `${item.name} 已${status === 'used' ? '吃掉' : '丟棄'}`,
    () => {
      const i = items.findIndex((it) => it.id === id);
      if (i !== -1) {
        const { removedAt, ...rest } = items[i];
        items[i] = { ...rest, status: 'in_fridge' };
        saveItems(items);
        render();
      }
    },
  );
}

/* ── 提示條 ────────────────────────────── */

function showToast(msg, onUndo) {
  clearTimeout(undoTimer);
  $('#toast-msg').textContent = msg;
  $('#toast').hidden = false;

  // 沒有復原動作時就不顯示那顆按鈕
  const btn = $('#toast-undo');
  btn.hidden = typeof onUndo !== 'function';
  btn.onclick = btn.hidden ? null : () => { onUndo(); hideToast(); };

  undoTimer = setTimeout(hideToast, 4500);
}

function hideToast() {
  clearTimeout(undoTimer);
  $('#toast').hidden = true;
  $('#toast-undo').onclick = null;
}

/* ── 設定 ──────────────────────────────── */

function renderSettings() {
  $('#s-apikey').value = settings.apiKey;
  $('#s-model').value = settings.model;
  $('#key-status').textContent = '';
  $('#key-status').className = 'hint';
  $('#model-list').hidden = true;

  $('#shortcut-prompt').value = buildShortcutPrompt(Object.keys(settings.shelfLife));
  $('#prompt-status').textContent = '';
  $('#restore-status').textContent = '';
  $('#app-version').textContent = `目前版本：${APP_VERSION}`;

  const box = $('#shelf-life-editor');
  box.innerHTML = '';
  for (const [cat, days] of Object.entries(settings.shelfLife)) {
    const row = document.createElement('div');
    row.className = 'shelf-row';

    const label = document.createElement('span');
    label.textContent = cat;

    const input = document.createElement('input');
    input.type = 'number';
    input.inputMode = 'numeric';
    input.min = '0';
    input.value = days;
    input.addEventListener('change', () => {
      const v = Number(input.value);
      settings.shelfLife[cat] = Number.isFinite(v) && v >= 0 ? v : 0;
      input.value = settings.shelfLife[cat];
      saveSettings(settings);
    });

    const unit = document.createElement('em');
    unit.textContent = '天';

    row.append(label, input, unit);
    box.append(row);
  }
}

/** 列出可用型號，點一下就切換 */
function renderModelList(names) {
  const box = $('#model-list');
  box.innerHTML = '';

  if (!names.length) {
    box.hidden = true;
    return;
  }

  for (const name of names) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'model-item' + (name === settings.model ? ' is-current' : '');

    const label = document.createElement('span');
    label.className = 'model-name';
    label.textContent = name;
    btn.append(label);

    if (name === settings.model) {
      const tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = '✓';
      btn.append(tick);
    }

    btn.addEventListener('click', () => {
      settings.model = name;
      saveSettings(settings);
      $('#s-model').value = name;
      renderModelList(names);
      const status = $('#key-status');
      status.className = 'hint is-ok';
      status.textContent = `已改用型號 ${name}。`;
    });

    box.append(btn);
  }

  box.hidden = false;
}

/** 用 ListModels 端點驗證 key，並列出所有能產生內容的型號 */
async function testApiKey() {
  const status = $('#key-status');
  const key = $('#s-apikey').value.trim();
  const model = $('#s-model').value.trim();

  if (!key) {
    status.className = 'hint is-bad';
    status.textContent = '請先填入 API key。';
    $('#model-list').hidden = true;
    return;
  }

  status.className = 'hint';
  status.textContent = '測試中…';

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
    );
    if (!res.ok) {
      status.className = 'hint is-bad';
      status.textContent = `連線失敗（HTTP ${res.status}）。請確認 key 是否正確。`;
      $('#model-list').hidden = true;
      return;
    }

    const data = await res.json();
    // 只留能拿來產生內容的型號（排除 embedding、aqa 之類）
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .sort();

    if (names.includes(model)) {
      status.className = 'hint is-ok';
      status.textContent = `連線成功，型號 ${model} 可用。以下是你帳號可用的 ${names.length} 個型號：`;
    } else {
      status.className = 'hint is-bad';
      status.textContent = `Key 沒問題，但找不到型號「${model}」。請從下面挑一個：`;
    }
    renderModelList(names);
  } catch (err) {
    status.className = 'hint is-bad';
    status.textContent = `連線失敗：${err.message}`;
    $('#model-list').hidden = true;
  }
}

function exportBackup() {
  const blob = new Blob([buildBackup(items, settings)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fridge-backup-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function restoreBackup(file) {
  const statusEl = $('#restore-status');
  statusEl.className = 'hint';
  statusEl.textContent = '';

  try {
    const { added, duplicate, invalid, shelfLife } = readBackup(await file.text(), items);
    const ok = confirm(
      `要從備份加入 ${added.length} 筆紀錄嗎？\n`
      + `已經有的 ${duplicate} 筆會保留現在的內容。\n`
      + '各分類的預設保存天數會改成備份裡的設定。',
    );
    if (!ok) return;

    const nextItems = [...items, ...added];
    saveItems(nextItems);          // 空間不足會丟出錯誤，先存成功才更新畫面用的資料
    items = nextItems;
    settings.shelfLife = { ...settings.shelfLife, ...shelfLife };
    saveSettings(settings);
    render();
    renderSettings();

    statusEl.className = 'hint is-ok';
    statusEl.textContent = `已加入 ${added.length} 筆紀錄。`
      + (invalid ? `有 ${invalid} 筆格式不完整，沒有匯入。` : '');
  } catch (err) {
    showError(statusEl, `還原失敗：${err.message}`);
  }
}

/* ── 事件綁定 ──────────────────────────── */

$('#btn-add').addEventListener('click', () => openAddForm(null));
$('#btn-settings').addEventListener('click', () => {
  renderSettings();
  showView('view-settings');
});

$('#btn-history').addEventListener('click', () => {
  renderHistory();
  showView('view-history');
});

document.querySelectorAll('[data-back]').forEach((btn) =>
  btn.addEventListener('click', () => {
    // 新增／編輯畫面要回到當初進來的地方，其他畫面一律回清單
    if (btn.closest('.view').id === 'view-add') {
      leaveAddForm();
      return;
    }
    editingId = null;
    render();
    showView('view-list');
  }),
);

$('#range-tabs').addEventListener('click', (e) => {
  const range = e.target.dataset.range;
  if (!range) return;
  historyRange = range;
  renderHistory();
});

$('#add-tabs').addEventListener('click', (e) => {
  const pane = e.target.dataset.pane;
  if (pane) showPane(pane);
});

$('#btn-pick-images').addEventListener('click', () => $('#f-images').click());
$('#f-images').addEventListener('change', (e) => {
  addImages(e.target.files);
  e.target.value = '';           // 清空才能重選同一個檔案
  $('#image-status').textContent = '';
});
$('#btn-parse-image').addEventListener('click', parseImages);

$('#btn-paste-shortcut').addEventListener('click', pasteShortcut);
$('#btn-import-shortcut').addEventListener('click', importShortcut);
$('#btn-copy-prompt').addEventListener('click', copyShortcutPrompt);
$('#btn-parse').addEventListener('click', parseReceiptText);
$('#btn-commit').addEventListener('click', commitDrafts);
$('#confirm-back').addEventListener('click', () => showView('view-add'));

$('#form-add').addEventListener('submit', submitForm);
$('#f-bought').addEventListener('change', updateExpiryHint);
$('#f-days').addEventListener('input', updateExpiryHint);
$('#f-category').addEventListener('change', (e) => {
  const preset = settings.shelfLife[e.target.value];
  if (preset != null) $('#f-days').value = preset;
  updateExpiryHint();
});

$('#item-list').addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (row) openSheet(row.dataset.id);
});

$('#sheet').addEventListener('click', (e) => {
  const act = e.target.dataset.act;
  if (!act) return;
  const id = sheetTargetId;
  closeSheet();
  if (act === 'used' || act === 'discarded') markStatus(id, act);
  else if (act === 'edit') openAddForm(items.find((it) => it.id === id));
});
$('#sheet-backdrop').addEventListener('click', closeSheet);

$('#s-apikey').addEventListener('change', (e) => {
  settings.apiKey = e.target.value.trim();
  saveSettings(settings);
});
$('#s-model').addEventListener('change', (e) => {
  settings.model = e.target.value.trim() || DEFAULT_SETTINGS.model;
  e.target.value = settings.model;
  saveSettings(settings);
});
$('#btn-test-key').addEventListener('click', testApiKey);
$('#btn-reload').addEventListener('click', () => location.reload());
$('#btn-export').addEventListener('click', exportBackup);
$('#btn-restore').addEventListener('click', () => $('#f-restore').click());
$('#f-restore').addEventListener('change', (e) => {
  const [file] = e.target.files;
  if (file) restoreBackup(file);
  e.target.value = '';           // 清空才能重選同一個檔案
});
$('#btn-clear').addEventListener('click', () => {
  if (!confirm('確定要清空所有食材紀錄嗎？此動作無法復原。')) return;
  items = [];
  saveItems(items);
  render();
  showView('view-list');
});

/* 從背景切回來時重算剩餘天數（跨日情況） */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) render();
});

/* 範例模式：藏起會用到金鑰、檔案或剪貼板的功能 */
if (DEMO) {
  document.body.classList.add('is-demo');
  document.querySelectorAll('[data-demo-only]').forEach((el) => { el.hidden = false; });
  document.querySelectorAll('[data-demo-hide]').forEach((el) => { el.hidden = true; });
  $('#f-shortcut').rows = 13;
  $('#btn-import-shortcut').className = 'primary-btn';
}

render();

// 訪客只是試用，不需要安裝離線快取
if (!DEMO && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
