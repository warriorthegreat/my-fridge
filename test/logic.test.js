import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APP_VERSION, DEFAULT_SHELF_LIFE, addDays, daysBetween, expiryLabel, numberOrNull, hasPrice, isoToDateStr,
  summarize, toDraft, buildCsv, buildShortcutPrompt, parseShortcutText, priceInSource, sourceLineFor,
  buildBackup, readBackup,
} from '../logic.js';
import { isDemo, buildDemoItems, DEMO_SHORTCUT } from '../demo.js';

const item = (over) => ({
  name: '番茄', category: '蔬果', quantity: 1, unit: '盒', price: 100,
  bought: '2026-09-10', expiry: '2026-09-15', status: 'in_fridge', ...over,
});

/* 日期 */
test('加天數會正確跨月、跨年與處理閏年', () => {
  assert.equal(addDays('2026-01-30', 3), '2026-02-02');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-09-10', -30), '2026-08-11');
});

test('相差天數可以是負的', () => {
  assert.equal(daysBetween('2026-02-27', '2026-03-02'), 3);
  assert.equal(daysBetween('2026-03-02', '2026-02-27'), -3);
});

test('到期提醒的分界', () => {
  const today = '2026-09-10';
  const level = (d) => expiryLabel(d, today).level;
  assert.equal(expiryLabel('2026-09-08', today).text, '過期 2 天');
  assert.equal(expiryLabel('2026-09-10', today).text, '今天到期');
  assert.equal(level('2026-09-11'), 'is-danger');
  assert.equal(level('2026-09-13'), 'is-warn');
  assert.equal(level('2026-09-14'), '');
});

/* 價格 */
test('沒填價格和 0 元是兩回事', () => {
  for (const price of [undefined, null, '', '  ', 'abc', -5]) assert.equal(hasPrice({ price }), false);
  for (const price of [0, '0', 59]) assert.equal(hasPrice({ price }), true);
});

test('讀得懂常見的金額寫法', () => {
  assert.equal(numberOrNull('$1,280'), 1280);
  assert.equal(numberOrNull('NT$59'), 59);
  assert.equal(numberOrNull('１７８元'), 178);
});

/* 統計 */
test('上個月買、這個月丟的食材不會讓比例超過 100%', () => {
  const s = summarize([
    item({ price: 300, bought: '2026-07-01', status: 'discarded', removedAt: '2026-09-05T12:00:00' }),
    item({ price: 100, bought: '2026-09-02' }),
  ], '2026-09-01');
  assert.equal(s.totalSpent, 100);
  assert.equal(s.wasted, 300);        // 這段期間確實丟掉 300 元
  assert.equal(s.wastePct, 0);        // 但這段期間買的都還沒丟
});

test('浪費比例只看同一批購買的食材', () => {
  const s = summarize([
    item({ price: 50, status: 'discarded', removedAt: '2026-09-12T12:00:00' }),
    item({ price: 150, status: 'used', removedAt: '2026-09-12T12:00:00' }),
    item({ price: null }),
  ], '2026-09-01');
  assert.equal(s.wastePct, 25);
  assert.equal(s.boughtThenWasted, 50);
  assert.equal(s.missingPrice, 1);
});

test('沒有支出時不計算比例，全部期間包含所有資料', () => {
  assert.equal(summarize([], '2026-09-01').wastePct, null);
  assert.equal(summarize([item({ bought: '2020-01-01' })]).totalSpent, 100);
});

test('起始日當天算在期間內', () => {
  assert.equal(summarize([item({ bought: '2026-09-01' })], '2026-09-01').bought.length, 1);
});

/* 解析結果 */
test('缺欄位或異常的結果有合理的預設值', () => {
  assert.deepEqual(toDraft({}, DEFAULT_SHELF_LIFE), {
    name: '未命名', category: '其他', quantity: 1, unit: '', price: null, days: 14, note: '',
  });
  const d = toDraft({ name: ' 鮮奶 ', category: '乳製品', quantity: -2, price: 0 }, DEFAULT_SHELF_LIFE);
  assert.equal(d.name, '鮮奶');
  assert.equal(d.quantity, 1);
  assert.equal(d.price, null);
  assert.equal(d.days, 7);
});

test('不存在的分類改成其他，也不會誤認物件內建屬性', () => {
  for (const category of ['零食', 'constructor', undefined]) {
    assert.equal(toDraft({ category }, DEFAULT_SHELF_LIFE).category, '其他');
  }
});

test('使用者自訂的保存天數優先，模型有給天數就用模型的', () => {
  const shelf = { ...DEFAULT_SHELF_LIFE, '蔬果': 0 };
  assert.equal(toDraft({ category: '蔬果' }, shelf).days, 0);
  assert.equal(toDraft({ category: '蔬果', shelfDays: 4 }, shelf).days, 4);
});

