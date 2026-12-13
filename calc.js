// Solar Dashboard — ส่วนคำนวณ (ไม่แตะ DOM ทดสอบด้วย node ได้)
(function (root) {
'use strict';
const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;
const sum = a => a.reduce((s, x) => s + (x || 0), 0);
const mean = a => a.length ? sum(a) / a.length : NaN;
const quant = (a, q) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p);
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (p - i);
};
// มัธยฐาน: ใช้แทน mean กับ kWh/วัน (ทนวันฝน/วันระบบมีปัญหา) — ยอดรวมเงินและการคูณเป็นยอดรวมรอบยังใช้ผลรวม/mean
const median = a => quant(a, .5);

// ---- วันที่ (ใช้สตริง yyyy-mm-dd เสมอ คำนวณแบบ UTC ไม่โดน timezone) ----
const D = s => new Date(s + 'T00:00:00Z');
const S = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return S(d); };
const diffDays = (a, b) => Math.round((D(b) - D(a)) / 864e5);
const addMonths = (s, n, day) => {
  const d = D(s), y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  return S(new Date(Date.UTC(y, m, day || d.getUTCDate())));
};

// ---- ค่าตั้งต้นที่เปลี่ยนตามเวลา ----
function configAt(config, key, date, def) {
  let best = null;
  for (const c of config) if (c.key === key && c.from <= date && (!best || c.from >= best.from)) best = c;
  return best ? best.value : def;
}
function configEvents(config) {
  // จุดเปลี่ยนค่า (ไม่นับค่าแรกของแต่ละ key)
  const byKey = {};
  for (const c of [...config].sort((a, b) => a.from.localeCompare(b.from))) (byKey[c.key] = byKey[c.key] || []).push(c);
  const out = [];
  for (const k in byKey) byKey[k].forEach((c, i) => { if (i > 0 && String(c.value) !== String(byKey[k][i - 1].value)) out.push({ key: k, date: c.from, from: byKey[k][i - 1].value, to: c.value }); });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---- ค่าไฟ PEA ขั้นบันได ----
function tariffAt(tariff, date) {
  const latest = kind => {
    let f = null;
    for (const t of tariff) if (t.kind === kind && t.from <= date && (!f || t.from > f)) f = t.from;
    return f;
  };
  const ef = latest('energy');
  const one = kind => { const f = latest(kind); const t = tariff.find(x => x.kind === kind && x.from === f); return t ? { value: t.value, from: f } : null; };
  const tiers = tariff.filter(t => t.kind === 'energy' && t.from === ef).sort((a, b) => a.lo - b.lo).map(t => ({ lo: t.lo, hi: t.hi, rate: t.value }));
  const ft = one('ft'), svc = one('service'), vat = one('vat');
  return { tiers, energyFrom: ef, service: svc ? svc.value : 0, ft: ft ? ft.value : 0, ftFrom: ft ? ft.from : null, vat: vat ? vat.value : 0.07 };
}
// คิดแบบเดียวกับใบแจ้งค่าไฟ: ปัดทีละบรรทัด 2 ตำแหน่ง
function bill(units, t) {
  const u = Math.max(0, Math.round(units)); // มิเตอร์คิดเป็นหน่วยเต็ม
  const lines = [];
  for (const tier of t.tiers) {
    const lo = tier.lo, hi = tier.hi == null ? Infinity : tier.hi;
    const q = Math.max(0, Math.min(u, hi) - (lo - 1));
    if (q > 0) lines.push({ lo, hi: tier.hi, units: q, rate: tier.rate, amount: r2(q * tier.rate) });
  }
  const energy = r2(sum(lines.map(l => l.amount)));
  const base = r2(energy + t.service), ft = r2(u * t.ft), sub = r2(base + ft), vat = r2(sub * t.vat);
  return { units: u, lines, energy, service: t.service, base, ft, sub, vat, total: r2(sub + vat) };
}
// อัตราส่วนเพิ่ม: ค่าไฟของหน่วยถัดไป (รวม Ft+VAT)
function marginalRate(units, t) {
  const u = Math.max(0, Math.round(units)) + 1;
  const tier = t.tiers.find(x => u >= x.lo && (x.hi == null || u <= x.hi)) || t.tiers[t.tiers.length - 1];
  return (tier.rate + t.ft) * (1 + t.vat);
}

// ---- รอบบิล ----
function cycleOf(date, readDay) {
  const d = D(date), day = d.getUTCDate();
  const start = day >= readDay ? S(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), readDay))) : S(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, readDay)));
  const end = addDays(addMonths(start, 1, readDay), -1);
  // ชื่อรอบตามเดือนที่ออกบิล (เดือนของวันสิ้นรอบ)
  return { start, end, key: start, label: end.slice(0, 7), days: diffDays(start, end) + 1 };
}

