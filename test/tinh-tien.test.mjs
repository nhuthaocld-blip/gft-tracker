import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = process.env.GFT_HTML
  ? path.resolve(process.env.GFT_HTML)
  : path.resolve(__dirname, '../index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
assert.ok(scripts.length >= 1, 'Không tìm thấy thẻ <script> trong HTML');

function createStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(String(k)); },
    clear() { store.clear(); },
  };
}

function makeEl() {
  return {
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, contains() { return false; } },
    setAttribute() {},
    removeAttribute() {},
    focus() {},
    remove() {},
  };
}

function createApp() {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeEl());
    return elements.get(id);
  };
  const sandbox = {
    console,
    addEventListener: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    localStorage: createStorage(),
    scrollTo: () => {},
    navigator: {},
    document: {
      documentElement: makeEl(),
      hidden: false,
      activeElement: null,
      getElementById: getEl,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      addEventListener: () => {},
      body: makeEl(),
    },
  };
  sandbox.window = sandbox;

  const exportTail = `
;globalThis.__GFT__ = {
  CONFIG,
  get data() { return data; },
  set data(v) { data = v; },
  normalize,
  compute,
  dayLimit,
  maxTradesFor,
  slFor,
  calcStats, disciplineStats,
  payInfo,
  payNet,
  paySplit,
  bizDaysBetween,
  addBizDays,
  rollWeekend,
  tradingDayAt,
  marketClosedAt,
};
`;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(scripts.join('\n') + exportTail, ctx, { filename: htmlPath });
  return { ctx, gft: ctx.__GFT__ };
}

const { ctx, gft } = createApp();

function reset(nowMs = null) {
  ctx.window.__NOW = nowMs;
  gft.data = gft.normalize(null);
}