/* 捷徑匯入 */
test('讀取捷徑複製的完整結果', () => {
  const r = parseShortcutText('[品項]\r\n番茄|蔬果|1|盒|59\r\n鮮奶|乳製品|2|瓶|178\r\n\r\n[原文]\r\n牛番茄 $59');
  assert.deepEqual(r.rows, [
    { name: '番茄', category: '蔬果', quantity: '1', unit: '盒', price: '59' },
    { name: '鮮奶', category: '乳製品', quantity: '2', unit: '瓶', price: '178' },
  ]);
  assert.equal(r.source, '牛番茄 $59');
  assert.deepEqual(r.skipped, []);
});

test('容忍模型多加的表頭、表格線、項目符號與全形分隔線', () => {
  const r = parseShortcutText('```\n品名|分類|數量|單位|總價\n|---|---|---|---|---|\n| 番茄 | 蔬果 | 1 | 盒 | 59 |\n- 鮮奶｜乳製品｜2｜瓶｜178\n1. 青江菜|蔬果|1|包|25\n```');
  assert.deepEqual(r.rows.map((x) => x.name), ['番茄', '鮮奶', '青江菜']);
  assert.deepEqual(r.skipped, []);
});

test('最後的價格留空仍然讀得到', () => {
  const r = parseShortcutText('番茄|蔬果|1|盒|');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].price, '');
});

test('看不懂的行會回報，不會默默丟掉', () => {
  const r = parseShortcutText('以下是清單：\n番茄|蔬果|59\n鮮奶|乳製品|2|瓶|178');
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.skipped, ['以下是清單：', '番茄|蔬果|59']);
});

test('空白內容不會出錯', () => {
  assert.deepEqual(parseShortcutText(''), { rows: [], skipped: [], excluded: [], source: '' });
  assert.deepEqual(parseShortcutText(undefined).rows, []);
});

test('抓得出原文裡沒有的價格', () => {
  const source = '牛番茄 600g x1 $59\n禮盒 $1,280';
  assert.equal(priceInSource(59, source), true);
  assert.equal(priceInSource(1280, source), true);
  assert.equal(priceInSource(60, source), false);
  assert.equal(priceInSource(28, source), false);   // 不能只比對到一部分
});

test('提示詞會帶入使用者的分類', () => {
  assert.match(buildShortcutPrompt(['蔬果', '飲料']), /分類只能是：蔬果、飲料。/);
});

test('提示詞要求完整保留品名', () => {
  assert.match(buildShortcutPrompt(['蔬果']), /品名要完整照抄，包含品牌、口味和規格/);
});

test('完整品名會原樣保留', () => {
  const { rows } = parseShortcutText('林鳳營 高品質鮮乳(全脂) 936ml|乳製品|2|瓶|178');
  assert.equal(toDraft(rows[0], DEFAULT_SHELF_LIFE).name, '林鳳營 高品質鮮乳(全脂) 936ml');
});

test('找得到品名在原文的那一行，縮短的品名看得出完整寫法', () => {
  const source = '全聯訂單\n林鳳營鮮乳 936ML\n$178\n義美古早味豆漿\n無糖 2L';
  assert.equal(sourceLineFor('林鳳營鮮乳936ml', source), '林鳳營鮮乳 936ML');
  assert.equal(sourceLineFor('鮮乳', source), '林鳳營鮮乳 936ML');
  assert.equal(sourceLineFor('義美古早味豆漿無糖2L', source), '義美古早味豆漿 無糖 2L');
  assert.equal(sourceLineFor('光泉鮮乳936ml', source), '');
  assert.equal(sourceLineFor('', source), '');
  assert.equal(sourceLineFor('鮮乳', '林鳳營鮮乳\n光泉鮮乳'), '林鳳營鮮乳／光泉鮮乳');
});

test('全聯實際明細：去掉代號、排除非食品、對得到原文', () => {
  const r = parseShortcutText(`【品項】
82 兩用袋13.9公升|冷凍|5|袋|0
91 香蕉（產銷履歷）|蔬果|1|串|69
41 陽光黃金豆豆漿|冷凍|1|罐|37
92 奧利塔精緻橄欖|調味料|1|罐|219
22 金瑞益純麻油|調味料|1|瓶|152
85 生活良好芝麻醬|調味料|1|罐|139
［原文］
91 香蕉(產銷履歷)
1
69`);
  assert.deepEqual(r.excluded, ['82 兩用袋13.9公升']);
  assert.deepEqual(r.rows.map((x) => x.name),
    ['香蕉（產銷履歷）', '陽光黃金豆豆漿', '奧利塔精緻橄欖', '金瑞益純麻油', '生活良好芝麻醬']);
  assert.equal(r.rows.reduce((s, x) => s + Number(x.price), 0), 616);
  assert.equal(sourceLineFor(r.rows[0].name, r.source), '91 香蕉(產銷履歷)');
});

