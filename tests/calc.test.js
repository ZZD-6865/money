// tests/calc.test.js —— 核心计算规则单元测试（node --test tests/）

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  dailyCompliance, dailySeries, dailyTargetCents, dayStats, daysInMonth, elapsedDays, forecast,
  monthKeyOf, monthLabel, monthStats, nextMonth, plannedSaveCents, prevMonth, toDateStr, todayStr,
} from '../src/calc.js';
import { fmtAmount, parseAmountToCents } from '../src/format.js';

/* ---------------- 测试数据工厂 ---------------- */

function makeData({ settings = {}, entries = [], monthSnapshots = {} } = {}) {
  return {
    settings: {
      monthlyBaseCents: 100000, // 本月金额 1000 元
      plannedSpendCents: 0,     // 本月计划花销
      carryOver: { enabled: true, allowNegative: true },
      carryOverrides: {},
      startBalanceCents: 0,
      startMonth: '2026-10',
      categories: ['餐饮'],
      ...settings,
    },
    entries,
    monthSnapshots,
  };
}

let seq = 0;
function entry(date, cents) {
  seq += 1;
  return {
    id: `e${seq}`,
    date,
    amountCents: cents,
    category: '',
    note: '',
    createdAt: `2026-10-01T10:00:00+08:00`,
  };
}

/* ---------------- 1. 单月无结转 ---------------- */

test('单月无结转：结余 = 额度 − 已花', () => {
  const data = makeData({
    settings: { startMonth: '2026-12' },
    entries: [entry('2026-12-01', 10000), entry('2026-12-05', 20000)],
  });
  const s = monthStats(data, '2026-12');
  assert.equal(s.carryInCents, 0);
  assert.equal(s.limitCents, 100000);
  assert.equal(s.spentCents, 30000);
  assert.equal(s.balanceCents, 70000);
});

/* ---------------- 2. 连续三个月结转链 ---------------- */

test('连续三个月结转：结余逐月传递', () => {
  const data = makeData({
    entries: [
      entry('2026-10-03', 40000), // 10 月花 400
      entry('2026-11-11', 30000), // 11 月花 300
      entry('2026-12-20', 150000), // 12 月花 1500
    ],
  });

  const oct = monthStats(data, '2026-10');
  const nov = monthStats(data, '2026-11');
  const dec = monthStats(data, '2026-12');

  assert.equal(oct.carryInCents, 0);
  assert.equal(oct.balanceCents, 60000);          // 1000 − 400

  assert.equal(nov.carryInCents, 60000);
  assert.equal(nov.balanceCents, 130000);         // 600 + 1000 − 300

  assert.equal(dec.carryInCents, 130000);
  assert.equal(dec.balanceCents, 80000);          // 1300 + 1000 − 1500
});

/* ---------------- 3. 补记历史支出，后续月份同步变化 ---------------- */

test('补记历史支出后，后续月份自动重算', () => {
  const entries = [entry('2026-10-03', 40000), entry('2026-11-11', 30000)];
  const data = makeData({ entries });

  assert.equal(monthStats(data, '2026-12').carryInCents, 130000);

  // 补记 10 月一笔 200 元，10 月结余变少，12 月结转应跟着变
  data.entries.push(entry('2026-10-28', 20000));
  assert.equal(monthStats(data, '2026-10').balanceCents, 40000);
  assert.equal(monthStats(data, '2026-12').carryInCents, 110000);
});

/* ---------------- 4. 负数结转继续传递 ---------------- */

test('超支产生负数结转并继续向下传递', () => {
  const data = makeData({
    entries: [entry('2026-10-03', 150000), entry('2026-11-02', 10000)],
  });
  const oct = monthStats(data, '2026-10');
  const nov = monthStats(data, '2026-11');

  assert.equal(oct.balanceCents, -50000);
  assert.equal(nov.carryInCents, -50000);
  assert.equal(nov.balanceCents, -50000 + 100000 - 10000);
});

