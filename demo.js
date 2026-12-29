/* 範例模式（網址加 ?demo=1）的虛構資料。不碰畫面也不碰 localStorage */
import { addDays, parseDate, todayStr } from './logic.js';

export function isDemo(search) {
  return new URLSearchParams(search).get('demo') === '1';
}

// 品名, 分類, 數量, 單位, 總價, 幾天前買, 可放幾天, 狀態, 幾天前處理, 註解
const ROWS = [
  ['小農鮮乳 936ml', '乳製品', 1, '瓶', 95, 6, 7, 'in_fridge'],
  ['有機菠菜 250g', '蔬果', 1, '包', 45, 5, 5, 'in_fridge'],
  ['去骨雞腿排 300g', '蛋豆魚肉', 1, '盒', 139, 1, 3, 'in_fridge'],
  ['板豆腐', '蛋豆魚肉', 2, '盒', 50, 1, 4, 'in_fridge', null, '一盒煮湯'],
  ['牛番茄', '蔬果', 4, '顆', 68, 1, 6, 'in_fridge'],
  ['洗選雞蛋 10 入', '蛋豆魚肉', 1, '盒', 89, 4, 21, 'in_fridge'],
  ['無糖豆漿 1L', '飲料', 1, '瓶', 42, 2, 10, 'in_fridge'],
  ['冷凍水餃 50 入', '冷凍', 1, '包', 159, 12, 90, 'in_fridge'],
  ['味噌 500g', '調味料', 1, '盒', 79, 40, 180, 'in_fridge'],
  ['小農鮮乳 936ml', '乳製品', 1, '瓶', 95, 16, 7, 'used', 10],
  ['小農鮮乳 936ml', '乳製品', 1, '瓶', 95, 27, 7, 'used', 21],
  ['香蕉', '蔬果', 1, '串', 49, 12, 5, 'used', 8],
  ['有機菠菜 250g', '蔬果', 1, '包', 45, 16, 5, 'discarded', 9, '忘記煮'],
  ['鮭魚切片 200g', '蛋豆魚肉', 1, '盒', 189, 12, 2, 'used', 11],
  ['豬絞肉 300g', '蛋豆魚肉', 1, '盒', 98, 16, 3, 'used', 14],
  ['原味優格 500g', '乳製品', 1, '罐', 85, 27, 10, 'discarded', 14, '只吃一半'],
  ['高麗菜', '蔬果', 1, '顆', 65, 22, 10, 'used', 13],
  ['青江菜', '蔬果', 1, '包', null, 22, 4, 'used', 19],
  ['小農鮮乳 936ml', '乳製品', 1, '瓶', 95, 45, 7, 'used', 39],
  ['吐司', '其他', 1, '條', 55, 50, 5, 'discarded', 43, '發霉'],
  ['蘋果', '蔬果', 6, '顆', 120, 60, 21, 'used', 44],
];

/** 日期從今天往回推，範例才不會放久了全部過期 */
export function buildDemoItems(today = todayStr()) {
  const iso = (daysAgo) => {
    const d = parseDate(addDays(today, -daysAgo));
    d.setHours(12);
    return d.toISOString();
  };
  return ROWS.map(([name, category, quantity, unit, price, ago, shelf, status, removedAgo, note], i) => {
    const bought = addDays(today, -ago);
    const item = {
      id: `demo-${i}`, name, category, quantity, unit, price,
      note: note || '', bought, expiry: addDays(bought, shelf), status, addedAt: iso(ago),
    };
    if (status !== 'in_fridge') item.removedAt = iso(removedAgo);
    return item;
  });
}

/**
 * 預先寫好的捷徑結果，不是模型當場產生的。
 * 刻意放進兩種狀況：非食品（垃圾袋），以及和原文不符的價格（香蕉 49 寫成 94）。
 */
export const DEMO_SHORTCUT = `[品項]
小農鮮乳 936ml|乳製品|2|瓶|190
香蕉|蔬果|1|串|94
冷凍毛豆 400g|冷凍|1|包|75
環保垃圾袋 14L|其他|1|包|59
[原文]
小農鮮乳 936ml
2 x 95  190
香蕉  49
冷凍毛豆 400g  75
環保垃圾袋 14L  59
合計 373`;