test('不是每一項都有代號時，保留品名開頭的數字', () => {
  const r = parseShortcutText('18 天生啤酒|飲料|1|罐|45\n鮮奶|乳製品|1|瓶|95');
  assert.equal(r.rows[0].name, '18 天生啤酒');
});

/* CSV */
test('CSV 處理逗號、引號，沒價格留空', () => {
  const [, row] = buildCsv([item({ name: '大,"小"', price: null, note: 'a' })]).split('\r\n');
  assert.equal(row, '"大,""小""",蔬果,1,盒,,2026-09-10,2026-09-15,在冰箱,,a');
});

/* 備份與還原 */
const settings = { apiKey: 'test-key', model: 'm', shelfLife: { ...DEFAULT_SHELF_LIFE, '飲料': 7 } };

test('備份檔不含 API key，其他資料都在', () => {
  const text = buildBackup([item({ id: 'a' })], settings);
  assert.doesNotMatch(text, /apiKey|test-key/);
  assert.equal(settings.apiKey, 'test-key');   // 不能動到使用中的設定
});

test('備份後在空的冰箱還原，內容完全相同', () => {
  const items = [
    item({ id: 'a', note: '' }),
    item({ id: 'b', note: '一半', status: 'discarded', removedAt: '2026-09-12T12:00:00Z', price: null }),
  ];
  const r = readBackup(buildBackup(items, settings), []);
  assert.deepEqual(r.added, items);
  assert.equal(r.shelfLife['飲料'], 7);
});

test('還原不覆蓋現有紀錄，重複還原也不會變兩份', () => {
  const text = buildBackup([item({ id: 'a', name: '舊名' }), item({ id: 'b' }), item({ id: 'b' })], settings);
  const r = readBackup(text, [item({ id: 'a', name: '新名' })]);
  assert.deepEqual(r.added.map((x) => x.id), ['b']);
  assert.equal(r.duplicate, 2);
});

test('不是備份檔就拒絕', () => {
  for (const text of ['', 'abc', 'null', '[]', '{"items":{}}']) {
    assert.throws(() => readBackup(text, []), /不是冰箱的備份檔/);
  }
});

test('壞掉的紀錄略過並計數', () => {
  const bad = [null, {}, item({ id: 'x', expiry: '2026-02-31' }), item({ id: 'y', status: '?' }), item({ id: '' })];
  const r = readBackup(JSON.stringify({ items: [...bad, item({ id: 'ok', category: '零食' })] }), []);
  assert.equal(r.invalid, 5);
  assert.equal(r.added.length, 1);
  assert.equal(r.added[0].category, '其他');
  assert.deepEqual(r.shelfLife, {});
});

test('設定頁的版本和離線快取的版本一致', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.match(sw, new RegExp(`'fridge-v${APP_VERSION}'`));
});

/* 範例模式 */
test('只有 ?demo=1 才會進入範例模式', () => {
  assert.equal(isDemo('?demo=1'), true);
  assert.equal(isDemo(''), false);
  assert.equal(isDemo('?demo=0'), false);
});

test('範例資料的日期跟著今天走，而且三種狀態都有', () => {
  for (const today of ['2026-12-29', '2028-03-01']) {
    const items = buildDemoItems(today);
    assert.equal(new Set(items.map((it) => it.id)).size, items.length);
    assert.deepEqual([...new Set(items.map((it) => it.status))].sort(), ['discarded', 'in_fridge', 'used']);
    for (const it of items) {
      assert.ok(Object.hasOwn(DEFAULT_SHELF_LIFE, it.category));
      assert.ok(it.bought <= today);
      if (it.status === 'in_fridge') assert.ok(it.expiry >= today);
      else assert.ok(isoToDateStr(it.removedAt) >= it.bought && isoToDateStr(it.removedAt) <= today);
    }
  }
});

test('範例收據會示範排除非食品與價格提醒', () => {
  const { rows, excluded, skipped, source } = parseShortcutText(DEMO_SHORTCUT);
  assert.equal(rows.length, 3);
  assert.deepEqual(excluded, ['環保垃圾袋 14L']);
  assert.deepEqual(skipped, []);
  assert.deepEqual(rows.filter((r) => !priceInSource(Number(r.price), source)).map((r) => r.name), ['香蕉']);
  assert.ok(rows.every((r) => sourceLineFor(r.name, source)));
});