/* ---------------- 5. 关闭「负结转」 ---------------- */

test('关闭负结转：超支按 0 往下传，当月账面仍为真实结余', () => {
  const data = makeData({
    settings: { carryOver: { enabled: true, allowNegative: false } },
    entries: [entry('2026-10-03', 150000)],
  });
  assert.equal(monthStats(data, '2026-10').balanceCents, -50000);
  assert.equal(monthStats(data, '2026-11').carryInCents, 0);
});

test('关闭结转总开关：每月 carryIn 恒为 0', () => {
  const data = makeData({
    settings: { carryOver: { enabled: false, allowNegative: true } },
    entries: [entry('2026-10-03', 40000)],
  });
  assert.equal(monthStats(data, '2026-11').carryInCents, 0);
  assert.equal(monthStats(data, '2026-11').balanceCents, 100000);
});

/* ---------------- 6. 手动覆盖某月结转 ---------------- */

test('手动校准：覆盖点替换 carryIn，之后继续按链推算', () => {
  const data = makeData({
    settings: { carryOverOverrides: {}, carryOverrides: { '2026-11': 20000 } },
    entries: [entry('2026-10-03', 40000), entry('2026-11-11', 30000)],
  });

  const nov = monthStats(data, '2026-11');
  const dec = monthStats(data, '2026-12');

  assert.equal(nov.carryInCents, 20000);
  assert.equal(nov.overridden, true);
  assert.equal(nov.balanceCents, 20000 + 100000 - 30000); // 90000
  assert.equal(dec.carryInCents, 90000);
  assert.equal(dec.overridden, false);
});

/* ---------------- 7. 预测：样本不足退化为线性外推 ---------------- */

test('已过天数 < 5 时，预测退化为线性外推', () => {
  const data = makeData({
    settings: { startMonth: '2026-12' },
    entries: [entry('2026-12-01', 10000), entry('2026-12-02', 10000), entry('2026-12-03', 10000)],
  });
  const f = forecast(data, '2026-12', '2026-12-03');

  assert.equal(f.daysTotal, 31);
  assert.equal(f.daysElapsed, 3);
  assert.equal(f.naiveDaily, 10000);            // 30000 / 3
  assert.equal(f.daily, 10000);                 // 未加权
  assert.equal(f.predictedSpendCents, 310000);  // 10000 × 31
  assert.equal(f.predictedBalanceCents, 100000 - 310000);
  assert.equal(f.confidence, 'low');
});

/* ---------------- 8. 预测：加权公式 ---------------- */

test('已过天数 ≥ 5 时按 0.6×全月日均 + 0.4×近7日日均', () => {
  const data = makeData({
    settings: { startMonth: '2026-12' },
    entries: [entry('2026-12-01', 100000)], // 只有 1 号花了 1000 元
  });
  const f = forecast(data, '2026-12', '2026-12-10');

  assert.equal(f.daysElapsed, 10);
  assert.equal(f.naiveDaily, 10000);      // 100000 / 10
  assert.equal(f.recentDaily, 0);         // 近 7 天一分没花
  assert.equal(f.daily, 0.6 * 10000);     // 6000
  assert.equal(f.predictedSpendCents, 6000 * 31);
  assert.equal(f.remainingDays, 31 - 10 + 1);
  assert.equal(f.dailyAllowanceCents, Math.round((100000 - 100000) / 22));
  assert.equal(f.confidence, 'high');
});

/* ---------------- 9. 月份天数与已过天数 ---------------- */

test('各月天数与已过天数计算正确（含闰年 2 月）', () => {
  assert.equal(daysInMonth('2026-01'), 31);
  assert.equal(daysInMonth('2026-04'), 30);
  assert.equal(daysInMonth('2027-02'), 28);
  assert.equal(daysInMonth('2028-02'), 29);

  assert.equal(elapsedDays('2026-11', '2026-12-15'), 30); // 过去的月份按全月
  assert.equal(elapsedDays('2026-12', '2026-12-15'), 15);
  assert.equal(elapsedDays('2027-01', '2026-12-15'), 1);  // 未来的月份
});