// ---- เตรียมแถวรายวัน ----
function prepare(data) {
  const extra = {};
  for (const e of data.extra || []) extra[e.date] = e;
  const seen = new Set();
  const rows = [];
  for (const r of [...data.daily].sort((a, b) => a.date.localeCompare(b.date))) {
    if (seen.has(r.date) || r.solar == null || r.home == null) continue;
    seen.add(r.date);
    const e = extra[r.date] || {};
    const expOn = Number(configAt(data.config, 'export_enabled', r.date, 0)) === 1;
    const exp = expOn && e.exp != null ? e.exp : 0;
    const imp = e.imp != null ? e.imp : Math.max(0, r.grid != null ? r.grid : r.home - r.solar);
    const bchg = e.bchg || 0, bdis = e.bdis || 0;
    rows.push({ ...r, imp, exp, bchg, bdis, soc: e.soc ?? null, hasExtra: e.imp != null || e.exp != null,
      selfUsed: Math.max(0, r.solar - exp - bchg),
      kwp: Number(configAt(data.config, 'system_kwp', r.date, 4.2)) });
  }
  return rows;
}

// ---- สรุปรายรอบบิล (หัวใจของความคุ้มค่า) ----
// ค่าบริการที่จ่ายเงินสดจริง: ตามเดือนปฏิทิน (ปันตามวัน) ใช้ค่า cash_fee_thb_month จาก Config_History ถ้าไม่มีให้เท่ากับค่าบริการเต็ม
function cashFeeOf(config, c) {
  if (!(config || []).some(x => x.key === 'cash_fee_thb_month')) return Number(configAt(config, 'service_fee_thb_month', c.start, 0));
  let tot = 0;
  for (let d = c.start; d <= c.end; d = addDays(d, 1)) {
    const dim = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate();
    tot += Number(configAt(config, 'cash_fee_thb_month', d, 0)) / dim;
  }
  return r2(tot);
}
// ช่วงคาดการณ์ของรอบที่ยังไม่จบ: เปรียบเทียบการขยายด้วยค่าเฉลี่ยรอบ / 7 วัน / 30 วันล่าสุด
function forecast(c, rows) {
  const n = c.rows.length, R = Math.max(0, c.days - n);
  const src = [['เฉลี่ยทั้งรอบ', c.rows], ['7 วันล่าสุด', rows.slice(-7)], ['30 วันล่าสุด', rows.slice(-30)]];
  const so = k => sum(c.rows.map(r => r[k]));
  return src.map(([label, rs]) => {
    const m = k => mean(rs.map(r => r[k]));
    const home = so('home') + R * m('home'), imp = so('imp') + R * m('imp'), exp = so('exp') + R * m('exp');
    const noSolar = bill(home, c.tariff), actual = bill(imp, c.tariff);
    const saving = r2(noSolar.total - actual.total), income = r2(exp * c.expRate);
    return { label, home, imp, bill: actual.total, saving, net: r2(saving + income - c.fee), cashNet: r2(saving + income - c.cashFee) };
  });
}
function cycles(data, rows, today) {
  const map = new Map();
  for (const r of rows) {
    const rd = Number(configAt(data.config, 'meter_read_day', r.date, 18));
    const c = cycleOf(r.date, rd);
    if (!map.has(c.key)) map.set(c.key, { ...c, rows: [] });
    map.get(c.key).rows.push(r);
  }
  const solarStart = String(configAt(data.config, 'solar_start', '9999-12-31', rows.length ? rows[0].date : ''));
  const out = [];
  for (const c of map.values()) {
    const n = c.rows.length;
    // วันที่ควรมีข้อมูล = ช่วงที่มีโซลาร์แล้ว และไม่เกินวันนี้-1 (ข้อมูลของเมื่อวานเก็บตอนตี 4)
    const first = solarStart > c.start ? solarStart : c.start;
    const last = today && addDays(today, -1) < c.end ? addDays(today, -1) : c.end;
    const expected = Math.max(n, diffDays(first, last) + 1);
    const complete = last === c.end && n >= c.days - (first > c.start ? diffDays(c.start, first) : 0);
    const tot = k => sum(c.rows.map(r => r[k]));
    const avg = { appSavings: tot('appSavings') / n, solar: tot('solar') / n, home: tot('home') / n, imp: tot('imp') / n, exp: tot('exp') / n, selfUsed: tot('selfUsed') / n, bdis: tot('bdis') / n };
    // ขยายเป็นทั้งรอบ (ค่าคาดการณ์) — รอบเริ่มระบบก็ขยายเป็นเดือนเต็มเพื่อเทียบค่าบริการเต็มเดือน
    const k = c.days;
    const proj = { appSavings: avg.appSavings * k, solar: avg.solar * k, home: avg.home * k, imp: avg.imp * k, exp: avg.exp * k, selfUsed: avg.selfUsed * k, bdis: avg.bdis * k };
    const t = tariffAt(data.tariff, c.start);
    const noSolar = bill(proj.home, t), actual = bill(proj.imp, t);
    const toDate = { actual: bill(tot('imp'), t), noSolar: bill(tot('home'), t) }; // ค่าไฟตามจริงถึงวันล่าสุด ไม่ขยายค่าเฉลี่ย
    const saving = r2(noSolar.total - actual.total);
    const mid = c.rows[Math.floor(n / 2)].date;
    const expRate = Number(configAt(data.config, 'export_rate_thb_kwh', mid, 2.2));
    const income = r2(proj.exp * expRate);
    const fee = Number(configAt(data.config, 'service_fee_thb_month', mid, 0));
    const benefit = r2(saving + income), net = r2(benefit - fee);
    const cashFee = cashFeeOf(data.config, c);
    const cashNet = r2(benefit - cashFee);
    const effRate = proj.selfUsed + proj.bdis > 0 ? saving / (proj.selfUsed + proj.bdis) : 0; // บาทต่อ kWh โซลาร์ที่ใช้เอง
    const be = breakEven(proj.home, k, fee, t, avg.exp * expRate * k);
    out.push({ ...c, n, expected, complete, missing: expected - n, avg, proj, toDate, tariff: t, noSolar, actual, saving, income, fee, cashFee, cashNet, benefit, net, effRate, expRate,
      breakEvenSolarPerDay: be, kwp: c.rows[n - 1].kwp, ftStale: t.ftFrom ? addMonths(t.ftFrom, 4, Number(t.ftFrom.slice(8))) <= c.start : true });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
// โซลาร์ที่ต้องใช้เองต่อวันเพื่อให้ ประหยัด+ขายไฟ = ค่าบริการ (โหลดบ้านคงเดิม)
function breakEven(homeUnits, days, fee, t, income) {
  const need = fee - (income || 0);
  if (need <= 0) return 0;
  const full = bill(homeUnits, t).total;
  if (full - bill(0, t).total < need) return null; // ใช้เองทั้งหมดก็ไม่คุ้ม
  let lo = 0, hi = homeUnits / days;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; (full - bill(homeUnits - m * days, t).total >= need) ? hi = m : lo = m; }
  return hi;
}

// มูลค่ารายวัน = ใช้เอง × อัตรามีผลของรอบ + ขาย − ค่าบริการต่อวัน (ใช้กับสัปดาห์/เดือน/rolling)
// ค่าไฟส่วนผันแปร (พลังงาน+Ft+VAT) ของหน่วยสะสม u ในรอบบิล — ไม่ปัดเศษ ใช้ปันรายวันตามขั้นบันไดสะสมของรอบ
function varCost(u, t) {
  let e = 0;
  for (const tier of t.tiers) { const hi = tier.hi == null ? Infinity : tier.hi; e += Math.max(0, Math.min(u, hi) - (tier.lo - 1)) * tier.rate; }
  return (e + u * t.ft) * (1 + t.vat);
}
function dailyValue(rows, cyc) {
  const idx = {}, cost = {};
  for (const c of cyc) {
    const t = c.tariff, sv = t.service * (1 + t.vat) / c.days; // ค่าบริการ+VAT ปันเท่ากันทุกวันของรอบ
    let a = 0, h = 0;
    for (const r of c.rows) {
      idx[r.date] = c;
      const a2 = a + r.imp, h2 = h + r.home;
      cost[r.date] = { a: varCost(a2, t) - varCost(a, t) + sv, n: varCost(h2, t) - varCost(h, t) + sv };
      a = a2; h = h2;
    }
  }
  return rows.map(r => {
    const c = idx[r.date];
    const saving = (r.selfUsed + r.bdis) * c.effRate, income = r.exp * c.expRate, fee = c.fee / c.days;
    return { ...r, saving, income, fee, net: saving + income - fee, costA: cost[r.date].a, costN: cost[r.date].n, cycle: c };
  });
}

// ---- ค่าเฉลี่ยตามช่วง ----
const weekKey = s => { const d = D(s), w = (d.getUTCDay() + 6) % 7; return addDays(s, -w); }; // จันทร์
function groupBy(vals, kind) {
  const keyOf = { week: r => weekKey(r.date), month: r => r.date.slice(0, 7), cycle: r => r.cycle.key }[kind];
  const m = new Map();
  for (const r of vals) { const k = keyOf(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m.entries()].map(([key, rs]) => {
    let days;
    if (kind === 'week') days = 7;
    else if (kind === 'month') { const d = D(key + '-01'); days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); }
    else days = rs[0].cycle.days;
    const label = kind === 'week' ? key : kind === 'month' ? key : rs[0].cycle.label;
    return summarize(rs, { key, label, days, kind, cycle: kind === 'cycle' ? rs[0].cycle : null });
  }).sort((a, b) => a.key.localeCompare(b.key));
}
function summarize(rs, extra) {
  const n = rs.length, tot = k => sum(rs.map(r => r[k]));
  const solar = tot('solar'), home = tot('home');
  return { ...extra, n, solar: solar / n, home: home / n, imp: tot('imp') / n, exp: tot('exp') / n,
    selfPct: home ? (home - tot('imp')) / home * 100 : NaN, // ถ่วงน้ำหนักด้วยปริมาณจริง
    yieldKwp: mean(rs.map(r => r.solar / r.kwp)),
    // มัธยฐานรายวัน (kWh/วัน) ใช้แสดงแทนค่าเฉลี่ย; ฟิลด์เฉลี่ยด้านบนคงไว้ เพราะใช้คูณเป็นยอดรวม
    solarMed: median(rs.map(r => r.solar)), homeMed: median(rs.map(r => r.home)), impMed: median(rs.map(r => r.imp)),
    expMed: median(rs.map(r => r.exp)), yieldMed: median(rs.map(r => r.solar / r.kwp)),
    saving: tot('saving') / n, income: tot('income') / n, fee: tot('fee') / n, net: tot('net') / n,
    impT: tot('imp'), homeT: tot('home'), solarT: tot('solar'), cost: tot('costA') || 0, costNo: tot('costN') || 0 };
}
function rolling(vals, days) {
  if (!vals.length) return null;
  const end = vals[vals.length - 1].date, start = addDays(end, -(days - 1));
  const rs = vals.filter(r => r.date >= start);
  return summarize(rs, { key: 'last' + days, label: days + ' วันล่าสุด', days, start, end });
}

// ---- สถิติรายวัน ----
function stats(vals, beSolar) {
  const s = vals.map(r => r.solar);
  const best = vals.reduce((a, b) => b.solar > a.solar ? b : a, vals[0]);
  const worst = vals.reduce((a, b) => b.solar < a.solar ? b : a, vals[0]);
  return { n: s.length, mean: mean(s), median: median(s), p25: quant(s, .25), p75: quant(s, .75), best, worst,
    max: best, min: worst, iqr: quant(s, .75) - quant(s, .25), small: s.length < 15,
    daysAtBE: beSolar ? s.filter(x => x >= beSolar).length : null };
}

// ---- แผง ----
function panelAnalysis(rows, mapping, threshold = 15, streak = 3) {
  const P = 8, days = rows.filter(r => r.panels && r.panels.filter(x => x != null).length === P);
  // ฐานเทียบ = มัธยฐานของ 8 แผงในวันนั้น (ถ้า 2 แผงเสียพร้อมกัน ฐานไม่ถูกดึงลงเหมือน mean)
  const norm = days.map(r => { const m = median(r.panels); return { date: r.date, m, dev: r.panels.map(x => m > 0 ? (x / m - 1) * 100 : 0) }; });
  const panels = [];
  for (let i = 0; i < P; i++) {
    const devs = norm.filter(x => x.m >= 100).map(x => x.dev[i]); // ตัดวันที่แทบไม่มีแดดออก (เฉลี่ยต่อแผง < 100 Wh)
    const total = sum(days.map(r => r.panels[i])) / 1000;
    let run = 0, maxRun = 0, alert = null;
    for (const x of norm) { if (x.m >= 100 && x.dev[i] < -threshold) { run++; if (run > maxRun) maxRun = run; if (run >= streak) alert = x.date; } else run = 0; }
    const lowDays = norm.filter(x => x.m >= 100 && x.dev[i] < -threshold).map(x => ({ date: x.date, dev: x.dev[i] }));
    panels.push({ i, id: mapping[i] ? mapping[i].id : 'Panel ' + (i + 1), inv: mapping[i] ? mapping[i].inv : '', ch: mapping[i] ? mapping[i].ch : '',
      total, avgWh: total * 1000 / (days.length || 1), meanDev: mean(devs), medDev: median(devs), minDev: Math.min(...devs), lowDays, maxRun, alert, recent: norm.slice(-14).map(x => x.dev[i]) });
  }
  return { days: days.length, panels, norm };
}

// ---- คุณภาพข้อมูล ----
function quality(rows, today) {
  if (!rows.length) return { missing: [], issues: [] };
  const missing = [], have = new Set(rows.map(r => r.date));
  for (let d = rows[0].date; d <= rows[rows.length - 1].date; d = addDays(d, 1)) if (!have.has(d)) missing.push(d);
  const issues = [];
  for (const r of rows) {
    const why = [];
    if (r.array != null && r.solar > 0.5) { const diff = (r.solar - r.array) / r.solar * 100; if (Math.abs(diff) > 3) why.push('Home (กราฟ) กับ Array ต่าง ' + diff.toFixed(1) + '%'); }
    const ps = r.panels.filter(x => x != null);
    if (ps.length === 8 && r.array != null && Math.abs(sum(ps) / 1000 - r.array) > 0.05) why.push('ผลรวมแผงไม่เท่าหน้า Array');
    if (r.chartStatus && r.chartStatus !== 'verified') why.push('chart: ' + r.chartStatus);
    if (r.arrayStatus && r.arrayStatus !== 'verified') why.push('array: ' + r.arrayStatus);
    if (Math.abs(r.home - r.solar - (r.grid ?? 0)) > 0.3 && !r.hasExtra) why.push('Home − Solar ไม่เท่า Net Grid');
    if (why.length) issues.push({ date: r.date, why });
  }
  const last = rows[rows.length - 1];
  const lag = today ? diffDays(last.date, today) : 0;
  // ส่วนต่าง |Home − Array| เป็น % ของ Home: มัธยฐานบอกระดับปกติ ค่าสูงสุดบอกวันที่แย่สุด
  const dd = rows.filter(r => r.array != null && r.solar > 0.5).map(r => Math.abs((r.solar - r.array) / r.solar * 100));
  const diff = dd.length ? { n: dd.length, median: median(dd), max: Math.max(...dd), over3: dd.filter(x => x > 3).length } : null;
  return { first: rows[0].date, last: last.date, lag, lastCollected: last.chartTime || last.arrayTime, missing, issues, diff };
}

// ---- ก่อน/หลังเหตุการณ์ ----
function beforeAfter(vals, date, days = 30) {
  const pre = vals.filter(r => r.date < date && r.date >= addDays(date, -days));
  const post = vals.filter(r => r.date >= date && r.date < addDays(date, days));
  const mon = rs => [...new Set(rs.map(r => +r.date.slice(5, 7)))];
  const season = m => (m >= 3 && m <= 5) ? 'ร้อน' : (m >= 6 && m <= 10) ? 'ฝน' : 'หนาว';
  const sp = new Set(mon(pre).map(season)), sq = new Set(mon(post).map(season));
  const sameSeason = [...sp].every(x => sq.has(x)) && [...sq].every(x => sp.has(x));
  return { pre: pre.length ? summarize(pre, {}) : null, post: post.length ? summarize(post, {}) : null, sameSeason };
}

// ---- ฉากทัศน์ (คิดเป็นรอบ 30 วันจากค่าเฉลี่ยที่เลือก) ----
// p: {home, solar, imp, exp (kWh/วัน ปัจจุบัน), addSolar, addSelfShare, exportOn, exportPerDay, exportRate, batteryKwh, batteryEff, fee, days}
function scenario(p, t) {
  const n = p.days || 30;
  let selfUsed = p.solar - (p.exp || 0);
  let exp = p.exportOn ? (p.exportPerDay != null ? p.exportPerDay : p.exp || 0) : 0;
  // แผงเพิ่ม: ส่วนที่ใช้เองได้ไม่เกินไฟที่ยังซื้ออยู่ ที่เหลือส่งออก (ถ้าขายไฟได้) หรือสูญเปล่า
  const add = p.addSolar || 0;
  const imp0 = Math.max(0, p.home - selfUsed);
  const addSelf = Math.min(add * (p.addSelfShare ?? 0.5), imp0);
  selfUsed += addSelf;
  const addRest = add - addSelf;
  if (p.exportOn) exp += addRest;
  const wasted = p.exportOn ? 0 : addRest;
  // แบตเตอรี่: ชาร์จจากไฟส่วนเกิน (ที่จะส่งออก) จ่ายคืนตอนซื้อไฟ — ประมาณเพดานบนรายวัน
  let imp = Math.max(0, p.home - selfUsed);
  let shift = 0;
  if (p.batteryKwh > 0) {
    const surplus = p.exportOn ? exp : (p.surplusPerDay || 0);
    const chg = Math.min(p.batteryKwh, surplus);
    shift = Math.min(chg * (p.batteryEff || 0.9), imp);
    const used = shift / (p.batteryEff || 0.9);
    if (p.exportOn) exp -= used;
    imp -= shift;
  }
  const b0 = bill(p.home * n, t), b1 = bill(imp * n, t);
  const saving = r2(b0.total - b1.total), income = r2(exp * n * (p.exportRate || 0));
  return { imp, exp, selfUsed, shift, wasted, billNoSolar: b0.total, bill: b1.total, saving, income, fee: p.fee, net: r2(saving + income - p.fee) };
}

// ---- เทียบบิล PEA กับข้อมูลแอป ----
function billCheck(data, rows) {
  const bills = [...(data.bills || [])].sort((a, b) => a.read.localeCompare(b.read));
  const byDate = {}; for (const r of rows) byDate[r.date] = r;
  return bills.map((b, i) => {
    const prev = bills[i - 1];
    const start = prev ? prev.read : addMonths(b.read, -1, Number(b.read.slice(8)));
    const days = diffDays(start, b.read);
    const t = tariffAt(data.tariff, start);
    const calc = b.imp != null ? bill(b.imp, t) : null;
    let app = null, covered = 0;
    for (let d = start; d < b.read; d = addDays(d, 1)) if (byDate[d]) { covered++; app = (app || 0) + byDate[d].imp; }
    return { ...b, start, days, calc, calcDiff: calc && b.amount != null ? r2(calc.total - b.amount) : null, appImp: app, covered,
      appDiffPct: app != null && covered === days && b.imp ? (app - b.imp) / b.imp * 100 : null };
  });
}

const api = { r2, sum, mean, median, quant, D, S, addDays, diffDays, addMonths, configAt, configEvents, tariffAt, bill, marginalRate, cycleOf, prepare, cycles, breakEven, dailyValue, groupBy, summarize, rolling, stats, panelAnalysis, quality, forecast, cashFeeOf, varCost, beforeAfter, scenario, billCheck };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SolarCalc = api;
})(this);