function localNoon(y, m, d) {
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

test('rollWeekend, tradingDayAt, marketClosedAt — ranh giới 17h New York (EDT/EST) và cuối tuần', () => {
  reset();

  // rollWeekend: T2-T6 giữ nguyên, T7 +2, CN +1
  assert.equal(gft.rollWeekend('2026-07-06'), '2026-07-06');
  assert.equal(gft.rollWeekend('2026-07-10'), '2026-07-10');
  assert.equal(gft.rollWeekend('2026-07-11'), '2026-07-13');
  assert.equal(gft.rollWeekend('2026-07-12'), '2026-07-13');

  // Mùa hè EDT (UTC-4): 17:00 NY = 21:00 UTC
  const monBefore17 = Date.UTC(2026, 6, 6, 20, 59, 59);
  const monAt17 = Date.UTC(2026, 6, 6, 21, 0, 0);
  assert.equal(gft.tradingDayAt(monBefore17), '2026-07-06');
  assert.equal(gft.tradingDayAt(monAt17), '2026-07-07');
  assert.equal(gft.marketClosedAt(monBefore17), false);
  assert.equal(gft.marketClosedAt(monAt17), false);

  // Mùa đông EST (UTC-5): 17:00 NY = 22:00 UTC
  const winterBefore17 = Date.UTC(2026, 0, 12, 21, 59, 59);
  const winterAt17 = Date.UTC(2026, 0, 12, 22, 0, 0);
  assert.equal(gft.tradingDayAt(winterBefore17), '2026-01-12');
  assert.equal(gft.tradingDayAt(winterAt17), '2026-01-13');

  // Thứ 6 lúc 16:59:59 vs đúng 17:00:00 NY
  const friBefore17 = Date.UTC(2026, 6, 10, 20, 59, 59);
  const friAt17 = Date.UTC(2026, 6, 10, 21, 0, 0);
  assert.equal(gft.tradingDayAt(friBefore17), '2026-07-10');
  assert.equal(gft.marketClosedAt(friBefore17), false);
  assert.equal(gft.tradingDayAt(friAt17), '2026-07-13');
  assert.equal(gft.marketClosedAt(friAt17), true);

  // Thứ 7 & Chủ nhật trước/tại 17:00 NY
  const sat = Date.UTC(2026, 6, 11, 16, 0, 0);
  const sunBefore17 = Date.UTC(2026, 6, 12, 20, 59, 59);
  const sunAt17 = Date.UTC(2026, 6, 12, 21, 0, 0);
  assert.equal(gft.tradingDayAt(sat), '2026-07-13');
  assert.equal(gft.marketClosedAt(sat), true);
  assert.equal(gft.tradingDayAt(sunBefore17), '2026-07-13');
  assert.equal(gft.marketClosedAt(sunBefore17), true);
  assert.equal(gft.tradingDayAt(sunAt17), '2026-07-13');
  assert.equal(gft.marketClosedAt(sunAt17), false);
});

test('bizDaysBetween và addBizDays — bỏ T7, CN', () => {
  reset();
  assert.equal(gft.bizDaysBetween('2026-07-06', '2026-07-06'), 0);
  assert.equal(gft.bizDaysBetween('2026-07-08', '2026-07-06'), 0);
  assert.equal(gft.bizDaysBetween('2026-07-06', '2026-07-08'), 2);
  assert.equal(gft.bizDaysBetween('2026-07-10', '2026-07-12'), 0);
  assert.equal(gft.bizDaysBetween('2026-07-10', '2026-07-13'), 1);
  assert.equal(gft.bizDaysBetween('2026-07-09', '2026-07-14'), 3);
  assert.equal(gft.bizDaysBetween('2026-07-11', '2026-07-13'), 1);

  assert.equal(gft.addBizDays('2026-07-06', 0), '2026-07-06');
  assert.equal(gft.addBizDays('2026-07-06', 2), '2026-07-08');
  assert.equal(gft.addBizDays('2026-07-09', 2), '2026-07-13');
  assert.equal(gft.addBizDays('2026-07-10', 1), '2026-07-13');
  assert.equal(gft.addBizDays('2026-07-11', 2), '2026-07-14');
  assert.equal(gft.addBizDays('2026-07-06', 7), '2026-07-15');
});

test('slFor, maxTradesFor, dayLimit — ranh giới 0,5% và giới hạn ngày', () => {
  reset();
  const p1 = { id: 'p1', size: 5000, phase: 'P1' };
  const p2 = { id: 'p2', size: 15000, phase: 'P2' };
  const f = { id: 'f', size: 5000, phase: 'F' };

  assert.equal(gft.slFor(p1), 150);
  assert.equal(gft.slFor(p2), 150);
  assert.equal(gft.slFor(f), 75);

  assert.equal(gft.maxTradesFor(p1), 1);
  assert.equal(gft.maxTradesFor(p2), 1);
  assert.equal(gft.maxTradesFor(f), 2);

  // Chưa đánh lệnh nào ở P1 5k
  let dl = gft.dayLimit(p1, [], 5000);
  assert.equal(dl.maxTrades, 1);
  assert.equal(dl.tradesToday, 0);
  assert.equal(dl.wonToday, false);
  assert.equal(dl.doneToday, false);
  assert.equal(dl.tradesLeft, 1);
  assert.equal(dl.dayLossLimit, 200);
  assert.equal(dl.dayLossLeft, 200);

  // P1 thua 1 lệnh -150 -> hết lượt và còn được lỗ $50
  dl = gft.dayLimit(p1, [{ pnl: -150 }], 5000);
  assert.equal(dl.tradesToday, 1);
  assert.equal(dl.wonToday, false);
  assert.equal(dl.doneToday, true);
  assert.equal(dl.tradesLeft, 0);
  assert.equal(dl.dayLossLeft, 50);

  // Funded: 1 lệnh lãi 24.99 (dưới ngưỡng 0,5% = 25) -> chưa thắng ngày, còn 1 lệnh, dayLossLeft giữ nguyên 200
  dl = gft.dayLimit(f, [{ pnl: 24.99 }], 5000);
  assert.equal(dl.maxTrades, 2);
  assert.equal(dl.tradesToday, 1);
  assert.equal(dl.wonToday, false);
  assert.equal(dl.doneToday, false);
  assert.equal(dl.tradesLeft, 1);
  assert.equal(dl.dayLossLimit, 200);
  assert.equal(dl.dayLossLeft, 200);

  // Funded: 1 lệnh lãi đúng bằng ngưỡng 0,5% = 25 -> đã thắng ngày, phải dừng dù mới 1/2 lệnh
  dl = gft.dayLimit(f, [{ pnl: 25 }], 5000);
  assert.equal(dl.tradesToday, 1);
  assert.equal(dl.wonToday, true);
  assert.equal(dl.doneToday, true);
  assert.equal(dl.tradesLeft, 0);
  assert.equal(dl.dayLossLeft, 200);

  // Funded: 2 lệnh -80 và +105 -> tổng +25 đúng 0,5%
  dl = gft.dayLimit(f, [{ pnl: -80 }, { pnl: 105 }], 5000);
  assert.equal(dl.tradesToday, 2);
  assert.equal(dl.wonToday, true);
  assert.equal(dl.doneToday, true);
  assert.equal(dl.tradesLeft, 0);
  assert.equal(dl.dayLossLeft, 200);

  // Funded: thua 2 lệnh -80 -> -160, còn 40 trước giới hạn ngày 200
  dl = gft.dayLimit(f, [{ pnl: -80 }, { pnl: -80 }], 5000);
  assert.equal(dl.tradesToday, 2);
  assert.equal(dl.wonToday, false);
  assert.equal(dl.doneToday, true);
  assert.equal(dl.tradesLeft, 0);
  assert.equal(dl.dayLossLeft, 40);

  // Size 15k: ngưỡng 0,5% = 75, daily DD 4% = 600
  dl = gft.dayLimit(p2, [{ pnl: 75 }], 15000);
  assert.equal(dl.wonToday, true);
  assert.equal(dl.doneToday, true);
  assert.equal(dl.dayLossLimit, 600);
  assert.equal(dl.dayLossLeft, 600);
});

test('compute — P1/P2, buffer chia hết cho SL, đủ ngày lãi tối thiểu, và kind "adjust"', () => {
  reset(localNoon(2026, 8, 10));
  const acc = { id: 'a1', size: 5000, phase: 'P1', purchaseDate: '2026-07-25' };
  gft.data.accounts.push(acc);

  // Trạng thái ban đầu P1 5k
  let c = gft.compute(acc, '2026-08-10');
  assert.equal(c.balance, 5000);
  assert.equal(c.profit, 0);
  assert.equal(c.target, 400);
  assert.equal(c.remain, 400);
  assert.equal(c.winDays, 0);
  assert.equal(c.minDays, 3);
  assert.equal(c.floor, 4500);
  assert.equal(c.buffer, 500);
  assert.equal(c.sl, 150);
  assert.equal(c.slLeft, 3);
  assert.equal(c.ready, false);
  assert.equal(c.payReady, false);
  assert.equal(c.fundedDays, null);
  assert.equal(c.daysLeft, 3);
  assert.equal(c.planNext, 50);
  assert.equal(c.planTP, 300);
  assert.equal(c.tradedToday, false);
  assert.equal(c.todayPnl, 0);

  // Ranh giới buffer chia hết cho SL (450 / 150 = 3 -> chỉ chịu 2 lệnh SL để chưa chạm sàn 4500)
  gft.data.results.push({ id: 'r1', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-03', dir: 'S', pnl: -50, kind: 'trade', createdAt: 1 });
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.balance, 4950);
  assert.equal(c.buffer, 450);
  assert.equal(c.slLeft, 2);

  // Buffer = 451 -> slLeft = 3
  gft.data.results[0].pnl = -49;
  assert.equal(gft.compute(acc, '2026-08-10').slLeft, 3);

  // Buffer = 150 (1 * SL) -> slLeft = 0; Buffer = 151 -> slLeft = 1; Buffer = 0 / -100 -> slLeft = 0
  gft.data.results[0].pnl = -350;
  assert.equal(gft.compute(acc, '2026-08-10').slLeft, 0);
  gft.data.results[0].pnl = -349;
  assert.equal(gft.compute(acc, '2026-08-10').slLeft, 1);
  gft.data.results[0].pnl = -500;
  assert.equal(gft.compute(acc, '2026-08-10').slLeft, 0);
  gft.data.results[0].pnl = -600;
  assert.equal(gft.compute(acc, '2026-08-10').slLeft, 0);

  // Dòng kind "adjust" cộng vào balance/profit nhưng KHÔNG tính vào winDays hay todayTrades
  gft.data.results = [
    { id: 'adj1', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-10', dir: 'L', pnl: 100, kind: 'adjust', createdAt: 1 },
    { id: 'otherPhase', accountId: 'a1', phase: 'P2', tradingDay: '2026-08-10', dir: 'L', pnl: 300, kind: 'trade', createdAt: 2 },
  ];
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.balance, 5100);
  assert.equal(c.profit, 100);
  assert.equal(c.remain, 300);
  assert.equal(c.buffer, 600);
  assert.equal(c.winDays, 0);
  assert.equal(c.tradedToday, false);
  assert.equal(c.todayPnl, 0);
  assert.equal(c.tradesToday, 0);
  assert.equal(c.doneToday, false);
  assert.equal(c.tradesLeft, 1);

  // Ranh giới ngày lãi 0,5% ($25) và đủ số ngày lãi tối thiểu (3 ngày) ở P1
  gft.data.results = [
    { id: 't1', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-03', dir: 'L', pnl: 24.99, kind: 'trade', createdAt: 1 },
    { id: 't2', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-04', dir: 'S', pnl: 25, kind: 'trade', createdAt: 2 },
    { id: 't3', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-05', dir: 'L', pnl: 20, kind: 'trade', createdAt: 3 },
    { id: 't4', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-05', dir: 'L', pnl: 5, kind: 'trade', createdAt: 4 },
  ];
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.profit, 74.99);
  assert.equal(c.winDays, 2); // 08-03 (24.99) không đạt, 08-04 (25) đạt, 08-05 (20+5=25) đạt
  assert.equal(c.ready, false);

  // Đạt target $400 nhưng mới 2 ngày lãi -> chưa ready
  gft.data.results.push({ id: 't5', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-05', dir: 'L', pnl: 325.01, kind: 'trade', createdAt: 5 });
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.profit, 400);
  assert.equal(c.remain, 0);
  assert.equal(c.winDays, 2);
  assert.equal(c.ready, false);
  assert.equal(c.daysLeft, 1);
  assert.equal(c.planTP, 50);

  // Đủ 3 ngày lãi nhưng thiếu target ($399) -> chưa ready
  gft.data.results = [
    { id: 't1', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-03', dir: 'L', pnl: 25, kind: 'trade', createdAt: 1 },
    { id: 't2', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-04', dir: 'S', pnl: 25, kind: 'trade', createdAt: 2 },
    { id: 't3', accountId: 'a1', phase: 'P1', tradingDay: '2026-08-05', dir: 'L', pnl: 349, kind: 'trade', createdAt: 3 },
  ];
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.winDays, 3);
  assert.equal(c.remain, 1);
  assert.equal(c.ready, false);
  assert.equal(c.planTP, 50);

  // Đủ cả $400 và đúng 3 ngày lãi -> ready = true, planTP = 0
  gft.data.results[2].pnl = 350;
  c = gft.compute(acc, '2026-08-10');
  assert.equal(c.winDays, 3);
  assert.equal(c.remain, 0);
  assert.equal(c.ready, true);
  assert.equal(c.payReady, false);
  assert.equal(c.planTP, 0);

  // P2 size 15k: target 6% = 900, planNext = max(50, 75) = 75, bỏ qua payouts dù có trùng accountId
  const p2 = { id: 'p2', size: 15000, phase: 'P2', purchaseDate: '2026-08-01' };
  gft.data.accounts.push(p2);
  gft.data.payouts.push({ id: 'p-ignored', accountId: 'p2', amount: 100, requestDate: '2026-08-05', status: 'paid' });
  c = gft.compute(p2, '2026-08-10');
  assert.equal(c.balance, 15000);
  assert.equal(c.target, 900);
  assert.equal(c.minDays, 3);
  assert.equal(c.floor, 13500);
  assert.equal(c.planNext, 75);
  assert.equal(c.planTP, 750);
});

test('compute — Funded NEW_RULE_DATE, buffer % SL, ngày giao dịch trùng ngày rút gần nhất', () => {
  reset(localNoon(2026, 8, 15));

  const fOld = { id: 'fo', size: 5000, phase: 'F', purchaseDate: '2026-07-24', fundedDate: '2026-08-01' };
  const fNew = { id: 'fn', size: 5000, phase: 'F', purchaseDate: '2026-07-25', fundedDate: '2026-08-01' };
  const fNoDate = { id: 'f0', size: 5000, phase: 'F', purchaseDate: '' };
  gft.data.accounts.push(fOld, fNew, fNoDate);

  assert.equal(gft.compute(fOld, '2026-08-15').minDays, 3);
  assert.equal(gft.compute(fNew, '2026-08-15').minDays, 4);
  assert.equal(gft.compute(fNoDate, '2026-08-15').minDays, 3);
  assert.equal(gft.compute(fNew, '2026-08-15').fundedDays, 14);

  // Funded buffer = 225 chia hết cho SL = 75 -> slLeft = 2; buffer = 226 -> slLeft = 3
  gft.data.results.push({ id: 'l1', accountId: 'fn', phase: 'F', tradingDay: '2026-08-03', dir: 'L', pnl: -275, kind: 'trade', createdAt: 1 });
  let cf = gft.compute(fNew, '2026-08-15');
  assert.equal(cf.buffer, 225);
  assert.equal(cf.sl, 75);
  assert.equal(cf.slLeft, 2);
  gft.data.results[0].pnl = -274;
  assert.equal(gft.compute(fNew, '2026-08-15').slLeft, 3);

  // Ngày mua 2026-07-24 (minDays = 3): đủ 3 ngày lãi -> payReady = true; TP = max(35, 100 + 3x35 - 190) = 35
  gft.data.results = [
    { id: 'o1', accountId: 'fo', phase: 'F', tradingDay: '2026-08-03', dir: 'L', pnl: 100, kind: 'trade', createdAt: 1 },
    { id: 'o2', accountId: 'fo', phase: 'F', tradingDay: '2026-08-04', dir: 'S', pnl: 60, kind: 'trade', createdAt: 2 },
    { id: 'o3', accountId: 'fo', phase: 'F', tradingDay: '2026-08-05', dir: 'L', pnl: 30, kind: 'trade', createdAt: 3 },
  ];
  cf = gft.compute(fOld, '2026-08-15');
  assert.equal(cf.target, 0);
  assert.equal(cf.remain, 0);
  assert.equal(cf.winDays, 3);
  assert.equal(cf.ready, false);
  assert.equal(cf.payReady, true);
  assert.equal(cf.planTP, 35);

  // Ngày mua đúng NEW_RULE_DATE (minDays = 4): mới 3 ngày lãi -> payReady = false, planTP = 35
  gft.data.results = [
    { id: 'n1', accountId: 'fn', phase: 'F', tradingDay: '2026-08-03', dir: 'L', pnl: 100, kind: 'trade', createdAt: 1 },
    { id: 'n2', accountId: 'fn', phase: 'F', tradingDay: '2026-08-04', dir: 'S', pnl: 60, kind: 'trade', createdAt: 2 },
    { id: 'n3', accountId: 'fn', phase: 'F', tradingDay: '2026-08-05', dir: 'L', pnl: 30, kind: 'trade', createdAt: 3 },
  ];
  cf = gft.compute(fNew, '2026-08-15');
  assert.equal(cf.winDays, 3);
  assert.equal(cf.minDays, 4);
  assert.equal(cf.payReady, false);
  assert.equal(cf.daysLeft, 1);
  assert.equal(cf.planNext, 35);
  assert.equal(cf.planTP, 35);

  // Thêm ngày lãi thứ 4 -> payReady = true, TP = max(35, 100 + 4x35 - 220) = 35
  gft.data.results.push({ id: 'n4', accountId: 'fn', phase: 'F', tradingDay: '2026-08-06', dir: 'S', pnl: 30, kind: 'trade', createdAt: 4 });
  cf = gft.compute(fNew, '2026-08-15');
  assert.equal(cf.winDays, 4);
  assert.equal(cf.remain, 0);
  assert.equal(cf.payReady, true);
  assert.equal(cf.planTP, 35);

  // Ngày giao dịch trùng ngày rút gần nhất (2026-08-10): KHÔNG được đếm vào winDays của kỳ mới
  gft.data.results = [
    { id: 'p1', accountId: 'fn', phase: 'F', tradingDay: '2026-08-04', dir: 'L', pnl: 100, kind: 'trade', createdAt: 1 },
    { id: 'p2', accountId: 'fn', phase: 'F', tradingDay: '2026-08-10', dir: 'S', pnl: 80, kind: 'trade', createdAt: 2 },
    { id: 'p3', accountId: 'fn', phase: 'F', tradingDay: '2026-08-11', dir: 'L', pnl: 50, kind: 'trade', createdAt: 3 },
  ];
  gft.data.payouts = [
    { id: 'pay2', accountId: 'fn', amount: 190, received: 184.3, requestDate: '2026-08-10', status: 'paid' },
    { id: 'pay1', accountId: 'fn', amount: 50, received: 48.5, requestDate: '2026-08-05', status: 'paid' },
  ];
  // Kiểm tra ngay ngày 2026-08-10: trừ payout 240 -> balance = 5000 + 230 - 240 = 4990, winDays chỉ có 2026-08-11 (1 ngày)
  cf = gft.compute(fNew, '2026-08-10');
  assert.equal(cf.balance, 4990);
  assert.equal(cf.profit, -10);
  assert.equal(cf.remain, 10);
  assert.equal(cf.winDays, 1);
  assert.equal(cf.tradedToday, true);
  assert.equal(cf.todayPnl, 80);
  assert.equal(cf.tradesToday, 1);
  assert.equal(cf.wonToday, true);
  assert.equal(cf.doneToday, true);
});

test('paySplit, payNet, payInfo — goatGuardHits = 1 và lần rút thứ 3 không còn trần', () => {
  reset(localNoon(2026, 8, 14));

  const f = { id: 'f1', size: 5000, phase: 'F', purchaseDate: '2026-07-25', fundedDate: '2026-08-01', goatGuardHits: 0 };
  const fHit1 = { id: 'f2', size: 5000, phase: 'F', purchaseDate: '2026-07-25', fundedDate: '2026-08-01', goatGuardHits: 1 };
  gft.data.accounts.push(f, fHit1);

  assert.equal(gft.paySplit(null), 100);
  assert.equal(gft.paySplit(f), 100);
  assert.equal(gft.paySplit(fHit1), 50);
  assert.equal(gft.paySplit({ goatGuardHits: 2 }), 50);

  // Phí 3% mặc định
  assert.equal(gft.payNet(f, 190), 184.3);
  assert.equal(gft.payNet(fHit1, 190), 92.15);
  assert.equal(gft.payNet(f, 100.33), 97.32);

  // Đủ 4 ngày lãi + lãi $500, nhưng ngày 2026-08-14 mới là ngày thứ 13 (trước firstDate 2026-08-15) -> waitDays = 1
  gft.data.results = [
    { id: '1', accountId: 'f1', phase: 'F', tradingDay: '2026-08-03', dir: 'L', pnl: 125, kind: 'trade', createdAt: 1 },
    { id: '2', accountId: 'f1', phase: 'F', tradingDay: '2026-08-04', dir: 'S', pnl: 125, kind: 'trade', createdAt: 2 },
    { id: '3', accountId: 'f1', phase: 'F', tradingDay: '2026-08-05', dir: 'L', pnl: 125, kind: 'trade', createdAt: 3 },
    { id: '4', accountId: 'f1', phase: 'F', tradingDay: '2026-08-06', dir: 'S', pnl: 125, kind: 'trade', createdAt: 4 },
  ];
  let pi = gft.payInfo(f);
  assert.equal(pi.firstDate, '2026-08-15');
  assert.equal(pi.waitDays, 1);
  assert.equal(pi.needDays, 0);
  assert.equal(pi.cap, 300);
  assert.equal(pi.can, 300);
  assert.equal(pi.ok, false);
  assert.equal(pi.split, 100);

  // Đúng ngày 2026-08-15 (đủ 14 ngày): waitDays = 0 -> ok = true, lần 1 có trần 6% = 300
  ctx.window.__NOW = localNoon(2026, 8, 15);
  pi = gft.payInfo(f);
  assert.equal(pi.waitDays, 0);
  assert.equal(pi.cap, 300);
  assert.equal(pi.can, 300);
  assert.equal(pi.ok, true);

  // Lần rút thứ 2 (1 payout trước đó, lãi hiện tại còn 500): vẫn còn trần 300
  gft.data.results.push(
    { id: '5', accountId: 'f1', phase: 'F', tradingDay: '2026-08-08', dir: 'L', pnl: 50, kind: 'trade', createdAt: 5 },
    { id: '6', accountId: 'f1', phase: 'F', tradingDay: '2026-08-09', dir: 'S', pnl: 50, kind: 'trade', createdAt: 6 },
    { id: '7', accountId: 'f1', phase: 'F', tradingDay: '2026-08-10', dir: 'L', pnl: 50, kind: 'trade', createdAt: 7 },
    { id: '8', accountId: 'f1', phase: 'F', tradingDay: '2026-08-11', dir: 'S', pnl: 50, kind: 'trade', createdAt: 8 },
  );
  gft.data.payouts.push({ id: 'p1', accountId: 'f1', amount: 200, requestDate: '2026-08-07', status: 'paid' });
  pi = gft.payInfo(f);
  assert.equal(pi.pays.length, 1);
  assert.equal(pi.c.profit, 500);
  assert.equal(pi.cap, 300);
  assert.equal(pi.can, 300);
  assert.equal(pi.ok, true);

  // Lần rút thứ 3 (2 payouts trước đó): cap = Infinity, rút được toàn bộ profit 500
  gft.data.results.push(
    { id: '9', accountId: 'f1', phase: 'F', tradingDay: '2026-08-12', dir: 'L', pnl: 50, kind: 'trade', createdAt: 9 },
    { id: '10', accountId: 'f1', phase: 'F', tradingDay: '2026-08-13', dir: 'S', pnl: 50, kind: 'trade', createdAt: 10 },
    { id: '11', accountId: 'f1', phase: 'F', tradingDay: '2026-08-14', dir: 'L', pnl: 50, kind: 'trade', createdAt: 11 },
    { id: '12', accountId: 'f1', phase: 'F', tradingDay: '2026-08-15', dir: 'S', pnl: 50, kind: 'trade', createdAt: 12 },
  );
  gft.data.payouts.push({ id: 'p2', accountId: 'f1', amount: 200, requestDate: '2026-08-11', status: 'paid' });
  pi = gft.payInfo(f);
  assert.equal(pi.pays.length, 2);
  assert.equal(pi.c.profit, 500);
  assert.equal(pi.cap, Infinity);
  assert.equal(pi.can, 500);
  assert.equal(pi.ok, true);

  // goatGuardHits = 1 -> payInfo.split = 50
  assert.equal(gft.payInfo(fHit1).split, 50);
  assert.equal(gft.payInfo(fHit1).ok, false); // profit = 0 -> ok = false
});

test('calcStats — chuỗi có lệnh hòa vốn, mdd, và các chỉ số thống kê', () => {
  reset();

  // Rỗng
  let st = gft.calcStats([]);
  assert.equal(st.n, 0);
  assert.equal(st.winRate, 0);
  assert.equal(st.pf, 0);
  assert.equal(st.rr, 0);
  assert.equal(st.mdd, 0);
  assert.deepEqual([...st.curve], [0]);

  // Chỉ có thắng
  st = gft.calcStats([
    { tradingDay: '2026-08-03', pnl: 100, createdAt: 1 },
    { tradingDay: '2026-08-04', pnl: 200, createdAt: 2 },
  ]);
  assert.equal(st.winRate, 1);
  assert.equal(st.pf, Infinity);
  assert.equal(st.rr, Infinity);
  assert.equal(st.beWR, 0);
  assert.equal(st.mw, 2);
  assert.equal(st.ml, 0);
  assert.equal(st.mdd, 0);

  // Chuỗi có lệnh hòa vốn (pnl = 0 ngắt cả chuỗi thắng lẫn chuỗi thua) + mdd từ đỉnh 300 xuống đáy -150 (= 450)
  // Đưa mảng chưa sắp xếp để kiểm tra sort theo tradingDay + createdAt
  const trades = [
    { tradingDay: '2026-08-12', pnl: 150, createdAt: 9 },
    { tradingDay: '2026-08-04', pnl: -150, createdAt: 3 },
    { tradingDay: '2026-08-03', pnl: 300, createdAt: 1 },
    { tradingDay: '2026-08-07', pnl: 150, createdAt: 6 },
    { tradingDay: '2026-08-05', pnl: 0, createdAt: 4 },
    { tradingDay: '2026-08-13', pnl: -150, createdAt: 10 },
    { tradingDay: '2026-08-06', pnl: -150, createdAt: 5 },
    { tradingDay: '2026-08-10', pnl: 150, createdAt: 7 },
    { tradingDay: '2026-08-04', pnl: -150, createdAt: 2 },
    { tradingDay: '2026-08-11', pnl: 0, createdAt: 8 },
  ];
  st = gft.calcStats(trades);
  assert.equal(st.n, 10);
  assert.equal(st.wins, 4);
  assert.equal(st.losses, 4);
  assert.equal(st.be, 2);
  assert.equal(st.winRate, 0.5);
  assert.equal(st.gw, 750);
  assert.equal(st.gl, 600);
  assert.equal(st.net, 150);
  assert.equal(st.pf, 1.25);
  assert.equal(st.avgW, 187.5);
  assert.equal(st.avgL, 150);
  assert.equal(st.rr, 1.25);
  assert.equal(st.exp, 15);
  assert.equal(st.totalR, 1);
  assert.equal(st.avgR, 0.1);
  assert.equal(st.best, 300);
  assert.equal(st.worst, -150);
  assert.equal(st.mw, 2);
  assert.equal(st.ml, 2);
  assert.equal(st.cw, 0);
  assert.equal(st.cl, 1);
  assert.equal(st.mdd, 450);
  assert.deepEqual([...st.curve], [0, 300, 150, 0, 0, -150, 0, 150, 150, 300, 150]);
  assert.ok(Math.abs(st.beWR - 4 / 9) < 1e-12);
  assert.equal(st.days, 9);
  assert.equal(st.greenDays, 4);
  assert.equal(st.bestDay, 300);
  assert.equal(st.worstDay, -300);
});

test('compute — Funded thua thì hôm sau TP cộng thêm số đã lỗ', () => {
  reset();
  const f = { id: 'f', size: 5000, phase: 'F' };
  gft.data.accounts.push(f);
  assert.equal(gft.compute(f, '2026-08-03').planTP, 100);
  gft.data.results.push(
    { id: 'a', accountId: 'f', phase: 'F', tradingDay: '2026-08-03', pnl: 100, createdAt: 1 },
    { id: 'b', accountId: 'f', phase: 'F', tradingDay: '2026-08-04', pnl: -75, createdAt: 2 });
  assert.equal(gft.compute(f, '2026-08-05').planTP, 110);
});

test('disciplineStats — lãi từ $150 luôn hợp lệ, dưới $150 phải đúng TP kế hoạch ±$3', () => {
  // Lệnh đầu Vòng 1 size 5k: TP kế hoạch = 400 - 2x50 = 300
  const cham = (gross, phase = 'P1') => {
    reset();
    gft.data.accounts.push({ id: 'a', size: 5000, phase });
    gft.data.results.push({ id: 'r', accountId: 'a', phase, tradingDay: '2026-08-03', dir: 'L', gross, pnl: gross - 0.65, createdAt: 1 });
    const d = gft.disciplineStats(gft.data.results);
    return [d.m.tp.ok, d.m.tp.n, d.bad.filter((b) => b.k === 'tp').length];
  };
  assert.deepEqual(cham(149.99), [0, 1, 1]);
  assert.deepEqual(cham(150), [1, 1, 0]);
  assert.deepEqual(cham(220), [1, 1, 0]);
  assert.deepEqual(cham(500), [1, 1, 0]);
  // Funded: TP ngày đầu = 100
  assert.deepEqual(cham(103, 'F'), [1, 1, 0]);
  assert.deepEqual(cham(104, 'F'), [0, 1, 1]);
  assert.deepEqual(cham(160, 'F'), [1, 1, 0]);
  // Lệnh thua không được hưởng quy tắc này
  assert.deepEqual(cham(-200), [0, 0, 0]);
});