/* ---------------- 10. 金额精度：分存储 ---------------- */

test('金额以分计算，避免浮点误差', () => {
  const a = parseAmountToCents('0.1');
  const b = parseAmountToCents('0.2');
  assert.equal(a, 10);
  assert.equal(b, 20);
  assert.equal(a + b, 30);
  assert.equal(fmtAmount(a + b), '0.30');

  assert.equal(parseAmountToCents('¥1,234.56'), 123456);
  assert.equal(parseAmountToCents('12.345'), null);
  assert.equal(parseAmountToCents('abc'), null);
  assert.equal(parseAmountToCents('-20'), -2000); // 退款记为负支出
});

test('支出合计使用整数分', () => {
  const data = makeData({
    settings: { startMonth: '2026-12' },
    entries: [entry('2026-12-01', 10), entry('2026-12-01', 20)],
  });
  assert.equal(monthStats(data, '2026-12').spentCents, 30);
});

/* ---------------- 11. 跨月边界与时区 ---------------- */

test('跨月边界归属正确（本地时区）', () => {
  assert.equal(toDateStr(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
  assert.equal(toDateStr(new Date(2027, 0, 1, 0, 0, 1)), '2027-01-01');
  assert.equal(monthKeyOf('2026-12-31'), '2026-12');
  assert.equal(monthKeyOf('2027-01-01'), '2027-01');
  assert.equal(nextMonth('2026-12'), '2027-01');
  assert.equal(prevMonth('2027-01'), '2026-12');
  assert.equal(monthLabel('2026-12'), '2026年12月');
  assert.match(todayStr(), /^\d{4}-\d{2}-\d{2}$/);
});

/* ---------------- 12. 额度模式与当月快照 ---------------- */

test('本月额度就是填的本月金额，计划花销不参与额度计算', () => {
  const data = makeData({ settings: { monthlyBaseCents: 500000, plannedSpendCents: 380000 } });
  assert.equal(monthStats(data, '2026-10').limitCents, 500000);
  assert.equal(monthStats(data, '2026-10').balanceCents, 500000);
});

test('预计攒下 = 本月金额 − 本月计划花销', () => {
  assert.equal(plannedSaveCents({ monthlyBaseCents: 500000, plannedSpendCents: 380000 }), 120000);
  assert.equal(plannedSaveCents({ monthlyBaseCents: 300000, plannedSpendCents: 400000 }), -100000);
  assert.equal(plannedSaveCents({ monthlyBaseCents: 300000 }), 300000);
  assert.equal(plannedSaveCents({}), 0);
});

test('当月额度快照优先于设置值（改设置不影响历史月）', () => {
  const data = makeData({
    settings: { monthlyBaseCents: 900000 },
    monthSnapshots: { '2026-10': { limitCents: 100000 } },
  });
  assert.equal(monthStats(data, '2026-10').limitCents, 100000); // 历史月保持快照
  assert.equal(monthStats(data, '2026-11').limitCents, 900000); // 之后用新设置
});

/* ---------------- 13. 空数据不崩 ---------------- */

test('空数据与零额度不会产生 NaN', () => {
  const data = makeData({ settings: { monthlyBaseCents: 0, startBalanceCents: 0 } });
  const f = forecast(data, '2026-10', '2026-10-15');
  assert.ok(Number.isFinite(f.predictedBalanceCents));
  assert.ok(Number.isFinite(f.daily));
  assert.equal(f.spentCents, 0);
  assert.equal(dailySeries(data, '2026-10').length, 31);
});

/* ---------------- 14. 每日花销额度 ---------------- */

test('每日额度：未开启时为 0，固定模式取设定值', () => {
  const off = makeData({ settings: { daily: { enabled: false, mode: 'fixed', capCents: 5000 } } });
  assert.equal(dailyTargetCents(off, '2026-12'), 0);

  const fixed = makeData({ settings: { daily: { enabled: true, mode: 'fixed', capCents: 5000 } } });
  assert.equal(dailyTargetCents(fixed, '2026-12'), 5000);

  const missing = makeData({});
  assert.equal(dailyTargetCents(missing, '2026-12'), 0);
});

test('每日额度：按余额均摊 = 剩余余额 ÷ 剩余天数', () => {
  const data = makeData({
    settings: { startMonth: '2026-10', daily: { enabled: true, mode: 'balance', capCents: 0 } },
    entries: [entry('2026-10-05', 31000)],
  });
  // 10-15：（1000 − 310）元 ÷ 17 天（含今天）
  assert.equal(dailyTargetCents(data, '2026-10', '2026-10-15'), Math.round(69000 / 17));
  // 11 月是未来月份，退化为（结转 690 + 本月金额 1000）÷ 30 天
  assert.equal(dailyTargetCents(data, '2026-11', '2026-10-15'), Math.round(169000 / 30));
  // 历史月份同理按整月均摊
  assert.equal(dailyTargetCents(data, '2026-09', '2026-10-15'), Math.round(100000 / 30));
});

test('每日额度（按余额均摊）：只扣今天之前的花销，不重复扣今天', () => {
  const data = makeData({
    settings: { startMonth: '2026-12', daily: { enabled: true, mode: 'balance' } },
    entries: [entry('2026-12-01', 20000), entry('2026-12-23', 30000)],
  });
  // 12-23：可用 1000 − 今天之前已花 200 = 800，剩余 9 天（含今天）
  assert.equal(dailyTargetCents(data, '2026-12', '2026-12-23'), Math.round(80000 / 9));

  const day = dayStats(data, '2026-12-23', '2026-12-23');
  assert.equal(day.targetCents, Math.round(80000 / 9));
  assert.equal(day.spentCents, 30000);
  assert.equal(day.over, true); // 300 元 vs 约 88.89 元

  // 余额已经花光时额度归零，不会算出负数
  const broke = makeData({
    settings: { startMonth: '2026-12', daily: { enabled: true, mode: 'balance' } },
    entries: [entry('2026-12-01', 150000)],
  });
  assert.equal(dailyTargetCents(broke, '2026-12', '2026-12-23'), 0);
});

test('单日进度：超支判定与剩余金额', () => {
  const data = makeData({
    settings: { startMonth: '2026-12', daily: { enabled: true, mode: 'fixed', capCents: 5000 } },
    entries: [entry('2026-12-18', 3000), entry('2026-12-18', 2500)],
  });
  const day = dayStats(data, '2026-12-18', '2026-12-18');
  assert.equal(day.targetCents, 5000);
  assert.equal(day.spentCents, 5500);
  assert.equal(day.remainingCents, -500);
  assert.equal(day.ratio, 1.1);
  assert.equal(day.over, true);
  assert.equal(day.isToday, true);

  const quiet = dayStats(data, '2026-12-17', '2026-12-18');
  assert.equal(quiet.spentCents, 0);
  assert.equal(quiet.remainingCents, 5000);
  assert.equal(quiet.over, false);
  assert.equal(quiet.isToday, false);
});

test('当月达标统计只算已过天数', () => {
  const data = makeData({
    settings: { startMonth: '2026-12', daily: { enabled: true, mode: 'fixed', capCents: 5000 } },
    entries: [
      entry('2026-12-01', 3000),
      entry('2026-12-02', 6000), // 超支
      entry('2026-12-03', 5000), // 刚好达标
      entry('2026-12-20', 9000), // 未到的日子不计
    ],
  });
  const comp = dailyCompliance(data, '2026-12', '2026-12-03');
  assert.equal(comp.days, 3);
  assert.equal(comp.onTrack, 2);
  assert.equal(comp.over, 1);
  assert.equal(comp.spentCents, 14000);
  assert.equal(comp.avgSpentCents, Math.round(14000 / 3));
  assert.equal(comp.onTrackRatio, 2 / 3);
});
