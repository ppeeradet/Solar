// ทดสอบ calc.js ด้วยข้อมูลตัวอย่าง (สมมติ) : node tests/calc.test.js
const assert = require('assert'), C = require('../calc.js');
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b}`);
const pad = n => String(n).padStart(2, '0');
function day(date, gridAt) { // 96 แถว ทุก 15 นาที
  return Array.from({ length: 96 }, (_, i) => {
    const h = Math.floor(i / 4), m = (i % 4) * 15, [w, dir] = gridAt(h);
    return { at: `${date}T${pad(h)}:${pad(m)}:20+07:00`, date, solarW: 0, homeW: 400, gridW: w, dir, min: 15, dc: 0.1, flag: i ? 'ok' : 'midnight', status: 'ok' };
  });
}
const gridAt = h => h >= 9 && h < 15 ? [1000, 'sell'] : [500, 'buy'];
const iv = [...day('2026-12-16', gridAt), ...day('2026-12-17', gridAt)];

let d = C.dellDays(iv)['2026-12-16'];
near(d.imp, 18 * 0.5); near(d.exp, 6); assert.ok(d.full);
// grid_w ติดลบโดยไม่มี grid_dir = ขาย, ไม่รู้ทิศ = ข้าม
assert.strictEqual(C.gridSigned({ gridW: -200, dir: '' }), -200);
assert.strictEqual(C.gridSigned({ gridW: 200, dir: '' }), null);
// แถวเสียถูกข้าม และวันกลายเป็นไม่ครบ
const bad = day('2026-12-16', gridAt).map((r, i) => i < 8 ? { ...r, flag: i % 2 ? 'gap' : 'ok', status: i % 2 ? 'ok' : 'error: x' } : r);
d = C.dellDays(bad)['2026-12-16']; assert.strictEqual(d.skipped, 8); assert.ok(!d.full);
// แถวซ้ำไม่ถูกนับสองครั้ง
near(C.dellDays([...iv, ...iv])['2026-12-16'].exp, 6);

const s = C.sunTimes('2026-12-16'); near(s.rise, 6 * 60 + 48, 8); near(s.set, 17 * 60 + 50, 8);
const nd = C.nightDay(iv), n16 = nd.find(x => x.date === '2026-12-16');
assert.ok(n16.nightFull && n16.dayFull); near(n16.surplus, 6); near(n16.night, 5.2, 0.2);
assert.ok(!nd.find(x => x.date === '2026-12-17').nightFull);

const P = a => a.map(x => x * 1000);
const mk = (date, solar, panelKwh, grid) => ({ date, solar, home: 12, grid, array: panelKwh, panels: P(Array(8).fill(panelKwh / 8)), chartStatus: 'verified', arrayStatus: 'verified' });
const data = {
  daily: [mk('2026-12-15', 10, 10.1, 2), mk('2026-12-16', 10, 7, 2), mk('2026-12-17', 10, 9.8, 2)],
  dellInterval: iv, dellDaily: [{ date: '2026-12-16', solar: 10.5, home: 12, quality: 'ok' }],
  extra: [{ date: '2026-12-17', imp: 3, exp: 1 }],
  config: [{ key: 'export_enabled', from: '2026-10-27', value: 0 }]
};
const rows = C.prepare(data);
assert.deepStrictEqual(rows.map(r => r.impSrc), ['net', 'dell', 'extra']);
near(rows[1].imp, 9); near(rows[1].expPhys, 6); assert.strictEqual(rows[1].exp, 0); near(rows[1].selfUsed, 4);
near(rows[2].imp, 3); near(rows[2].expPhys, 1);
data.config[0].value = 1; near(C.prepare(data)[1].exp, 6);

const pa = C.panelAnalysis(rows, []);
assert.deepStrictEqual(pa.excluded.map(x => x.date), ['2026-12-16']); assert.strictEqual(pa.days, 2); // ต่าง 0.2 พอดีไม่ตัด
const x = C.crossCheck(data)[0]; near(x.dSolar, 0.5); near(x.dHome, 0);
assert.strictEqual(C.lastRead(iv), '2026-12-17T23:45:20+07:00');
near(C.staleMinutes(C.lastRead(iv), Date.parse('2026-12-18T00:30:20+07:00')), 45);
// ช่วงเวลา: ผลรวมทุกช่วง = ผลรวมทั้งวัน และช่วงไม่ครบไม่นำไปเฉลี่ย
const pu = C.periodUse(iv);
near(pu.periods.reduce((s, p) => s + p.total, 0), 2 * 96 * 0.1);
assert.ok(pu.periods.every(p => p.fullDays === 2)); near(pu.periods[0].avg, 2, 0.11); assert.strictEqual(pu.periods[0].peak, 400);
const part = C.periodUse(iv.slice(0, 30)); assert.strictEqual(part.periods[2].avg, null); assert.strictEqual(part.periods[3].total, 0);
near(pu.periods[0].min, 2 * 315, 15); near(pu.byDay[0].cells[1].kw, 0.4, 0.01);
const hu = C.hourUse(iv); assert.strictEqual(hu.length, 24); near(hu.reduce((s, h) => s + (h.use || 0), 0), 2 * 96 * 0.1); near(hu[3].kw, 0.4); assert.strictEqual(hu[3].days, 2);
const rd = C.readingsByDay(iv); assert.strictEqual(rd[0].date, '2026-12-17'); assert.strictEqual(rd[0].rows.length, 96); near(rd[0].rows[0].grid, 0.5);
const us = C.usageStats(rows); assert.strictEqual(us.n, 3); near(us.home, 36); near(us.homeAvg, 12);
const wd = C.byWeekday(rows); assert.strictEqual(wd[1].n, 1); assert.strictEqual(wd[0].home, null); // 15 ธ.ค. 2026 = อังคาร
console.log('calc.js: ผ่านทั้งหมด');
