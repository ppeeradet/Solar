(() => {
'use strict';
const VERSION = '10';
const C = window.SolarCalc;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 0) => Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
const sgn = (n, d = 0) => Number.isFinite(n) ? (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n), d) : '–';
const cls = n => n >= 0 ? 'good' : 'bad';
const MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const thd = s => s ? +s.slice(8, 10) + ' ' + MON[+s.slice(5, 7) - 1] : '–';
const thm = s => s ? MON[+s.slice(5, 7) - 1] + ' ' + String(+s.slice(0, 4) + 543).slice(2) : '–';
const thdy = s => s ? thd(s) + ' ' + String(+s.slice(0, 4) + 543).slice(2) : '–';
const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem('solar.' + k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('solar.' + k, JSON.stringify(v)); } catch {} }
};
const toast = m => { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 3500); };
document.documentElement.dataset.theme = store.get('theme') || 'auto';

const PAGES = [['home', 'ความคุ้มค่า'], ['avg', 'สรุปรายช่วง'], ['daily', 'รายวัน'], ['bills', 'บิล PEA'], ['panels', 'แผง'], ['events', 'ก่อน/หลัง'], ['whatif', 'ฉากทัศน์'], ['quality', 'ข้อมูล'], ['settings', '⚙︎']];
const MAIN = ['home', 'avg', 'daily', 'bills']; // ที่เหลือซ่อนไว้ใต้ปุ่ม "เพิ่มเติม"
const S = { page: store.get('page') || 'home', cfg: store.get('cfg') || { url: '', key: '' }, raw: store.get('cache'), avgKind: store.get('avgKind') || 'cycle', dayRange: 30, wi: store.get('whatif') || null };

// ---------- ข้อมูล ----------
async function load(silent) {
  if (!S.cfg.url || !S.cfg.key) return;
  try {
    const res = await fetch(S.cfg.url, { method: 'POST', body: JSON.stringify({ key: S.cfg.key, action: 'load' }) });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error || 'โหลดไม่สำเร็จ');
    S.raw = out.data; store.set('cache', out.data);
    compute(); render();
    if (!silent) toast('อัปเดตข้อมูลแล้ว');
  } catch (e) { toast('โหลดข้อมูลไม่ได้: ' + e.message); }
}
let M = null; // ผลคำนวณ
function compute() {
  if (!S.raw || !S.raw.daily || !S.raw.daily.length) { M = null; return; }
  const today = todayISO();
  const rows = C.prepare(S.raw);
  const cyc = C.cycles(S.raw, rows, today);
  const vals = C.dailyValue(rows, cyc);
  M = { today, rows, cyc, vals, cur: cyc[cyc.length - 1], q: C.quality(rows, today) };
}

