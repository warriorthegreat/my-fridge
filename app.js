/* 我的冰箱 — 第一階段：手動記錄 / 清單 / 吃掉 / 丟棄 */
'use strict';

const ITEMS_KEY = 'fridge.items.v1';
const SETTINGS_KEY = 'fridge.settings.v1';

const DEFAULT_SHELF_LIFE = {
  '蔬果': 5,
  '蛋豆魚肉': 3,
  '乳製品': 7,
  '飲料': 30,
  '冷凍': 90,
  '調味料': 180,
  '其他': 14,
};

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
  try {
    const raw = JSON.parse(localStorage.getItem(ITEMS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveItems(items) {
  localStorage.setItem(ITEMS_KEY, JSON.stringify(items));
}

function loadSettings() {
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
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

let items = loadItems();
let settings = loadSettings();
let editingId = null;
let sheetTargetId = null;
let undoTimer = null;

/* ── 日期 ──────────────────────────────── */

/** 今天的 YYYY-MM-DD（本地時區，非 UTC） */
function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' → 本地當天零時的 Date */
function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(dateStr, days) {
  const d = parseDate(dateStr);
  d.setDate(d.getDate() + Number(days));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function daysBetween(fromStr, toStr) {
  return Math.round((parseDate(toStr) - parseDate(fromStr)) / 86400000);
}

/** 剩餘天數 → 顯示文字與警示等級 */
function expiryLabel(expiry) {
  const left = daysBetween(todayStr(), expiry);
  if (left < 0) return { text: `過期 ${-left} 天`, level: 'is-danger', left };
  if (left === 0) return { text: '今天到期', level: 'is-danger', left };
  if (left === 1) return { text: '剩 1 天', level: 'is-danger', left };
  if (left <= 3) return { text: `剩 ${left} 天`, level: 'is-warn', left };
  return { text: `剩 ${left} 天`, level: '', left };
}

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

function openAddForm(item) {
  editingId = item ? item.id : null;
  fillCategorySelect();

  $('#view-add').querySelector('h1').textContent = item ? '編輯食材' : '新增食材';
  $('#form-add').querySelector('.primary-btn').textContent = item ? '儲存' : '加入冰箱';

  // 編輯時不需要發票分頁
  $('#add-tabs').hidden = !!item;
  if (item) {
    showPane('form-add');
  } else {
    $('#f-receipt').value = '';
    $('#parse-status').textContent = '';
    showPane('pane-paste');
  }

  if (item) {
    $('#f-name').value = item.name;
    $('#f-category').value = item.category;
    $('#f-qty').value = item.quantity ?? '';
    $('#f-unit').value = item.unit || '';
    $('#f-bought').value = item.bought;
    $('#f-days').value = daysBetween(item.bought, item.expiry);
  } else {
    $('#form-add').reset();
    $('#f-qty').value = 1;
    $('#f-unit').value = '個';
    $('#f-bought').value = todayStr();
    $('#f-category').value = '蔬果';
    $('#f-days').value = settings.shelfLife['蔬果'];
  }

  updateExpiryHint();
  showView('view-add');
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

  const data = {
    name,
    category: $('#f-category').value,
    quantity: $('#f-qty').value === '' ? null : Number($('#f-qty').value),
    unit: $('#f-unit').value.trim(),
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
  editingId = null;
  render();
  showView('view-list');
}

/* ── AI 解析發票 ───────────────────────── */

let drafts = [];

function buildPrompt(receiptText, categories) {
  return `你是一個幫忙整理冰箱庫存的助手。以下是台灣全聯福利中心（PX Mart）的購物發票，經過手機 OCR 辨識出來的文字，格式可能凌亂、有錯字、有多餘的欄位。

請從中找出「買回家會放進冰箱或廚房的食品」，整理成清單。

規則：
1. 把商品的簡稱、縮寫還原成一般人講的食材名稱。例如「特選豬絞肉300G」→「豬絞肉」、「林鳳營鮮乳936ML」→「鮮奶」。
2. 從品名或欄位中抽出數量與單位。像「300G」要變成 quantity=300、unit="克"；「936ML」→ quantity=936、unit="毫升"；沒寫重量的就用包裝數，例如 quantity=1、unit="盒"。
3. 完全排除非食品：塑膠袋、購物袋、衛生紙、清潔劑、洗髮精、電池、發票金額、統一編號、找零、小計、總計等等。
4. category 必須是這幾個之一：${categories.join('、')}。
5. shelfDays 填「從今天算起還能放幾天」的合理估計值。生鮮蔬果肉類抓短一點，冷凍與調味料可以長一點。
6. 如果整段文字裡找不到任何食品，回傳空陣列。

發票文字：
"""
${receiptText}
"""`;
}

/** 呼叫 Gemini，把發票文字轉成品項陣列 */
async function callGemini(receiptText) {
  const categories = Object.keys(settings.shelfLife);

  const body = {
    contents: [{ role: 'user', parts: [{ text: buildPrompt(receiptText, categories) }] }],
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
            shelfDays: { type: 'INTEGER' },
          },
          required: ['name', 'category', 'quantity', 'unit', 'shelfDays'],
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
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('AI 沒有回傳內容，可能是發票文字太長或被安全機制擋下。');

  // 保險：萬一模型多包了一層 ``` 圍欄
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  const parsed = JSON.parse(clean);
  return Array.isArray(parsed) ? parsed : [];
}

async function parseReceipt() {
  const status = $('#parse-status');
  const btn = $('#btn-parse');
  const text = $('#f-receipt').value.trim();

  if (!settings.apiKey) {
    status.className = 'hint is-bad';
    status.textContent = '還沒設定 API key，請先到設定頁填入。';
    return;
  }
  if (!text) {
    status.className = 'hint is-bad';
    status.textContent = '請先貼上發票文字。';
    return;
  }

  btn.disabled = true;
  btn.textContent = '解析中…';
  status.className = 'hint';
  status.textContent = '正在請 AI 讀發票，需要幾秒鐘。';

  try {
    const result = await callGemini(text);

    if (!result.length) {
      status.className = 'hint is-bad';
      status.textContent = '這段文字裡沒有找到食品，請確認貼上的內容是否正確。';
      return;
    }

    drafts = result.map((r) => ({
      id: newId(),
      name: String(r.name || '').trim() || '未命名',
      category: settings.shelfLife[r.category] != null ? r.category : '其他',
      quantity: Number.isFinite(Number(r.quantity)) ? Number(r.quantity) : 1,
      unit: String(r.unit || '').trim(),
      days: Number.isFinite(Number(r.shelfDays)) ? Math.max(0, Math.round(r.shelfDays)) : 7,
    }));

    status.textContent = '';
    renderDrafts();
    showView('view-confirm');
  } catch (err) {
    status.className = 'hint is-bad';
    status.textContent = `解析失敗：${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'AI 解析';
  }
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

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = d.name;
    nameInput.addEventListener('input', () => { d.name = nameInput.value; });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'draft-del';
    del.textContent = '×';
    del.setAttribute('aria-label', `移除 ${d.name}`);
    del.addEventListener('click', () => {
      drafts = drafts.filter((x) => x.id !== d.id);
      renderDrafts();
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

    const expiryLine = document.createElement('p');
    expiryLine.className = 'draft-expiry';
    const paintExpiry = () => { expiryLine.textContent = `到期日：${addDays(todayStr(), d.days)}`; };
    daysInput.addEventListener('input', () => {
      d.days = daysInput.value === '' ? 0 : Number(daysInput.value);
      paintExpiry();
    });
    paintExpiry();

    grid.append(
      labelled('分類', catSel),
      labelled('數量', qtyInput),
      labelled('單位', unitInput),
      labelled('天數', daysInput),
    );

    card.append(head, grid, expiryLine);
    box.append(card);
  }

  $('#btn-commit').textContent = `加入冰箱（${drafts.length} 項）`;
  $('#btn-commit').disabled = drafts.length === 0;
}

function labelled(text, control) {
  const label = document.createElement('label');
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
      bought: today,
      expiry: addDays(today, d.days),
      status: 'in_fridge',
      addedAt: new Date().toISOString(),
    });
  }
  const n = drafts.length;
  drafts = [];
  saveItems(items);
  render();
  showView('view-list');
  showToast(`已加入 ${n} 項`);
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
  const blob = new Blob([JSON.stringify({ items, settings }, null, 2)], {
    type: 'application/json',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `fridge-backup-${todayStr()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ── 事件綁定 ──────────────────────────── */

$('#btn-add').addEventListener('click', () => openAddForm(null));
$('#btn-settings').addEventListener('click', () => {
  renderSettings();
  showView('view-settings');
});

document.querySelectorAll('[data-back]').forEach((btn) =>
  btn.addEventListener('click', () => {
    editingId = null;
    render();
    showView('view-list');
  }),
);

$('#add-tabs').addEventListener('click', (e) => {
  const pane = e.target.dataset.pane;
  if (pane) showPane(pane);
});
$('#btn-parse').addEventListener('click', parseReceipt);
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
$('#btn-export').addEventListener('click', exportBackup);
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

render();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