// ---------- กราฟ SVG ----------
function bars({ labels, series, ref, refLabel, h = 170, fmt = v => nf(v, 1), stacked = false, signed = false }) {
  const W = 340, pl = 30, pr = 6, pt = 10, pb = 22, n = labels.length;
  const vals = stacked ? labels.map((_, i) => series.reduce((s, x) => s + Math.max(0, x.values[i] || 0), 0)) : series.flatMap(s => s.values);
  let max = Math.max(...vals.filter(Number.isFinite), ref || 0, 0.01), min = signed ? Math.min(0, ...vals.filter(Number.isFinite)) : 0;
  max *= 1.08; if (min < 0) min *= 1.08;
  const y = v => pt + (h - pt - pb) * (1 - (v - min) / (max - min));
  const bw = (W - pl - pr) / n, gw = bw * 0.78, sw = stacked ? gw : gw / series.length;
  let g = '';
  [min, (min + max) / 2, max].forEach(v => { g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 3}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`; });
  labels.forEach((lb, i) => {
    let base = 0;
    series.forEach((s, j) => {
      const v = s.values[i]; if (!Number.isFinite(v)) return;
      const x = pl + i * bw + (bw - gw) / 2 + (stacked ? 0 : j * sw);
      const top = stacked ? y(base + v) : y(Math.max(v, 0)), bot = stacked ? y(base) : y(Math.min(v, 0));
      const col = typeof s.color === 'function' ? s.color(v, i) : s.color;
      g += `<rect x="${x}" y="${top}" width="${Math.max(1, sw - 1)}" height="${Math.max(0.5, bot - top)}" rx="1.5" fill="${col}" opacity="${s.op || 1}"><title>${esc(lb)} ${esc(s.name)}: ${fmt(v)}</title></rect>`;
      if (stacked) base += v;
    });
    const every = Math.ceil(n / 8);
    if ((i % every === 0 && n - 1 - i >= every / 2) || i === n - 1) g += `<text x="${pl + i * bw + bw / 2}" y="${h - 6}" text-anchor="middle">${esc(lb)}</text>`;
  });
  if (min < 0) g += `<line x1="${pl}" x2="${W - pr}" y1="${y(0)}" y2="${y(0)}" stroke="var(--mute)"/>`;
  if (ref) g += `<line x1="${pl}" x2="${W - pr}" y1="${y(ref)}" y2="${y(ref)}" stroke="var(--bad)" stroke-dasharray="4 3"/><text x="${W - pr}" y="${y(ref) - 3}" text-anchor="end" style="fill:var(--bad)">${esc(refLabel || '')}</text>`;
  const leg = series.length > 1 || ref ? `<div class="legend">${series.map(s => `<span><i style="background:${typeof s.color === 'string' ? s.color : 'var(--sun)'}"></i>${esc(s.name)}</span>`).join('')}${ref ? `<span><i style="background:var(--bad)"></i>${esc(refLabel)}</span>` : ''}</div>` : '';
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${g}</svg>${leg}`;
}
function lines({ labels, series, ref, refLabel, h = 170, fmt = v => nf(v, 0) }) {
  const W = 340, pl = 30, pr = 6, pt = 10, pb = 22, n = labels.length;
  const all = series.flatMap(s => s.values).filter(Number.isFinite);
  let max = Math.max(...all, ref || 0) * 1.08, min = Math.min(0, ...all);
  const x = i => pl + (W - pl - pr) * (n > 1 ? i / (n - 1) : .5), y = v => pt + (h - pt - pb) * (1 - (v - min) / (max - min || 1));
  let g = '';
  [min, (min + max) / 2, max].forEach(v => { g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${pl - 3}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`; });
  for (const s of series) {
    const pts = s.values.map((v, i) => Number.isFinite(v) ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : null).filter(Boolean);
    g += `<polyline fill="none" stroke="${s.color}" stroke-width="${s.w || 1.8}" ${s.dash ? 'stroke-dasharray="3 3"' : ''} points="${pts.join(' ')}"/>`;
  }
  const every = Math.ceil(n / 7);
  labels.forEach((lb, i) => { if ((i % every === 0 && n - 1 - i >= every / 2) || i === n - 1) g += `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${esc(lb)}</text>`; });
  if (ref) g += `<line x1="${pl}" x2="${W - pr}" y1="${y(ref)}" y2="${y(ref)}" stroke="var(--bad)" stroke-dasharray="4 3"/><text x="${W - pr}" y="${y(ref) - 3}" text-anchor="end" style="fill:var(--bad)">${esc(refLabel || '')}</text>`;
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${g}</svg><div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}${ref ? `<span><i style="background:var(--bad)"></i>${esc(refLabel)}</span>` : ''}</div>`;
}
function heat(vals, be) {
  if (!vals.length) return '';
  const first = vals[0].date, start = C.addDays(first, -((C.D(first).getUTCDay() + 6) % 7)), last = vals[vals.length - 1].date;
  const weeks = Math.ceil((C.diffDays(start, last) + 1) / 7), cs = 15, W = 34 + weeks * (cs + 2), H = 7 * (cs + 2) + 16;
  const map = {}; vals.forEach(v => map[v.date] = v);
  const max = Math.max(...vals.map(v => v.solar));
  let g = '';
  ['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].forEach((d, i) => { if (i % 2 === 0) g += `<text x="0" y="${16 + i * (cs + 2) + 11}">${d}</text>`; });
  for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
    const date = C.addDays(start, w * 7 + d), v = map[date], x = 24 + w * (cs + 2), y = 16 + d * (cs + 2);
    if (d === 0 && (+date.slice(8) <= 7 || w === 0)) g += `<text x="${x}" y="10">${MON[+date.slice(5, 7) - 1]}</text>`;
    if (!v) { if (date >= first && date <= last) g += `<rect x="${x}" y="${y}" width="${cs}" height="${cs}" rx="3" fill="none" stroke="var(--bad)" stroke-dasharray="2 2"/>`; continue; }
    const a = 0.15 + 0.85 * v.solar / max;
    g += `<rect x="${x}" y="${y}" width="${cs}" height="${cs}" rx="3" fill="var(--sun)" fill-opacity="${a.toFixed(2)}" ${be && v.solar >= be ? 'stroke="var(--good)" stroke-width="2"' : ''}><title>${thd(date)}: ${nf(v.solar, 2)} kWh</title></rect>`;
  }
  return `<div class="tbl"><svg viewBox="0 0 ${W} ${H}" style="min-width:${Math.min(W, 700)}px;max-width:${W * 1.6}px">${g}</svg></div><div class="legend"><span>สีเข้ม = ผลิตมาก</span>${be ? '<span>ขอบเขียว = ถึงจุดคุ้มทุน</span>' : ''}<span>กรอบประแดง = ไม่มีข้อมูล</span></div>`;
}

// ---------- หน้า ----------
const pageFns = {};
function cycleBadge(c) {
  if (c.complete) return '<span class="tag good">ครบรอบ</span>';
  return `<span class="tag warn">ข้อมูล ${c.n}/${c.days} วัน · คาดการณ์</span>`;
}
function noteFirstCycle(c) {
  const ss = String(C.configAt(S.raw.config, 'solar_start', '9999-12-31', ''));
  return ss > c.start && ss <= c.end ? `<div class="alert">รอบนี้เริ่มติดโซลาร์ ${thd(ss)} มีข้อมูลแค่ ${c.n} วัน ตัวเลขทั้งรอบขยายจากค่าเฉลี่ย ${c.n} วันนั้น</div>` : '';
}

const zeroExport = () => Number(C.configAt(S.raw.config, 'export_enabled', M.today, 0)) !== 1;
const hasExportData = () => M.rows.some(r => r.exp > 0);
const zeBanner = () => zeroExport() ? '<div class="alert">โหมด Zero Export: ยอดผลิตถูกจำกัดให้เท่าโหลดบ้าน จึงสะท้อนไฟที่บ้านใช้ ไม่ใช่ศักยภาพของแผง — ห้ามสรุปว่าแผงผลิตต่ำ และใช้เลือกขนาดแบตเตอรี่ไม่ได้</div>' : '';
function statusLine() {
  const q = M.q, ok = q.lag <= 1;
  return `<div class="mute" style="margin:0 4px 10px">ข้อมูลล่าสุด <b class="${ok ? 'good' : 'bad'}">${thdy(q.last)} (${ok ? 'ปกติ' : 'ช้า ' + (q.lag - 1) + ' วัน'})</b></div>`;
}
function statusCard() {
  const c = M.cur, q = M.q, raw = S.raw, pa = C.panelAnalysis(M.rows, raw.panels || []);
  const alerts = (pa.panels || []).filter(p => p.alert);
  const bills = raw.bills || [], cnt = t => bills.filter(b => b.type === t).length;
  const lastReal = bills.filter(b => b.type === 'real' && b.amount != null).slice(-1)[0];
  const cfg = k => C.configAt(raw.config, k, M.today);
  const ft = c.tariff ? c.tariff.ft : null, ftFrom = c.tariff ? c.tariff.ftFrom : null;
  const tag = k => k === 'ok' ? 'good' : k === 'bad' ? 'bad' : 'warn';
  const T = (title, rows) => `<div class="card"><h2>${title}</h2><div class="tbl"><table>${rows.map(([k, n, v]) => `<tr><td>${n}</td><td class="${tag(k)}" style="text-align:right;white-space:normal">${v}</td></tr>`).join('')}</table></div></div>`;
  const cycs = M.cyc.slice(-4).reverse().map(x => `<tr><td>${thd(x.start)} – ${thd(x.end)}</td><td>${x.n}/${x.days} วัน</td><td>${x.complete ? 'ครบ' : x.missing ? 'ขาด ' + x.missing : 'ยังไม่จบรอบ'}</td></tr>`).join('');
  const overall = q.lag > 1 || q.missing.length || alerts.length ? 'bad' : q.issues.length || c.ftStale ? 'warn' : 'ok';
  return `<div class="card"><h2>สถานะข้อมูลโดยรวม <span class="tag">${overall === 'ok' ? 'ปกติ' : overall === 'warn' ? 'มีข้อควรตรวจ' : 'ต้องตรวจ'}</span></h2>
    <div class="mute">โหลดจากเซิร์ฟเวอร์เมื่อ ${S.raw.generated ? esc(new Date(S.raw.generated).toLocaleString('th-TH')) : '–'} · เว็บ v${VERSION}</div></div>
  ${T('การเก็บข้อมูลรายวัน', [
    [q.lag <= 1 ? 'ok' : 'bad', 'ข้อมูลล่าสุด', `${thdy(q.last)} ${q.lag <= 1 ? '(ปกติ)' : '(ช้า ' + (q.lag - 1) + ' วัน — ตรวจ MacroDroid บน Redmi)'}`],
    ['ok', 'เก็บล่าสุดเมื่อ', q.lastCollected ? esc(thdy(q.lastCollected.slice(0, 10)) + ' ' + q.lastCollected.slice(11, 16) + ' น.') : '–'],
    ['ok', 'ข้อมูลตั้งแต่', `${thdy(q.first)} (${M.rows.length} วัน)`],
    [q.missing.length ? 'bad' : 'ok', 'วันที่ขาด', q.missing.length ? q.missing.length + ' วัน: ' + q.missing.map(thd).join(', ') : 'ไม่มี'],
    [q.issues.length ? 'warn' : 'ok', 'วันที่ตัวเลขไม่สอดคล้อง', q.issues.length ? q.issues.length + ' วัน (ดูรายละเอียดด้านล่าง)' : 'ไม่มี'],
    ['ok', 'วันที่หน้าจอยืนยันแล้ว (verified)', `${M.rows.filter(r => r.chartStatus === 'verified' && r.arrayStatus === 'verified').length}/${M.rows.length} วัน`]])}
  <div class="card"><h2>ความครบของรอบบิล</h2><div class="tbl"><table><tr><th>รอบ</th><th>วันที่มีข้อมูล</th><th>สถานะ</th></tr>${cycs}</table></div></div>
  ${T('แผงโซลาร์', [
    [alerts.length ? 'bad' : 'ok', 'แผงผิดปกติ (ต่ำกว่าเพื่อน >15% ติดกัน 3 วัน)', alerts.length ? alerts.map(p => p.id).join(', ') : 'ไม่มี'],
    ['ok', 'จำนวนแผงที่ตั้งไว้', `${(raw.panels || []).length} แผง`],
    ['ok', 'วันที่ใช้วิเคราะห์แผง', `${pa.days} วัน`]])}
  ${T('การตั้งค่าและอัตราค่าไฟ', [
    ['ok', 'ขนาดระบบ', `${nf(cfg('system_kwp'), 1)} kWp`],
    ['ok', 'ค่าบริการโซลาร์', `${nf(cfg('service_fee_thb_month'))} บาท/เดือน`],
    ['ok', 'ขายไฟคืน', cfg('export_enabled') ? `เปิด (${nf(cfg('export_rate_thb_kwh'), 2)} บาท/kWh)` : 'ยังไม่เปิด (ยังไม่ได้อนุมัติ)'],
    ['ok', 'แบตเตอรี่', cfg('battery_kwh') ? nf(cfg('battery_kwh'), 1) + ' kWh' : 'ไม่มี'],
    ['ok', 'ชุดอัตราค่าไฟที่ใช้รอบนี้', c.tariff ? `มีผลตั้งแต่ ${thdy(c.tariff.energyFrom)} · ${c.tariff.tiers.length} ขั้น` : '–'],
    [c.ftStale ? 'warn' : 'ok', 'ค่า Ft', ft != null ? `${nf(ft, 4)} บาท/หน่วย (แถวตั้งแต่ ${thdy(ftFrom)})${c.ftStale ? ' — ควรเพิ่มแถวใหม่ใน Tariff_History' : ''}` : '–']])}
  ${T('บิล PEA ที่ใช้ตรวจสอบ', [
    ['ok', 'จำนวนบิล', `${bills.length} (อ่านจริง ${cnt('real')} · ประเมิน ${cnt('estimated')} · มิเตอร์เสีย ${cnt('faulty')})`],
    ['ok', 'บิลจริงล่าสุดที่ยอดตรงเครื่องคิดเลข', lastReal ? 'บิล ' + thm(lastReal.month + '-01') : '–']])}
  ${T('ความปลอดภัย', [
    [S.cfg.key && S.cfg.key.length >= 20 ? 'ok' : 'warn', 'ความยาวรหัส APP_KEY', `${(S.cfg.key || '').length} ตัว ${(S.cfg.key || '').length >= 20 ? '' : '(แนะนำ ≥ 20)'}`],
    ['ok', 'การเข้าถึงข้อมูล', 'อ่านอย่างเดียว ล็อกชั่วคราวเมื่อใส่รหัสผิดหลายครั้ง']])}`;
}
function threeCard(c) {
  const m = (l, v, k) => `<div style="flex:1;min-width:0"><div class="mute" style="font-size:12px">${l}</div><b class="${k || ''}">${v}</b></div>`;
  const row = (n, note, a, fee, net) => `<div style="padding:10px 0;border-top:1px solid var(--line)"><div><b>${n}</b></div><div class="mute" style="font-size:12px;margin-bottom:6px">${note}</div>
    <div style="display:flex;gap:8px">${m('ประหยัด', a == null ? '–' : nf(a))}${net == null ? '' : m('ค่าบริการ', nf(fee)) + m('สุทธิ', sgn(net), cls(net))}</div></div>`;
  return `<div class="card"><h2>3 ค่า${c.complete ? '' : ' (คาดการณ์ทั้งรอบ)'}</h2>
    ${row('Savings ในแอป BlueRing', 'ตัวเลขของแอป ไม่ใช่ค่าไฟจริง', c.proj.appSavings)}
    ${row('ประหยัดตามโครงการ', 'อัตราค่าไฟจริงขั้นบันได · หักค่าบริการทุกรอบ', c.saving + c.income, c.fee, c.net)}
    ${row('กระแสเงินสดจริง', 'หักเฉพาะค่าบริการที่จ่ายเงินสดจริง (ธ.ค.–ม.ค. ฟรี, พ.ย. หักมัดจำแล้ว)', c.saving + c.income, c.cashFee, c.cashNet)}
    <div class="mute">ตารางค่าบริการเงินสดตั้งใน Config_History (cash_fee_thb_month) ถ้า BlueRing เปลี่ยนให้เพิ่มแถวใหม่</div></div>`;
}
function forecastCard(c) {
  const a = c.actual, n = c.noSolar;
  const row = (name, x, y) => `<tr><td>${name}</td><td>${nf(x, 2)}</td><td>${nf(y, 2)}</td></tr>`;
  return `<div class="card"><h2>ค่าไฟ${c.complete ? '' : 'คาดการณ์'}รอบนี้ (คำนวณตามอัตราขั้นบันได)</h2>
    <div class="big">${nf(a.total, 2)} บาท</div>
    <div class="mute">${nf(a.units)} หน่วย${c.complete ? '' : ' (ขยายจากค่าเฉลี่ย ' + c.n + ' วัน เป็น ' + c.days + ' วัน)'} · เทียบไม่มีโซลาร์ ${nf(n.total, 2)} บาท (${nf(n.units)} หน่วย)</div>
    <div class="tbl" style="margin-top:8px"><table><tr><th>รายการ</th><th>มีโซลาร์</th><th>ไม่มีโซลาร์</th></tr>
    ${row('ค่าพลังงาน', a.energy, n.energy)}${row('ค่าบริการ', a.service, n.service)}${row('ค่า Ft', a.ft, n.ft)}${row('VAT', a.vat, n.vat)}
    <tr><td><b>รวม</b></td><td><b>${nf(a.total, 2)}</b></td><td><b>${nf(n.total, 2)}</b></td></tr></table></div>
    ${c.income ? `<div class="mute">หักรายได้ขายไฟ ${nf(c.income, 2)} บาท</div>` : ''}
    ${c.complete ? '' : (() => { const f = C.forecast(c, M.rows), lo = Math.min(...f.map(x => x.bill)), hi = Math.max(...f.map(x => x.bill)), nl = Math.min(...f.map(x => x.net)), nh = Math.max(...f.map(x => x.net));
      return `<div class="alert" style="margin-top:8px">ช่วงคาดการณ์ (ขยายด้วยค่าเฉลี่ยทั้งรอบ / 7 วัน / 30 วันล่าสุด): ค่าไฟ ${nf(lo)}–${nf(hi)} บาท · สุทธิ ${sgn(nl)} ถึง ${sgn(nh)} บาท ยังไม่ใช่ยอดบิลจริง</div>`; })()}</div>`;
}
pageFns.home = () => {
  const c = M.cur, prev = M.cyc[M.cyc.length - 2];
  const be = c.breakEvenSolarPerDay, pct = Math.min(100, c.benefit / c.fee * 100);
  const r7 = C.rolling(M.vals, 7), r30 = C.rolling(M.vals, 30);
  const sofar = C.sum(c.rows.map(r => r.selfUsed)) * c.effRate + C.sum(c.rows.map(r => r.exp)) * c.expRate;
  const lag = M.q.lag;
  return `
  ${lag > 1 ? `<div class="alert bad">ข้อมูลล่าสุดคือ ${thd(M.q.last)} (ขาดไป ${lag - 1} วัน) — ตรวจ MacroDroid บน Redmi</div>` : ''}
  ${statusLine()}
  ${zeBanner()}
  ${c.ftStale ? '<div class="alert">ค่า Ft ของรอบนี้ยังไม่ได้อัปเดตใน Tariff_History — ใช้ค่าล่าสุดไปก่อน</div>' : ''}
  <div class="card">
    <h2>รอบบิล ${thd(c.start)} – ${thd(c.end)} ${cycleBadge(c)}</h2>
    <div class="mute">ผลตอบแทนสุทธิ${c.complete ? '' : 'คาดการณ์'}ทั้งรอบ (หลังหักค่าบริการ ${nf(c.fee)} บาท)</div>
    <div class="big ${cls(c.net)}">${sgn(c.net)} บาท</div>
    <div class="bar" title="ผลตอบแทนเทียบค่าบริการ"><i style="width:${pct}%;background:${c.net >= 0 ? 'var(--exp)' : 'var(--sun)'}"></i></div>
    <div class="mute">ได้คืน ${nf(pct)}% ของค่าบริการ · สะสมถึงวันนี้ ≈ ${nf(sofar)} บาท</div>
    <div class="kpis" style="margin-top:12px">
      <div class="kpi"><span>ประหยัดค่าไฟ</span><b class="good">${nf(c.saving)}</b><span>เทียบกับไม่มีโซลาร์</span></div>
      <div class="kpi"><span>ได้ต่อหน่วยโซลาร์ที่ใช้</span><b>${nf(c.effRate, 2)}</b><span>บาท/kWh</span></div>
      ${zeroExport() ? '' : `<div class="kpi"><span>ขายไฟคืน</span><b>${nf(c.income)}</b><span>${nf(c.proj.exp)} kWh × ${nf(c.expRate, 2)}</span></div>`}
    </div>
    ${noteFirstCycle(c)}
  </div>
  ${forecastCard(c)}
  <div class="card">
    <h2>${zeroExport() ? 'ต้องใช้โซลาร์ทดแทนไฟบ้านเท่าไรถึงคุ้ม' : 'ต้องผลิตเท่าไรถึงคุ้ม'}</h2>
    ${be == null ? '<div class="alert bad">ต่อให้ใช้โซลาร์แทนไฟทั้งบ้าน ค่าไฟที่ลดได้ก็ยังไม่ถึงค่าบริการ</div>' : `
    <div class="row"><div><div class="mute">${zeroExport() ? 'ใช้โซลาร์เฉลี่ยรอบนี้' : 'ผลิตเฉลี่ยรอบนี้'}</div><div class="mid">${nf(c.avg.solar, 2)} <span class="mute">kWh/วัน</span></div></div>
    <div><div class="mute">จุดคุ้มทุน (โหลดบ้านเท่านี้)</div><div class="mid">${nf(be, 2)} <span class="mute">kWh/วัน</span></div></div></div>
    <div class="bar"><i style="width:${Math.min(100, c.avg.solar / be * 100)}%"></i></div>
    <div class="mute">${c.avg.solar >= be ? 'เกินจุดคุ้มทุน ' + nf(c.avg.solar - be, 2) : 'ต่ำกว่าจุดคุ้มทุน ' + nf(be - c.avg.solar, 2)} kWh/วัน · ใช้ไฟบ้าน ${nf(c.avg.home, 1)} kWh/วัน${zeroExport() ? ' · ตัวเลขนี้ถูกจำกัดตามโหลดบ้าน (Zero Export) ไม่ใช่ประสิทธิภาพแผง' : ' · ผลิต ' + nf(c.avg.solar / c.kwp, 2) + ' kWh/kWp/วัน'}</div>`}
  </div>
  <div class="card">
    <h2>ค่าเฉลี่ยล่าสุด</h2>
    <div class="tbl"><table><tr><th></th><th>7 วัน</th><th>30 วัน</th>${prev ? '<th>รอบก่อน</th>' : ''}</tr>
    ${[['ผลิต kWh/วัน', r => r.solar, 2], ['ใช้ไฟ kWh/วัน', r => r.home, 2], ['ซื้อไฟ kWh/วัน', r => r.imp, 2], ['ใช้ไฟจากโซลาร์ %', r => r.selfPct, 0], ['ประหยัด บาท/วัน', r => r.saving, 1], ['สุทธิ บาท/วัน', r => r.net, 1]].map(([n, f, d]) =>
      `<tr><td>${n}</td><td>${nf(f(r7), d)}</td><td>${nf(f(r30), d)}</td>${prev ? `<td>${nf(f(prevSum(prev)), d)}</td>` : ''}</tr>`).join('')}
    </table></div>
    ${r30.n < 30 ? `<div class="mute">30 วันมีข้อมูล ${r30.n} วัน</div>` : ''}
  </div>
  <div class="card"><h2>ผลิต vs ใช้ไฟ 30 วัน</h2>
    ${bars({ labels: M.vals.slice(-30).map(v => thd(v.date)), series: [{ name: 'ผลิต', color: 'var(--sun)', values: M.vals.slice(-30).map(v => v.solar) }, { name: 'ใช้ไฟ', color: 'var(--home)', op: .55, values: M.vals.slice(-30).map(v => v.home) }], ref: be, refLabel: 'จุดคุ้มทุน' })}
  </div>`;
};
const prevSum = c => C.summarize(M.vals.filter(v => v.cycle === c), {});

pageFns.avg = () => {
  const kinds = [['cycle', 'รอบบิล'], ['month', 'เดือน'], ['week', 'สัปดาห์']];
  const G = C.groupBy(M.vals, S.avgKind);
  const rng = g => S.avgKind === 'cycle' ? `<div class="mute" style="font-size:12px">${thd(g.cycle.start)}–${thd(g.cycle.end)}</div>` : '';
  const ZE = zeroExport();
  const lab = g => S.avgKind === 'cycle' ? 'บิล ' + thm(g.label + '-01') : S.avgKind === 'month' ? thm(g.key + '-01') : thd(g.key);
  const full = g => S.avgKind === 'cycle' ? g.cycle.complete : g.n >= g.days;
  const rowsHtml = G.map((g, i) => {
    const p = G[i - 1], ch = p ? (g.solar / p.solar - 1) * 100 : NaN;
    return `<tr class="${full(g) ? '' : 'partial'}"><td>${lab(g)}${full(g) ? '' : ` <span class="tag">${g.n}/${g.days}</span>`}${rng(g)}</td><td>${nf(g.solar, 2)}${Number.isFinite(ch) ? ` <span class="mute ${cls(ch)}">${sgn(ch)}%</span>` : ''}</td><td>${nf(g.home, 1)}</td><td>${nf(g.imp, 1)}</td><td>${nf(g.selfPct, 0)}%</td>${ZE ? '' : `<td>${nf(g.yieldKwp, 2)}</td>`}<td>${nf(g.saving, 1)}</td><td class="${cls(g.net)}">${sgn(g.net, 1)}</td></tr>`;
  }).join('');
  const cycTbl = S.avgKind === 'cycle' ? `<div class="card"><h2>รายรอบบิล (ตามค่าไฟขั้นบันไดจริง)</h2><div class="tbl"><table>
    <tr><th>รอบ</th><th>ไม่มีโซลาร์</th><th>บิลจริง</th><th>ประหยัด</th>${ZE ? '' : '<th>ขายไฟ</th>'}<th>ค่าบริการ</th><th>สุทธิ</th><th>บาท/kWh</th></tr>
    ${M.cyc.map(c => `<tr class="${c.complete ? '' : 'partial'}"><td>บิล ${thm(c.label + '-01')}${c.complete ? '' : ' <span class="tag">คาด</span>'}<div class="mute" style="font-size:12px">${thd(c.start)}–${thd(c.end)}</div></td><td>${nf(c.noSolar.total)}</td><td>${nf(c.actual.total)}</td><td>${nf(c.saving)}</td>${ZE ? '' : `<td>${nf(c.income)}</td>`}<td>${nf(c.fee)}</td><td class="${cls(c.net)}">${sgn(c.net)}</td><td>${nf(c.effRate, 2)}</td></tr>`).join('')}
    </table></div><div class="mute">รอบที่ยังไม่ครบ/รอบเริ่มระบบ ขยายจากค่าเฉลี่ยรายวันเป็นทั้งรอบ</div></div>` : '';
  const bc = S.avgKind === 'cycle' ? C.billCheck(S.raw, M.rows) : [];
  const pea = g => { const b = bc.find(x => x.month === g.label); if (!b || b.amount == null) return '–'; const tg = { real: '', estimated: ' <span class="tag warn">ประเมิน</span>', faulty: ' <span class="tag bad">มิเตอร์เสีย</span>' }[b.type] || ''; return nf(b.amount, 2) + tg; };
  const costOf = g => S.avgKind === 'cycle' ? { a: g.cycle.toDate.actual.total, n: g.cycle.toDate.noSolar.total } : { a: g.cost, n: g.costNo };
  const actRows = G.map((g, i) => {
    const k = costOf(g), p = G[i - 1], pk = p ? costOf(p) : null, ch = pk && full(g) && full(p) && pk.a ? (k.a / pk.a - 1) * 100 : NaN;
    const pl = S.avgKind === 'cycle' && pea(g) !== '–' ? `<div class="mute" style="font-size:12px">บิล PEA ${pea(g).replace(' <span class="tag', '<br><span class="tag')}</div>` : '';
    return `<tr class="${full(g) ? '' : 'partial'}"><td>${lab(g)}${full(g) ? '' : ` <span class="tag">${g.n}/${g.days}</span>`}${rng(g)}${pl}</td><td>${nf(k.a, 2)}${Number.isFinite(ch) ? `<div class="mute ${cls(-ch)}" style="font-size:12px">${sgn(ch, 0)}%</div>` : ''}</td><td>${nf(k.n, 2)}</td><td class="good">${nf(k.n - k.a, 2)}</td></tr><tr class="${full(g) ? '' : 'partial'}"><td colspan="4" class="mute" style="font-size:12px;text-align:left;padding-top:0;white-space:normal;max-width:0">ผลิต <b>${nf(g.solarT, 1)}</b> · ใช้ไฟ <b>${nf(g.homeT, 1)}</b> · ซื้อ <b>${nf(g.impT, 1)}</b> kWh · ใช้โซลาร์แทน <b>${nf(g.selfPct, 0)}%</b></td></tr>`;
  }).join('');
  const actCard = `<div class="card"><h2>ค่าไฟตามจริง รวมทั้งช่วง (บาท)</h2>
    <div class="tbl"><table style="font-size:14px"><tr><th>ช่วง</th><th>มีโซลาร์</th><th>ไม่มีโซลาร์</th><th>ประหยัด</th></tr>${actRows}</table></div>
    <details style="margin-top:8px"><summary class="mute" style="cursor:pointer">วิธีคิดและข้อจำกัด</summary><div class="mute" style="margin-top:6px">${S.avgKind === 'cycle' ? 'คิดจากหน่วยที่ซื้อจริงถึงวันล่าสุดของรอบ ตามขั้นบันไดจริง รวมค่าบริการ Ft VAT ไม่ขยายเป็นทั้งรอบ · "บิล PEA" (บรรทัดเล็กใต้ชื่อรอบ) = ยอดบิลจริงจากแท็บ PEA_Bills ครอบคลุมวันก่อนเริ่มระบบ (ก่อน 27 ต.ค.) ที่แอปไม่มีข้อมูล จึงเทียบตรงกับคอลัมน์ซ้ายไม่ได้' : 'ปันค่าไฟรายวันตามขั้นบันไดสะสมของรอบบิลที่วันนั้นอยู่ + ปันค่าบริการเท่ากันทุกวัน แล้วรวมเป็น' + (S.avgKind === 'month' ? 'เดือนปฏิทิน' : 'สัปดาห์ (จันทร์–อาทิตย์)') + ' เดือน/สัปดาห์ที่คาบเกี่ยวสองรอบบิลจึงรวมสองอัตราสะสม ไม่ใช่ยอดบิลที่ PEA ออกจริง'} ${zeroExport() ? ' · ผลิต = หน่วยที่แผงผลิตจริงแต่ถูกจำกัดตามโหลดบ้าน (Zero Export) ไม่ใช่กำลังสูงสุดของแผง' : ''} · แถวสีจาง = ข้อมูลยังไม่ครบช่วง (n/วัน) ยอดน้อยกว่าความจริง เทียบกับช่วงอื่นตรงๆ ไม่ได้ · % ข้างยอดมีโซลาร์ = เทียบช่วงก่อนหน้าเมื่อครบทั้งคู่</div></details></div>
  <div class="card"><h2>ค่าไฟรวมต่อช่วง (บาท)</h2>${bars({ labels: G.map(lab), series: [{ name: 'ไม่มีโซลาร์', color: 'var(--mute)', values: G.map(g => costOf(g).n) }, { name: 'มีโซลาร์', color: 'var(--sun)', values: G.map(g => costOf(g).a) }], fmt: v => nf(v, 0) })}</div>`;
  const actCardHtml = actCard;
  return `<div class="seg">${kinds.map(([k, n]) => `<button class="chip" data-avg="${k}" aria-pressed="${S.avgKind === k}">${n}</button>`).join('')}</div>
  ${actCardHtml}
  <div class="card"><h2>ค่าเฉลี่ยต่อวัน</h2>
    <div class="tbl"><table><tr><th>ช่วง</th><th>ผลิต</th><th>ใช้ไฟ</th><th>ซื้อ</th><th>จากโซลาร์</th>${ZE ? '' : '<th>kWh/kWp</th>'}<th>ประหยัด ฿</th><th>สุทธิ ฿</th></tr>${rowsHtml}</table></div>
    <div class="mute">kWh/วัน · บาท/วัน · "จากโซลาร์" = (ใช้ไฟ − ซื้อ) ÷ ใช้ไฟ คิดจากผลรวม ไม่ใช่เฉลี่ยของ % · % ข้างค่าผลิต = เทียบช่วงก่อนหน้า (ช่วงที่ไม่ครบเทียบตรงไม่ได้)</div>
  </div>
  <div class="card"><h2>สุทธิต่อวัน (บาท)</h2>${bars({ labels: G.map(lab), series: [{ name: 'สุทธิ', color: v => v >= 0 ? 'var(--exp)' : 'var(--bad)', values: G.map(g => g.net) }], signed: true })}</div>
  ${cycTbl}`;
};

pageFns.daily = () => {
  const n = S.dayRange, v = n ? M.vals.slice(-n) : M.vals;
  const be = M.cur.breakEvenSolarPerDay, st = C.stats(v, be);
  const ma = v.map((_, i) => { const w = v.slice(Math.max(0, i - 6), i + 1); return C.mean(w.map(x => x.solar)); });
  return `<div class="seg">${[[30, '30 วัน'], [90, '90 วัน'], [0, 'ทั้งหมด']].map(([k, t]) => `<button class="chip" data-range="${k}" aria-pressed="${S.dayRange === k}">${t}</button>`).join('')}</div>
  <div class="card"><h2>แนวโน้มผลิตไฟ</h2>${lines({ labels: v.map(x => thd(x.date)), series: [{ name: 'ผลิต/วัน', color: 'var(--sun)', values: v.map(x => x.solar), w: 1.2 }, { name: 'เฉลี่ย 7 วัน', color: 'var(--ink)', values: ma }, { name: 'ใช้ไฟ/วัน', color: 'var(--home)', values: v.map(x => x.home), w: 1.2, dash: 1 }], ref: be, refLabel: 'จุดคุ้มทุน', fmt: x => nf(x, 0) })}</div>
  <div class="card"><h2>การกระจาย (kWh/วัน)</h2>
    <div class="kpis"><div class="kpi"><span>เฉลี่ย</span><b>${nf(st.mean, 2)}</b></div><div class="kpi"><span>มัธยฐาน</span><b>${nf(st.median, 2)}</b></div><div class="kpi"><span>P25 – P75</span><b>${nf(st.p25, 1)}–${nf(st.p75, 1)}</b></div><div class="kpi"><span>ถึงจุดคุ้มทุน</span><b>${st.daysAtBE ?? '–'}/${st.n}</b><span>วัน</span></div></div>
    <div class="row" style="margin-top:10px"><div class="mute">ดีสุด ${thdy(st.best.date)}: <b>${nf(st.best.solar, 2)}</b> kWh</div><div class="mute">แย่สุด ${thdy(st.worst.date)}: <b>${nf(st.worst.solar, 2)}</b> kWh</div></div>
  </div>
  <div class="card"><h2>ปฏิทินผลิตไฟ</h2>${heat(v, be)}</div>
  <div class="card"><h2>รายวัน</h2><div class="tbl"><table><tr><th>วัน</th><th>ผลิต</th><th>ใช้</th><th>ซื้อ</th><th>จากโซลาร์</th><th>สุทธิ ฿</th></tr>
  ${[...v].reverse().map(x => `<tr><td>${thd(x.date)}</td><td>${nf(x.solar, 2)}</td><td>${nf(x.home, 2)}</td><td>${nf(x.imp, 2)}</td><td>${nf((x.home - x.imp) / x.home * 100, 0)}%</td><td class="${cls(x.net)}">${sgn(x.net, 1)}</td></tr>`).join('')}</table></div></div>`;
};

pageFns.panels = () => {
  const pa = C.panelAnalysis(M.rows, S.raw.panels || []);
  const alerts = pa.panels.filter(p => p.alert);
  const invs = [...new Set(pa.panels.map(p => p.inv))];
  return `${zeBanner()}${alerts.length ? alerts.map(p => `<div class="alert bad">${esc(p.id)} (${esc(p.inv)} ${esc(p.ch)}) ต่ำกว่าค่าเฉลี่ยเกิน 15% ติดกัน ${p.maxRun} วัน ล่าสุด ${thd(p.alert)} — ควรเช็กเงา/สิ่งสกปรก/แจ้ง BlueRing</div>`).join('') : '<div class="alert good">ไม่มีแผงที่ต่ำผิดปกติติดกัน 3 วันขึ้นไป</div>'}
  <div class="card"><h2>ผลิตสะสมต่อแผง (kWh, ${pa.days} วัน)</h2>
  ${bars({ labels: pa.panels.map(p => p.id.replace('Panel ', 'P')), series: [{ name: 'kWh', color: (v, i) => ['#f59e0b', '#fbbf24'][Math.floor(i / 2) % 2], values: pa.panels.map(p => p.total) }], fmt: v => nf(v, 0) })}
  <div class="mute">สีสลับตามไมโครอินเวอร์เตอร์ (2 แผงต่อตัว)</div></div>
  <div class="card"><h2>เทียบค่าเฉลี่ยของวันเดียวกัน</h2>
  <div class="tbl"><table><tr><th>แผง</th><th>อินเวอร์เตอร์</th><th>เฉลี่ย Wh/วัน</th><th>เบี่ยงเฉลี่ย</th><th>ต่ำสุด</th><th>วันต่ำ >15%</th></tr>
  ${pa.panels.map(p => `<tr><td>${esc(p.id)}</td><td>${esc(p.inv.slice(-4))} ${esc(p.ch)}</td><td>${nf(p.avgWh)}</td><td class="${p.meanDev < -5 ? 'bad' : ''}">${sgn(p.meanDev, 1)}%</td><td>${sgn(p.minDev, 0)}%</td><td>${p.lowDays.length ? p.lowDays.map(d => thd(d.date)).join(', ') : '–'}</td></tr>`).join('')}
  </table></div><div class="mute">เทียบแต่ละแผงกับค่าเฉลี่ย 8 แผงของวันนั้น จึงตัดผลของวันเมฆมากออก · ไม่นับวันที่เฉลี่ยต่ำกว่า 100 Wh/แผง</div></div>
  <div class="card"><h2>ต่อไมโครอินเวอร์เตอร์</h2><div class="tbl"><table><tr><th>ตัว</th><th>รวม kWh</th><th>PV1</th><th>PV2</th></tr>
  ${invs.map(inv => { const ps = pa.panels.filter(p => p.inv === inv); return `<tr><td>${esc(inv)}</td><td>${nf(C.sum(ps.map(p => p.total)), 2)}</td>${ps.map(p => `<td>${nf(p.total, 2)}</td>`).join('')}</tr>`; }).join('')}
  </table></div></div>`;
};

pageFns.events = () => {
  const evs = C.configEvents(S.raw.config);
  const NAMES = { system_kwp: 'ขนาดระบบ (kWp)', service_fee_thb_month: 'ค่าบริการ', export_enabled: 'ขายไฟคืน', export_rate_thb_kwh: 'ราคาขายไฟ', battery_kwh: 'แบตเตอรี่ (kWh)' };
  const evHtml = evs.length ? evs.map(e => {
    const ba = C.beforeAfter(M.vals, e.date, 30);
    const line = (n, f, d) => `<tr><td>${n}</td><td>${ba.pre ? nf(f(ba.pre), d) : '–'}</td><td>${ba.post ? nf(f(ba.post), d) : '–'}</td></tr>`;
    return `<div class="card"><h2>${esc(NAMES[e.key] || e.key)}: ${esc(e.from)} → ${esc(e.to)} <span class="tag">${thdy(e.date)}</span></h2>
    ${!ba.sameSeason ? '<div class="alert">ช่วงก่อนกับหลังอยู่คนละฤดู ผลต่างส่วนหนึ่งมาจากแดด ไม่ใช่การเปลี่ยนระบบ</div>' : ''}
    <div class="tbl"><table><tr><th>30 วัน</th><th>ก่อน</th><th>หลัง</th></tr>
    ${line('ผลิต kWh/วัน', r => r.solar, 2)}${zeroExport() ? '' : line('kWh/kWp/วัน', r => r.yieldKwp, 2)}${line('ใช้ไฟ kWh/วัน', r => r.home, 1)}${line('ซื้อไฟ kWh/วัน', r => r.imp, 1)}${zeroExport() ? '' : line('ขายไฟ kWh/วัน', r => r.exp, 1)}${line('สุทธิ บาท/วัน', r => r.net, 1)}</table></div></div>`;
  }).join('') : '<div class="card"><h2>ยังไม่มีการเปลี่ยนระบบ</h2><div class="mute">เมื่อได้อนุมัติขายไฟ ติดแบต หรืออัปเกรด ให้เพิ่มแถวใน Config_History (key, effective_from, value) แล้วหน้านี้จะเทียบ 30 วันก่อน/หลังให้อัตโนมัติ</div></div>';
  // เทียบกับบิลก่อนติดโซลาร์
  const base = (S.raw.bills || []).filter(b => b.type === 'real' && b.amount != null && b.read < String(C.configAt(S.raw.config, 'solar_start', '9999-12-31', '9999')));
  const c = M.cur;
  const baseHtml = base.length ? `<div class="card"><h2>เทียบบิลก่อนติดโซลาร์</h2>
    <div class="tbl"><table><tr><th>บิล</th><th>หน่วย</th><th>บาท</th></tr>
    ${base.map(b => `<tr><td>${thm(b.month + '-01')}</td><td>${nf(b.imp)}</td><td>${nf(b.amount, 2)}</td></tr>`).join('')}
    <tr><td><b>รอบนี้ ถ้าไม่มีโซลาร์</b></td><td>${nf(c.noSolar.units)}</td><td>${nf(c.noSolar.total, 2)}</td></tr>
    <tr><td><b>รอบนี้ บิล${c.complete ? '' : 'คาด'}จริง</b></td><td>${nf(c.actual.units)}</td><td>${nf(c.actual.total, 2)}</td></tr></table></div>
    <div class="mute">บิลก่อนโซลาร์เป็นหน้าร้อน/ฝน แต่รอบนี้หน้าหนาว ใช้ดูว่าโหลดบ้านพอ ๆ กันไหม ไม่ใช่ตัวชี้ความคุ้ม · บิล ส.ค.–ต.ค. 69 มิเตอร์เสีย ไม่นำมาใช้</div></div>` : '';
  return evHtml + baseHtml;
};

pageFns.whatif = () => {
  const c = M.cur, r30 = C.rolling(M.vals, 30);
  const d = Object.assign({ basis: '30', exportOn: 0, exportPerDay: 3, exportRate: 2.2, upgrade: 0, addSolar: +(r30.solar * 0.5).toFixed(1), addSelfShare: 50, fee: c.fee, batteryKwh: 0, batteryEff: 90, surplusPerDay: 3 }, S.wi || {});
  const batOff = !hasExportData();
  const B = d.basis === 'cycle' ? { home: c.avg.home, solar: c.avg.solar, imp: c.avg.imp, exp: c.avg.exp } : { home: r30.home, solar: r30.solar, imp: r30.imp, exp: r30.exp };
  const now = C.scenario({ ...B, exportOn: c.proj.exp > 0, exportRate: c.expRate, fee: c.fee, days: 30 }, c.tariff);
  const sc = C.scenario({ ...B, exportOn: !!+d.exportOn, exportPerDay: +d.exportPerDay, exportRate: +d.exportRate, addSolar: +d.upgrade ? +d.addSolar : 0, addSelfShare: +d.addSelfShare / 100, batteryKwh: batOff ? 0 : +d.batteryKwh, batteryEff: +d.batteryEff / 100, surplusPerDay: +d.surplusPerDay, fee: +d.fee, days: 30 }, c.tariff);
  const inp = (k, label, step = 'any', hint = '') => `<div><label for="wi-${k}">${label}</label><input id="wi-${k}" data-wi="${k}" type="number" inputmode="decimal" step="${step}" value="${esc(d[k])}">${hint ? `<div class="mute">${hint}</div>` : ''}</div>`;
  const row = (n, a, b, dd = 0, good) => `<tr><td>${n}</td><td>${nf(a, dd)}</td><td>${nf(b, dd)}</td><td class="${good === undefined ? '' : cls(good ? b - a : a - b)}">${sgn(b - a, dd)}</td></tr>`;
  return `${zeBanner()}<div class="alert">เป็นการประมาณจากค่าเฉลี่ยรายวัน + สมมติฐานที่กรอก ไม่ใช่ข้อมูลวัด · คิดค่าไฟขั้นบันไดตามอัตราของรอบปัจจุบัน เดือนละ 30 วัน</div>
  <div class="card"><h2>สมมติฐาน</h2>
    <label for="wi-basis">ฐานค่าเฉลี่ย</label><select id="wi-basis" data-wi="basis"><option value="30" ${d.basis === '30' ? 'selected' : ''}>30 วันล่าสุด</option><option value="cycle" ${d.basis === 'cycle' ? 'selected' : ''}>รอบบิลปัจจุบัน</option></select>
    <div class="mute">ฐาน: ใช้ไฟ ${nf(B.home, 1)} · ผลิต ${nf(B.solar, 1)} · ซื้อ ${nf(B.imp, 1)} kWh/วัน</div>
    <h3>ขายไฟคืน PEA</h3>
    <div class="row"><div><label for="wi-exportOn">สถานะ</label><select id="wi-exportOn" data-wi="exportOn"><option value="1" ${+d.exportOn ? 'selected' : ''}>ขายได้</option><option value="0" ${+d.exportOn ? '' : 'selected'}>Zero Export</option></select></div>
    ${inp('exportPerDay', 'ไฟส่งออก kWh/วัน', '0.1', 'ตอนนี้ไม่รู้ค่าจริง เพราะ Zero Export ตัดทิ้ง')}${inp('exportRate', 'ราคาขาย บาท/kWh', '0.01')}</div>
    <h3>อัปเกรดระบบ</h3>
    <div class="row"><div><label for="wi-upgrade">เพิ่มแผง</label><select id="wi-upgrade" data-wi="upgrade"><option value="0" ${+d.upgrade ? '' : 'selected'}>ไม่</option><option value="1" ${+d.upgrade ? 'selected' : ''}>เพิ่ม (เช่น 6 kW)</option></select></div>
    ${inp('addSolar', 'ผลิตเพิ่ม kWh/วัน', '0.1', 'สมมติฐาน ยังไม่ยืนยัน: อิงยอดผลิตช่วง Zero Export ซึ่งถูกจำกัด')}${inp('addSelfShare', 'ส่วนที่ใช้เองได้ %', '5', 'ที่เหลือส่งออก (ถ้าขายได้) หรือถูกตัดทิ้ง')}</div>
    ${inp('fee', 'ค่าบริการ บาท/เดือน', '1', 'ปัจจุบัน 1,399 · แพ็กเกจ 6 kW 1,990')}
    ${batOff ? '<h3>แบตเตอรี่</h3><div class="alert bad">ปิดไว้: ช่วง Zero Export ไม่มีข้อมูลไฟส่วนเกินที่วัดได้ ใช้เลือกขนาดแบตไม่ได้ จะเปิดเมื่อมีข้อมูลส่งออกจริงหลังได้อนุมัติขายไฟ</div>' : `    <h3>แบตเตอรี่</h3>
    <div class="row">${inp('batteryKwh', 'ความจุใช้งานได้ kWh', '0.5')}${inp('batteryEff', 'ประสิทธิภาพไป-กลับ %', '1')}${+d.exportOn ? '' : inp('surplusPerDay', 'ไฟส่วนเกินที่ชาร์จได้ kWh/วัน', '0.1', 'กรณี Zero Export')}</div>
    <div class="mute">แบตชาร์จจากไฟส่วนเกินที่จะส่งออก แล้วจ่ายแทนไฟที่ซื้อ ต่อวันไม่เกินความจุ — เป็นเพดานบน เพราะไม่มีข้อมูลรายชั่วโมง</div>
`}
  </div>
  <div class="card"><h2>ผลต่อเดือน (30 วัน)</h2><div class="tbl"><table><tr><th></th><th>ตอนนี้</th><th>ฉากทัศน์</th><th>ต่าง</th></tr>
    ${row('ซื้อไฟ kWh/วัน', now.imp, sc.imp, 1, false)}${row('ขายไฟ kWh/วัน', now.exp, sc.exp, 1, true)}${row('แบตจ่าย kWh/วัน', now.shift, sc.shift, 1, true)}${row('ไฟถูกตัดทิ้ง kWh/วัน', now.wasted, sc.wasted, 1, false)}
    ${row('บิล PEA', now.bill, sc.bill, 0, false)}${row('ประหยัดค่าไฟ', now.saving, sc.saving, 0, true)}${row('รายได้ขายไฟ', now.income, sc.income, 0, true)}${row('ค่าบริการ', now.fee, sc.fee, 0, false)}
    <tr><td><b>สุทธิ/เดือน</b></td><td class="${cls(now.net)}"><b>${sgn(now.net)}</b></td><td class="${cls(sc.net)}"><b>${sgn(sc.net)}</b></td><td class="${cls(sc.net - now.net)}"><b>${sgn(sc.net - now.net)}</b></td></tr></table></div>
    <div class="mute">ไม่รวมค่าซื้อแบตเตอรี่/เงินอุดหนุน ให้นำผลต่าง/เดือนไปเทียบกับราคาแบตเอง</div>
    <button id="wi-reset" style="margin-top:10px">คืนค่าเริ่มต้น</button></div>`;
};

pageFns.bills = () => {
  const bc = C.billCheck(S.raw, M.rows);
  const T = { real: '<span class="tag good">อ่านจริง</span>', estimated: '<span class="tag warn">ประเมิน</span>', faulty: '<span class="tag bad">มิเตอร์เสีย</span>' };
  const t = M.cur.tariff;
  return `${threeCard(M.cur)}<div class="card"><h2>บิล PEA</h2><div class="tbl"><table><tr><th>บิล</th><th>จดหน่วย</th><th>หน่วยซื้อ</th><th>ยอดบิล</th><th>เครื่องคิดเลข</th><th>แอปซื้อ (kWh)</th><th>สถานะ</th></tr>
    ${[...bc].reverse().map(b => `<tr><td>${thm(b.month + '-01')}</td><td>${thd(b.read)}</td><td>${nf(b.imp)}</td><td>${b.amount != null ? nf(b.amount, 2) : '–'}</td><td>${b.calc ? nf(b.calc.total, 2) + (b.calcDiff != null ? (Math.abs(b.calcDiff) < 0.05 ? ' <span class="good">✓</span>' : ` <span class="bad">${sgn(b.calcDiff, 2)}</span>`) : '') : '–'}</td><td>${b.appImp != null ? nf(b.appImp, 0) + ` <span class="mute">(${b.covered}/${b.days} วัน)</span>` + (b.appDiffPct != null ? ` <span class="${Math.abs(b.appDiffPct) > 5 ? 'bad' : 'good'}">${sgn(b.appDiffPct, 1)}%</span>` : '') : '–'}</td><td>${T[b.type] || esc(b.type)}</td></tr>`).join('')}
  </table></div>
  <div class="mute">"เครื่องคิดเลข" = ค่าไฟที่แอปนี้คำนวณจากหน่วยในบิล ✓ = ตรงกับบิลจริง (ใช้ยืนยันว่าตั้งอัตราถูก) · "แอปซื้อ" = ผลรวม Net Grid จาก BlueRing ในช่วงเดียวกัน เทียบได้เมื่อครบทุกวันและบิลอ่านจากมิเตอร์จริง</div>
  <div class="mute">เพิ่มบิลใหม่ที่แท็บ PEA_Bills (bill_month, read_date, import_units, export_units, amount_thb, export_income_thb, reading_type: real/estimated/faulty)</div></div>
  <div class="card"><h2>อัตราค่าไฟที่ใช้อยู่ (รอบปัจจุบัน)</h2><div class="tbl"><table><tr><th>ขั้น</th><th>บาท/หน่วย</th><th>รวม Ft+VAT</th></tr>
    ${t.tiers.map(x => `<tr><td>${x.lo}–${x.hi ?? 'ขึ้นไป'}</td><td>${nf(x.rate, 4)}</td><td>${nf((x.rate + t.ft) * (1 + t.vat), 2)}</td></tr>`).join('')}</table></div>
    <div class="mute">ค่าบริการ ${nf(t.service, 2)} บาท/เดือน · Ft ${nf(t.ft, 4)} (ตั้งแต่ ${thdy(t.ftFrom)}) · VAT ${nf(t.vat * 100)}% · หน่วยถัดไปของรอบนี้ ≈ ${nf(C.marginalRate(M.cur.actual.units, t), 2)} บาท</div>
    <details><summary>รายละเอียดบิลคาดการณ์รอบนี้</summary>${billDetail(M.cur.actual, 'บิลจริง (คาด)')}${billDetail(M.cur.noSolar, 'ถ้าไม่มีโซลาร์')}</details></div>`;
};
const billDetail = (b, title) => `<h3>${title}</h3><div class="tbl"><table>${b.lines.map(l => `<tr><td>หน่วยที่ ${l.lo}–${Math.min(l.hi ?? Infinity, l.lo + l.units - 1)} (${l.units})</td><td>${nf(l.rate, 4)}</td><td>${nf(l.amount, 2)}</td></tr>`).join('')}
  <tr><td>ค่าบริการ</td><td></td><td>${nf(b.service, 2)}</td></tr><tr><td>Ft</td><td></td><td>${nf(b.ft, 2)}</td></tr><tr><td>VAT</td><td></td><td>${nf(b.vat, 2)}</td></tr><tr><td><b>รวม</b></td><td></td><td><b>${nf(b.total, 2)}</b></td></tr></table></div>`;

pageFns.quality = () => {
  const q = M.q;
  return statusCard() + `<div class="card"><h2>วันที่ตัวเลขไม่สอดคล้อง</h2>${q.issues.length ? `<div class="tbl"><table><tr><th>วัน</th><th>เรื่อง</th></tr>${[...q.issues].reverse().map(i => `<tr><td>${thd(i.date)}</td><td style="text-align:left;white-space:normal">${i.why.map(esc).join(' · ')}</td></tr>`).join('')}</table></div>` : '<div class="good">ไม่พบ</div>'}
  <div class="mute">แอปใช้ "Solar Produced" จากกราฟเป็นค่าหลัก ถ้าหน้า Array ต่างมาก อาจเก็บกราฟไม่ครบวัน/เก็บก่อนแดดหมด</div></div>`;
};

pageFns.settings = () => `<div class="card"><h2>เชื่อมต่อ</h2>
  <label for="url">ลิงก์ Web app (ลงท้าย /exec)</label><input id="url" value="${esc(S.cfg.url)}" autocomplete="off" spellcheck="false">
  <label for="key">รหัส APP_KEY</label><input id="key" type="password" value="${esc(S.cfg.key)}" autocomplete="off">
  <button class="primary" id="save">บันทึกและโหลดข้อมูล</button>
  ${S.cfg.key && S.cfg.key.length < 20 ? '<div class="alert" style="margin-top:8px">รหัสสั้นกว่า 20 ตัว — แนะนำให้เปลี่ยนใน Script properties เป็นรหัสสุ่มยาว 20 ตัวขึ้นไป</div>' : ''}
  <div class="mute" style="margin-top:8px">ลิงก์และรหัสเก็บไว้ในเครื่องนี้เท่านั้น</div></div>
  <div class="card"><h2>ธีม</h2><div class="seg">${[['light', 'สว่าง'], ['dark', 'มืด'], ['auto', 'ตามเครื่อง']].map(([k, n]) => `<button class="chip" data-theme="${k}" aria-pressed="${(store.get('theme') || 'auto') === k}">${n}</button>`).join('')}</div></div>
  <div class="card"><h2>เวอร์ชัน ${VERSION}</h2><button id="upd">ตรวจอัปเดตหน้าเว็บ</button>
  ${S.raw ? `<div class="mute" style="margin-top:8px">ข้อมูลจากเซิร์ฟเวอร์เมื่อ ${esc(new Date(S.raw.generated).toLocaleString('th-TH'))}</div>` : ''}</div>`;

// ---------- โครงหน้า ----------
function setupProblem() {
  const r = S.raw || {};
  const miss = [['tariff', 'Tariff_History'], ['config', 'Config_History']].filter(([k]) => !(r[k] && r[k].length)).map(x => x[1]);
  return miss.length ? `ไม่พบข้อมูลในแท็บ ${miss.join(', ')} — ตรวจว่ามีข้อมูล และว่า Apps Script เป็นโค้ดเวอร์ชันล่าสุด (Deploy > Manage deployments > Edit > New version)` : '';
}
function render() {
  const moreActive = !MAIN.includes(S.page), moreOpen = moreActive || S.more;
  const chip = ([k, n]) => `<button class="chip" data-page="${k}" aria-pressed="${S.page === k}">${n}</button>`;
  $('#nav').innerHTML = `<div class="navrow">${PAGES.filter(p => MAIN.includes(p[0])).map(chip).join('')}<button class="chip" data-more="1" aria-pressed="${moreActive}" aria-expanded="${moreOpen}">เพิ่มเติม ${moreOpen ? '▴' : '▾'}</button></div>${moreOpen ? `<div class="navrow">${PAGES.filter(p => !MAIN.includes(p[0])).map(chip).join('')}</div>` : ''}`;
  let html;
  if (S.page === 'settings') html = pageFns.settings();
  else if (!S.cfg.url || !S.cfg.key) { S.page = 'settings'; return render(); }
  else if (!M) html = '<div class="card">ยังไม่มีข้อมูล — กดรีเฟรช</div>';
  else if (setupProblem()) html = `<div class="alert bad">${setupProblem()}</div>`;
  else {
    try { html = pageFns[S.page](); } catch (e) { console.error(e); html = `<div class="alert bad">แสดงหน้านี้ไม่ได้: ${esc(e.message)}</div>`; }
  }
  const foot = S.page !== 'settings' && M ? `<div class="foot"><span class="mute">ข้อมูลถึง ${thdy(M.q.last)} · v${VERSION}</span><button id="refresh">รีเฟรช</button></div>` : '';
  $('#app').innerHTML = foot + html;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.more) { S.more = !S.more && MAIN.includes(S.page); render(); }
  else if (b.dataset.page) { S.page = b.dataset.page; if (MAIN.includes(S.page)) S.more = false; store.set('page', S.page); render(); scrollTo(0, 0); }
  else if (b.dataset.avg) { S.avgKind = b.dataset.avg; store.set('avgKind', S.avgKind); render(); }
  else if (b.dataset.range) { S.dayRange = +b.dataset.range; render(); }
  else if (b.dataset.theme) { store.set('theme', b.dataset.theme); document.documentElement.dataset.theme = b.dataset.theme; render(); }
  else if (b.id === 'refresh') { b.disabled = true; b.textContent = 'กำลังโหลด…'; await load(); }
  else if (b.id === 'save') {
    S.cfg = { url: $('#url').value.trim(), key: $('#key').value.trim() };
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(S.cfg.url)) return toast('ลิงก์ต้องเป็นของ script.google.com');
    store.set('cfg', S.cfg); b.disabled = true; b.textContent = 'กำลังโหลด…';
    await load(); if (M) { S.page = 'home'; store.set('page', 'home'); render(); } else { b.disabled = false; b.textContent = 'บันทึกและโหลดข้อมูล'; }
  }
  else if (b.id === 'wi-reset') { S.wi = null; store.set('whatif', null); render(); }
  else if (b.id === 'upd') {
    try {
      const page = await (await fetch('index.html?t=' + Date.now(), { cache: 'no-store' })).text();
      const next = (page.match(/app\.js\?v=(\w+)/) || [])[1];
      if (!next || next === VERSION) return toast('เป็นเวอร์ชันล่าสุดแล้ว');
      await Promise.all(['./', 'index.html', 'app.js?v=' + next, 'calc.js?v=' + next].map(u => fetch(u, { cache: 'reload' })));
      location.reload();
    } catch { toast('ตรวจอัปเดตไม่ได้'); }
  }
});
document.addEventListener('change', e => {
  const k = e.target.dataset && e.target.dataset.wi; if (!k) return;
  S.wi = Object.assign({}, S.wi || {}, { [k]: e.target.value }); store.set('whatif', S.wi);
  const id = e.target.id; render(); const el = document.getElementById(id); if (el) el.focus({ preventScroll: true });
});

compute(); render();
load(true);
})();
