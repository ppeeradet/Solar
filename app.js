(() => {
'use strict';
const VERSION = '25';
const C = window.SolarCalc;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n, d = 0) => Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
const sgn = (n, d = 0) => Number.isFinite(n) ? (n > 0 ? '+' : n < 0 ? '−' : '') + nf(Math.abs(n), d) : '–';
const cls = n => n >= 0 ? 'good' : 'bad';
// ระบายสีช่อง: hg เขียว=ดี, hw เหลือง=กลาง/เฝ้าดู, hb แดง=ควรดู (สีเป็นตัวช่วยอ่าน ตัวเลขยังอยู่ครบ)
const selfC = p => !Number.isFinite(p) ? '' : (p = Math.round(p)) >= 50 ? 'hg' : p >= 35 ? 'hw' : 'hb';   // % ใช้โซลาร์แทน: ≥50 / 35–49 / <35
const qC = (v, lo, hi, goodHigh) => v >= hi ? (goodHigh ? 'hg' : 'hb') : v <= lo ? (goodHigh ? 'hb' : 'hg') : '';  // เทียบ P25/P75 ของช่วงที่เลือก
const devC = d => d < -5 ? 'hb' : d < -2 ? 'hw' : '';
const subRow = (n, html, partial) => `<tr class="${partial ? 'partial' : ''}"><td colspan="${n}" class="mute subr">${html}</td></tr>`;
const legend = items => `<details class="legend"><summary>สีหมายถึงอะไร</summary><div class="mute">${items.map(([k, t]) => `<div><span class="sw ${k}"></span>${t}</div>`).join('')}<div style="margin-top:6px">สีเป็นตัวช่วยอ่านเท่านั้น ตัวเลขในช่องคือค่าจริง</div></div></details>`;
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

const PAGES = [['home', 'ความคุ้มค่า'], ['avg', 'สรุปรายช่วง'], ['daily', 'รายวัน'], ['bills', 'บิล PEA'], ['panels', 'แผง'], ['events', 'ก่อน/หลัง'], ['whatif', 'ฉากทัศน์'], ['dell', 'การใช้ไฟ'], ['quality', 'ข้อมูล'], ['settings', '⚙︎']];
const MAIN = ['home', 'avg', 'daily', 'bills']; // แถวบนของเมนู ที่เหลืออยู่แถวล่าง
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
const hasExportData = () => M.rows.some(r => r.expPhys > 0);
function dellStatus() {
  if (!S.raw.dellInterval) return '<div class="alert">ยังไม่มีข้อมูล Dell: Apps Script ยังเป็นรุ่นเก่า ต้อง Deploy เวอร์ชันใหม่</div>';
  const at = C.lastRead(S.raw.dellInterval), age = C.staleMinutes(at, Date.now());
  if (at == null) return '<div class="alert bad">Dell_Interval ยังไม่มีข้อมูล</div>';
  const stale = age > 30;
  return `<div class="mute" style="margin:0 4px 10px">Dell อ่านล่าสุด <b class="${stale ? 'bad' : 'good'}">${thd(at.slice(0, 10))} ${at.slice(11, 16)} น. (${stale ? 'เก่ากว่า 30 นาที' : 'ปกติ'})</b></div>`;
}
const exportNote = () => zeroExport() && M.rows.concat([]).some(r => r.date >= C.addDays(M.today, -3) && r.grid < -0.3)
  ? '<div class="alert bad">ข้อมูลช่วง 3 วันล่าสุดมีไฟไหลออกสุทธิ แต่ Config_History ยังตั้ง export_enabled = 0 (ยังไม่นับรายได้ขายไฟ) — ตรวจว่า Zero Export ยังเปิดอยู่หรือไม่</div>' : '';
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
    [!q.diff || q.diff.over3 ? 'warn' : 'ok', 'ส่วนต่าง Home vs Array', q.diff ? `มัธยฐาน ${nf(q.diff.median, 1)}% · สูงสุด ${nf(q.diff.max, 1)}% · เกิน 3%: ${q.diff.over3}/${q.diff.n} วัน` : '–'],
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
  ${dellStatus()}
  ${zeBanner()}
  ${exportNote()}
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
    <div class="mute">มัธยฐานรายวันรอบนี้ ${nf(C.median(c.rows.map(r => r.solar)), 2)} kWh (ค่าเฉลี่ยใช้เทียบจุดคุ้มทุนเพราะคุ้มทุนคิดจากยอดรวมรอบ)</div><div class="mute">${c.avg.solar >= be ? 'เกินจุดคุ้มทุน ' + nf(c.avg.solar - be, 2) : 'ต่ำกว่าจุดคุ้มทุน ' + nf(be - c.avg.solar, 2)} kWh/วัน · ใช้ไฟบ้าน ${nf(c.avg.home, 1)} kWh/วัน${zeroExport() ? ' · ตัวเลขนี้ถูกจำกัดตามโหลดบ้าน (Zero Export) ไม่ใช่ประสิทธิภาพแผง' : ' · ผลิต ' + nf(c.avg.solar / c.kwp, 2) + ' kWh/kWp/วัน'}</div>`}
  </div>
  <div class="card">
    <h2>ค่ากลางล่าสุด</h2>
    <div class="tbl"><table><tr><th></th><th>7 วัน</th><th>30 วัน</th>${prev ? '<th>รอบก่อน</th>' : ''}</tr>
    ${[['ผลิต (มธ.) kWh/วัน', r => r.solarMed, 2], ['ใช้ไฟ (มธ.) kWh/วัน', r => r.homeMed, 2], ['ซื้อไฟ (มธ.) kWh/วัน', r => r.impMed, 2], ['ใช้ไฟจากโซลาร์ %', r => r.selfPct, 0], ['ประหยัด (เฉลี่ย) บาท/วัน', r => r.saving, 1], ['สุทธิ (เฉลี่ย) บาท/วัน', r => r.net, 1]].map(([n, f, d]) =>
      `<tr><td>${n}</td><td>${nf(f(r7), d)}</td><td>${nf(f(r30), d)}</td>${prev ? `<td>${nf(f(prevSum(prev)), d)}</td>` : ''}</tr>`).join('')}
    </table></div>
    <div class="mute">มธ. = มัธยฐานรายวัน (ทนวันฝนและวันที่ระบบผิดปกติ) · ส่วนบาท/วัน และ % ใช้ผลรวม/เฉลี่ย เพราะต้องคูณเป็นยอดรวมรอบ${r30.n < 30 ? ` · 30 วันมีข้อมูล ${r30.n} วัน` : ''}</div>
  </div>
`;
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
    const p = G[i - 1], ch = p ? (g.solarMed / p.solarMed - 1) * 100 : NaN;
    return `<tr class="${full(g) ? '' : 'partial'}"><td>${lab(g)}${full(g) ? '' : ` <span class="tag">${g.n}/${g.days}</span>`}${rng(g)}</td><td class="${selfC(g.selfPct)}">${nf(g.selfPct, 0)}%</td><td>${nf(g.saving, 1)}</td><td class="${cls(g.net)}">${sgn(g.net, 1)}</td></tr>`
      + subRow(4, `ผลิต <b>${nf(g.solarMed, 2)}</b>${Number.isFinite(ch) ? ` <span class="${cls(ch)}">${sgn(ch)}%</span>` : ''} · ใช้ไฟ <b>${nf(g.homeMed, 1)}</b> · ซื้อ <b>${nf(g.impMed, 1)}</b>${ZE ? '' : ` · kWh/kWp <b>${nf(g.yieldMed, 2)}</b>`} <span style="white-space:nowrap">(มธ. kWh/วัน)</span>`, !full(g));
  }).join('');
  const cycTbl = S.avgKind === 'cycle' ? `<div class="card"><h2>รายรอบบิล (ตามค่าไฟขั้นบันไดจริง)</h2><div class="tbl"><table class="cp">
    <tr><th>รอบ</th><th>บิลจริง</th><th>ประหยัด</th><th>สุทธิ</th></tr>
    ${M.cyc.map(c => `<tr class="${c.complete ? '' : 'partial'}"><td>บิล ${thm(c.label + '-01')}${c.complete ? '' : ' <span class="tag">คาด</span>'}<div class="mute" style="font-size:12px">${thd(c.start)}–${thd(c.end)}</div></td><td>${nf(c.actual.total)}</td><td>${nf(c.saving)}</td><td class="${cls(c.net)}">${sgn(c.net)}</td></tr>`
      + subRow(4, `ไม่มีโซลาร์ <b>${nf(c.noSolar.total)}</b>${ZE ? '' : ` · ขายไฟ <b>${nf(c.income)}</b>`} · ค่าบริการ <b>${nf(c.fee)}</b> · ได้ <b>${nf(c.effRate, 2)}</b> บาท/kWh โซลาร์`, !c.complete)).join('')}
    </table></div><div class="mute">รอบที่ยังไม่ครบ/รอบเริ่มระบบ ขยายจากค่าเฉลี่ยรายวันเป็นทั้งรอบ</div></div>` : '';
  const bc = S.avgKind === 'cycle' ? C.billCheck(S.raw, M.rows) : [];
  const pea = g => { const b = bc.find(x => x.month === g.label); if (!b || b.amount == null) return '–'; const tg = { real: '', estimated: ' <span class="tag warn">ประเมิน</span>', faulty: ' <span class="tag bad">มิเตอร์เสีย</span>' }[b.type] || ''; return nf(b.amount, 2) + tg; };
  const costOf = g => S.avgKind === 'cycle' ? { a: g.cycle.toDate.actual.total, n: g.cycle.toDate.noSolar.total } : { a: g.cost, n: g.costNo };
  const actRows = G.map((g, i) => {
    const k = costOf(g), p = G[i - 1], pk = p ? costOf(p) : null, ch = pk && full(g) && full(p) && pk.a ? (k.a / pk.a - 1) * 100 : NaN;
    const pl = S.avgKind === 'cycle' && pea(g) !== '–' ? `<div class="mute" style="font-size:12px">บิล PEA ${pea(g).replace(' <span class="tag', '<br><span class="tag')}</div>` : '';
    return `<tr class="${full(g) ? '' : 'partial'}"><td>${lab(g)}${full(g) ? '' : ` <span class="tag">${g.n}/${g.days}</span>`}${rng(g)}${pl}</td><td>${nf(k.a, 2)}${Number.isFinite(ch) ? `<div class="mute ${cls(-ch)}" style="font-size:12px">${sgn(ch, 0)}%</div>` : ''}</td><td>${nf(k.n, 2)}</td><td class="good">${nf(k.n - k.a, 2)}</td></tr><tr class="${full(g) ? '' : 'partial'}"><td colspan="4" class="mute subr">ผลิต <b>${nf(g.solarT, 1)}</b> · ใช้ไฟ <b>${nf(g.homeT, 1)}</b> · ซื้อ <b>${nf(g.impT, 1)}</b> kWh · ใช้โซลาร์แทน <b>${nf(g.selfPct, 0)}%</b></td></tr>`;
  }).join('');
  const actCard = `<div class="card"><h2>ค่าไฟตามจริง รวมทั้งช่วง (บาท)</h2>
    <div class="tbl"><table class="cp"><tr><th>ช่วง</th><th>มีโซลาร์</th><th>ไม่มีโซลาร์</th><th>ประหยัด</th></tr>${actRows}</table></div>
    <details style="margin-top:8px"><summary class="mute" style="cursor:pointer">วิธีคิดและข้อจำกัด</summary><div class="mute" style="margin-top:6px">${S.avgKind === 'cycle' ? 'คิดจากหน่วยที่ซื้อจริงถึงวันล่าสุดของรอบ ตามขั้นบันไดจริง รวมค่าบริการ Ft VAT ไม่ขยายเป็นทั้งรอบ · "บิล PEA" (บรรทัดเล็กใต้ชื่อรอบ) = ยอดบิลจริงจากแท็บ PEA_Bills ครอบคลุมวันก่อนเริ่มระบบ (ก่อน 27 ต.ค.) ที่แอปไม่มีข้อมูล จึงเทียบตรงกับคอลัมน์ซ้ายไม่ได้' : 'ปันค่าไฟรายวันตามขั้นบันไดสะสมของรอบบิลที่วันนั้นอยู่ + ปันค่าบริการเท่ากันทุกวัน แล้วรวมเป็น' + (S.avgKind === 'month' ? 'เดือนปฏิทิน' : 'สัปดาห์ (จันทร์–อาทิตย์)') + ' เดือน/สัปดาห์ที่คาบเกี่ยวสองรอบบิลจึงรวมสองอัตราสะสม ไม่ใช่ยอดบิลที่ PEA ออกจริง'} ${zeroExport() ? ' · ผลิต = หน่วยที่แผงผลิตจริงแต่ถูกจำกัดตามโหลดบ้าน (Zero Export) ไม่ใช่กำลังสูงสุดของแผง' : ''} · แถวสีจาง = ข้อมูลยังไม่ครบช่วง (n/วัน) ยอดน้อยกว่าความจริง เทียบกับช่วงอื่นตรงๆ ไม่ได้ · % ข้างยอดมีโซลาร์ = เทียบช่วงก่อนหน้าเมื่อครบทั้งคู่</div></details></div>`;
  const actCardHtml = actCard;
  return `<div class="seg">${kinds.map(([k, n]) => `<button class="chip" data-avg="${k}" aria-pressed="${S.avgKind === k}">${n}</button>`).join('')}</div>
  ${actCardHtml}
  <div class="card"><h2>ค่ากลางต่อวัน</h2>
    <div class="tbl"><table class="cp"><tr><th>ช่วง</th><th>จากโซลาร์</th><th>ประหยัด ฿</th><th>สุทธิ ฿</th></tr>${rowsHtml}</table></div>
    ${legend([['hg', 'จากโซลาร์ 50% ขึ้นไป: โซลาร์ช่วยครึ่งหนึ่งหรือมากกว่า'], ['hw', 'จากโซลาร์ 35–49%'], ['hb', 'จากโซลาร์ต่ำกว่า 35%: ซื้อไฟจาก PEA เป็นหลัก']])}
    <div class="mute">ประหยัด/สุทธิ = บาท/วัน (เฉลี่ย) · บรรทัดเล็ก = kWh/วัน (มธ. = มัธยฐาน ไม่ถูกดึงด้วยวันฝนหรือวันผิดปกติ) · "จากโซลาร์" = (ใช้ไฟ − ซื้อ) ÷ ใช้ไฟ คิดจากผลรวม ไม่ใช่เฉลี่ยของ % · % ข้างค่าผลิต = มัธยฐานเทียบช่วงก่อนหน้า (ช่วงที่ไม่ครบเทียบตรงไม่ได้)</div>
  </div>
  ${cycTbl}`;
};

pageFns.daily = () => {
  const n = S.dayRange, v = n ? M.vals.slice(-n) : M.vals;
  const be = M.cur.breakEvenSolarPerDay, st = C.stats(v, be);
  const ma = v.map((_, i) => { const w = v.slice(Math.max(0, i - 6), i + 1); return C.median(w.map(x => x.solar)); });
  const iq = [C.quant(v.map(x => x.imp), .25), C.quant(v.map(x => x.imp), .75)];
  return `<div class="seg">${[[30, '30 วัน'], [90, '90 วัน'], [0, 'ทั้งหมด']].map(([k, t]) => `<button class="chip" data-range="${k}" aria-pressed="${S.dayRange === k}">${t}</button>`).join('')}</div>
  <div class="card"><h2>การกระจาย (kWh/วัน)</h2>
    <div class="kpis"><div class="kpi"><span>มัธยฐาน</span><b>${nf(st.median, 2)}</b></div><div class="kpi"><span>P25 – P75</span><b>${nf(st.p25, 1)}–${nf(st.p75, 1)}</b></div><div class="kpi"><span>เฉลี่ย</span><b>${nf(st.mean, 2)}</b></div><div class="kpi"><span>ถึงจุดคุ้มทุน</span><b>${st.daysAtBE ?? '–'}/${st.n}</b><span>วัน</span></div></div>
    ${st.small ? `<div class="alert" style="margin-top:10px">มีข้อมูลแค่ ${st.n} วัน (น้อยกว่า 15) มัธยฐานและ P25–P75 ยังไม่นิ่ง</div>` : ''}<div class="row" style="margin-top:10px"><div class="mute">สูงสุด ${thdy(st.max.date)}: <b>${nf(st.max.solar, 2)}</b> kWh</div><div class="mute">ต่ำสุด ${thdy(st.min.date)}: <b>${nf(st.min.solar, 2)}</b> kWh</div></div><div class="mute">สูงสุด/ต่ำสุดเป็นค่าวันเดียว ไวต่อฝนและเหตุผิดปกติ${zeroExport() ? ' และช่วง Zero Export ถูกจำกัดตามโหลดบ้าน ไม่ใช่ศักยภาพของแผง' : ''} ใช้ดูขอบเขตเท่านั้น</div>
  </div>
  <div class="card"><h2>รายวัน</h2><div class="tbl"><table class="cp"><tr><th>วัน</th><th>ผลิต</th><th>ใช้</th><th>ซื้อ</th><th>จากโซลาร์</th><th>สุทธิ ฿</th><th>มธ. 7 วัน</th></tr>
  ${v.map((x, i) => ({ x, m: ma[i] })).reverse().map(({ x, m }) => `<tr><td>${thd(x.date)}</td><td class="${qC(x.solar, st.p25, st.p75, true)}">${nf(x.solar, 2)}</td><td>${nf(x.home, 2)}</td><td class="${qC(x.imp, iq[0], iq[1], false)}">${nf(x.imp, 2)}${x.impSrc === 'dell' ? '†' : x.dell && !x.dell.full ? '*' : ''}</td><td class="${selfC((x.home - x.imp) / x.home * 100)}">${nf((x.home - x.imp) / x.home * 100, 0)}%</td><td class="${cls(x.net)}">${sgn(x.net, 1)}</td><td>${nf(m, 2)}</td></tr>`).join('')}</table></div>
  ${legend([['hg', 'ผลิต: กลุ่มสูงสุด 25% ของช่วงที่เลือก (≥ P75) · ซื้อ: กลุ่มต่ำสุด 25% (ซื้อน้อย = ดี) · จากโซลาร์ ≥ 50%'], ['hw', 'จากโซลาร์ 35–49%'], ['hb', 'ผลิต: กลุ่มต่ำสุด 25% (≤ P25) · ซื้อ: กลุ่มสูงสุด 25% · จากโซลาร์ < 35%']])}
  <div class="mute">ซื้อ: † = ประมาณจากค่า Dell ทุก 15 นาที (ครบวัน) · * = Dell ไม่ครบวัน จึงใช้ค่า Net Grid ของ MacroDroid แทน · ไม่มีเครื่องหมาย = Net Grid ของแอป หรือ Daily_Extra ไม่ใช่หน่วยซื้อจาก PEA</div>
  <div class="mute">ผลิต/ซื้อ เทียบกับวันอื่นในช่วงที่เลือก (30/90 วัน/ทั้งหมด) สีจึงเปลี่ยนตามปุ่มด้านบน · ช่วง Zero Export ยอดผลิตถูกจำกัดตามโหลดบ้าน ผลิตต่ำ (สีแดง) ไม่ได้แปลว่าแผงมีปัญหา</div></div>`;
};

pageFns.panels = () => {
  const pa = C.panelAnalysis(M.rows, S.raw.panels || []);
  const alerts = pa.panels.filter(p => p.alert);
  const invs = [...new Set(pa.panels.map(p => p.inv))];
  const exHtml = pa.excluded.length ? `<div class="card"><h2>วันที่ตัดออก (${pa.excluded.length})</h2><div class="tbl"><table class="cp"><tr><th>วัน</th><th>Solar</th><th>รวม 8 แผง</th><th>ต่าง</th></tr>${[...pa.excluded].reverse().map(x => `<tr><td>${thd(x.date)}</td><td>${nf(x.solar, 2)}</td><td>${nf(x.panelSum, 2)}</td><td class="bad">${sgn(x.diff, 2)}</td></tr>`).join('')}</table></div><div class="mute">ผลรวมแผงต่างจาก Solar เกิน 0.2 kWh ไม่นำมาคิดยอดรวม ค่าเฉลี่ย หรือแจ้งเตือนแผง (ข้อมูลดิบในชีตไม่ถูกแก้)</div></div>` : '';
  return `${zeBanner()}${alerts.length ? alerts.map(p => `<div class="alert bad">${esc(p.id)} (${esc(p.inv)} ${esc(p.ch)}) ต่ำกว่ามัธยฐานของแผงทั้ง 8 เกิน 15% ติดกัน ${p.maxRun} วัน ล่าสุด ${thd(p.alert)} — ควรเช็กเงา/สิ่งสกปรก/แจ้ง BlueRing</div>`).join('') : '<div class="alert good">ไม่มีแผงที่ต่ำผิดปกติติดกัน 3 วันขึ้นไป</div>'}
  <div class="card"><h2>เทียบมัธยฐานของวันเดียวกัน</h2>
  <div class="tbl"><table class="cp"><tr><th>แผง</th><th>kWh รวม</th><th>Wh/วัน</th><th>เบี่ยง มธ.</th><th>ต่ำสุด</th></tr>
  ${pa.panels.map(p => `<tr><td>${esc(p.id)}<div class="mute" style="font-size:12px">${esc(p.inv.slice(-4))} ${esc(p.ch)}</div></td><td>${nf(p.total, 1)}</td><td>${nf(p.avgWh)}</td><td class="${devC(p.medDev)}">${sgn(p.medDev, 1)}%</td><td class="${p.minDev < -15 ? 'hb' : p.minDev < -10 ? 'hw' : ''}">${sgn(p.minDev, 0)}%</td></tr>` + (p.lowDays.length ? subRow(5, `วันที่ต่ำกว่ามัธยฐาน >15%: ${p.lowDays.map(d => thd(d.date)).join(', ')}`) : '')).join('')}
  </table></div>${legend([['hw', 'เบี่ยง มธ. −2 ถึง −5%: ต่ำกว่าเพื่อนเล็กน้อย (เฝ้าดู)'], ['hb', 'เบี่ยง มธ. ต่ำกว่า −5% · ต่ำสุดต่ำกว่า −15% (เกณฑ์เดียวกับแจ้งเตือนแผงผิดปกติ)']])}<div class="mute">kWh รวม = ${pa.days} วันที่มีข้อมูล · เทียบแต่ละแผงกับมัธยฐานของ 8 แผงในวันนั้น (ถ้ามี 2 แผงเสียพร้อมกัน ฐานเทียบไม่ถูกดึงลง) จึงตัดผลของวันเมฆมากออก · เบี่ยง มธ. = มัธยฐานของส่วนต่างข้ามวัน · ไม่นับวันที่มัธยฐานต่ำกว่า 100 Wh/แผง</div></div>
  <div class="card"><h2>ต่อไมโครอินเวอร์เตอร์</h2><div class="tbl"><table><tr><th>ตัว</th><th>รวม kWh</th><th>PV1</th><th>PV2</th></tr>
  ${invs.map(inv => { const ps = pa.panels.filter(p => p.inv === inv); return `<tr><td>${esc(inv)}</td><td>${nf(C.sum(ps.map(p => p.total)), 2)}</td>${ps.map(p => `<td>${nf(p.total, 2)}</td>`).join('')}</tr>`; }).join('')}
  </table></div></div>${exHtml}`;
};

// ช่วงที่ BlueRing แจ้งว่าปิดระบบกันย้อนเพื่อทดสอบ (ข้อความแจ้ง 14 ธ.ค. 2026 ยังไม่มี log ยืนยันเวลา)
const OPEN_TEST = ['2026-12-14', '2026-12-17'];
const openTag = d => d >= OPEN_TEST[0] && d <= OPEN_TEST[1] ? ' <span class="tag warn">ปลดกันย้อน</span>' : '';
const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
// เกณฑ์สีของหน้าการใช้ไฟ (ตั้งเอง ปรับได้): กำลังเฉลี่ยของช่วง, โหลดสูงสุด, ส่วนต่างจากค่าเฉลี่ยรวม
const kwC = kw => kw == null ? '' : kw >= 1.5 ? 'hb' : kw >= 0.5 ? 'hw' : 'hg';
const peakC = kw => kw == null ? '' : kw >= 4 ? 'hb' : kw >= 2.5 ? 'hw' : '';
const vsC = (v, base) => v == null || !base ? '' : v >= base * 1.1 ? 'hb' : v <= base * 0.9 ? 'hg' : '';
function calendarTable(rows) {
  const all = rows.map(r => r.home), lo = C.quant(all, .25), hi = C.quant(all, .75);
  const by = Object.fromEntries(rows.map(r => [r.date, r.home]));
  const monday = d => C.addDays(d, -((C.D(d).getUTCDay() + 6) % 7));
  const last = rows[rows.length - 1].date, weeks = [];
  for (let w = monday(last), i = 0; i < 8 && w >= monday(rows[0].date); w = C.addDays(w, -7), i++) weeks.push(w);
  const body = weeks.map(w => `<tr><td>${thd(w)}</td>${[0, 1, 2, 3, 4, 5, 6].map(i => { const v = by[C.addDays(w, i)]; return v == null ? '<td class="mute">–</td>' : `<td class="${qC(v, lo, hi, false)}">${nf(v, 1)}</td>`; }).join('')}</tr>`).join('');
  return `<h3>ปฏิทินการใช้ไฟ (kWh/วัน)</h3><div class="tbl"><table class="cp"><tr><th>สัปดาห์</th>${['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].map(x => `<th>${x}</th>`).join('')}</tr>${body}</table></div>
    ${legend([['hg', `ใช้น้อย: ไม่เกิน ${nf(lo, 1)} kWh (กลุ่มต่ำสุด 25%)`], ['hb', `ใช้มาก: ตั้งแต่ ${nf(hi, 1)} kWh (กลุ่มสูงสุด 25%)`]])}`;
}
function usageCards() {
  const u = C.usageStats(M.rows), pu = C.periodUse(S.raw.dellInterval);
  const kpi = (t, v, note) => `<div class="kpi"><span>${t}</span><b>${v}</b><span>${note}</span></div>`;
  const cycRows = [...M.cyc].reverse().map(c => { const x = C.usageStats(c.rows); return `<tr><td>${thd(c.start)} – ${thd(c.end)}</td><td class="${vsC(x.homeAvg, u.homeAvg)}">${nf(x.homeAvg, 2)}</td><td>${nf(x.solarAvg, 2)}</td></tr>` + subRow(3, `${x.n} วัน · ใช้รวม ${nf(x.home, 1)} · ผลิตรวม ${nf(x.solar, 1)} kWh`); }).join('');
  const fullDays = Object.values(C.dellDays(S.raw.dellInterval)).filter(d => d.full).length;
  const total = C.sum(pu.periods.map(p => p.total));
  const pRows = pu.periods.map(p => { const has = p.min > 0, kw = has ? p.total * 60 / p.min : null, pk = p.peak == null ? null : p.peak / 1000;
    return `<tr><td>${hm(p.from)}–${hm(p.to)}<div class="mute" style="font-size:12px">${p.label}</div></td><td class="${kwC(kw)}">${has ? nf(kw, 2) : '–'}</td><td class="${p.avg == null ? '' : kwC(p.avg * 60 / (p.to - p.from))}">${p.avg == null ? '–' : nf(p.avg, 2)}</td><td>${has && total && fullDays ? nf(p.total / total * 100) + '%' : '–'}</td><td class="${peakC(pk)}">${pk == null ? '–' : nf(pk, 1)}</td></tr>` +
      (has ? subRow(5, `สะสม ${nf(p.total, 2)} · ซื้อ ${nf(p.imp, 2)} kWh · ครบ ${p.fullDays} วัน`) : ''); }).join('');
  const dRows = [...pu.byDay].reverse().slice(0, 31).map(d => `<tr><td>${thd(d.date)}</td>${d.cells.map(c => `<td class="${kwC(c.kw)}">${c.use == null ? '–' : nf(c.use, 2) + (c.full ? '' : '*')}</td>`).join('')}</tr>`).join('');
  const long = !u ? '' : `<div class="card"><h2>ใช้ไฟรายวันย้อนหลัง</h2>
    <div class="mute">จาก MacroDroid ${thd(M.rows[0].date)} – ${thd(M.rows[M.rows.length - 1].date)} (${u.n} วัน)</div>
    <div class="kpis" style="margin-top:8px">${kpi('ใช้ไฟสะสม', nf(u.home, 1), 'kWh')}${kpi('เฉลี่ยต่อวัน', nf(u.homeAvg, 2), 'มัธยฐาน ' + nf(u.homeMed, 2))}${kpi('สูงสุด', nf(u.max.home, 2), thd(u.max.date))}${kpi('ต่ำสุด', nf(u.min.home, 2), thd(u.min.date))}</div>
    ${calendarTable(M.rows)}
    <h3>ตามรอบบิล (kWh/วัน)</h3><div class="tbl"><table class="cp"><tr><th>รอบ</th><th>ใช้ไฟ</th><th>ผลิต</th></tr>${cycRows}</table></div>
    <details class="legend"><summary>ข้อควรรู้</summary><div class="mute"><div>สีของรอบบิล: ต่างจากค่าเฉลี่ยรวมตั้งแต่ 10% (แดง = มากกว่า, เขียว = น้อยกว่า)</div><div>ผลิตช่วง Zero Export ถูกจำกัดตามโหลดบ้าน ส่วน 14–17 ธ.ค. รวมไฟที่ไหลออก จึงเทียบยอดผลิตข้ามช่วงไม่ได้</div></div></details></div>`;
  const allMin = C.sum(pu.periods.map(p => p.min)), allKw = allMin ? total * 60 / allMin : null;
  const allPeaks = pu.periods.filter(p => p.peak != null).map(p => p.peak / 1000), allPk = allPeaks.length ? Math.max(...allPeaks) : null;
  const everyAvg = pu.periods.every(p => p.avg != null);
  const sumRow = `<tr><td><b>เฉลี่ยรวม</b></td><td class="${kwC(allKw)}">${allKw == null ? '–' : nf(allKw, 2)}</td><td>${everyAvg ? nf(C.sum(pu.periods.map(p => p.avg)), 2) : '–'}</td><td>–</td><td class="${peakC(allPk)}">${allPk == null ? '–' : nf(allPk, 1)}</td></tr>`;
  // สรุปตามแสงแดดแบบช่วงตายตัว: โซลาร์ไม่ผลิตหรือน้อย = 00–08 และ 16–24 น. (บล็อก 0,1,4,5) / ช่วงผลิต = 08–16 น. (บล็อก 2,3) ใช้เทียบวันต่อวัน ไม่ใช้เลือกขนาดแบต
  const grp = idx => { const ps = idx.map(i => pu.periods[i]), mins = C.sum(ps.map(p => p.min));
    const exact = ps.every(p => p.avg != null), can = ps.every(p => p.min > 0);
    return { kwh: exact ? C.sum(ps.map(p => p.avg)) : can ? C.sum(ps.map(p => p.total * (p.to - p.from) / p.min)) : null, est: !exact, kw: mins ? C.sum(ps.map(p => p.total)) * 60 / mins : null }; };
  const gLow = grp([0, 1, 4, 5]), gSun = grp([2, 3]), gAll = gLow.kwh != null && gSun.kwh != null ? gLow.kwh + gSun.kwh : null;
  const gRow = (name, hrs, g) => `<tr><td>${name}<div class="mute" style="font-size:12px">${hrs}</div></td><td>${g.kwh == null ? '–' : (g.est ? '≈' : '') + nf(g.kwh, 2)}</td><td>${gAll ? nf(g.kwh / gAll * 100) + '%' : '–'}</td><td class="${kwC(g.kw)}">${g.kw == null ? '–' : nf(g.kw, 2)}</td></tr>`;
  const fixedTbl = `<h3>ตามแสงแดด (ช่วงตายตัว)</h3><div class="tbl"><table class="cp"><tr><th>ช่วง</th><th>kWh/วัน</th><th>สัดส่วน</th><th>เฉลี่ย kW</th></tr>${gRow('โซลาร์ไม่ผลิต/ผลิตน้อย', '00–08 และ 16–24 น.', gLow)}${gRow('ช่วงผลิต', '08–16 น.', gSun)}</table></div>
    <div class="mute">ช่วง 16:00–17:15 โซลาร์ยังผลิตอยู่ (ทิศตะวันตก) และ 07:15–08:00 เริ่มผลิต จึงนับไฟช่วงโซลาร์ไม่ผลิตสูงกว่าจริงเล็กน้อย ใช้เทียบวันต่อวันได้ แต่ไม่ใช้เลือกขนาดแบต (ดูตารางไฟกลางคืนที่คิดจากตะวันตกดิน)</div>`;
  // แถวเฉลี่ยของตารางรายวัน: ใช้วันที่ช่วงนั้นครบ ถ้ายังไม่มี แสดงค่าประมาณจากกำลังไฟเฉลี่ย (นำหน้าด้วย ≈)
  const avgRow = `<tr><td><b>เฉลี่ย</b></td>${pu.periods.map(p => { const v = p.avg != null ? p.avg : p.min ? p.total * 60 / p.min * (p.to - p.from) / 60 : null; return `<td class="${p.min ? kwC(p.total * 60 / p.min) : ''}">${v == null ? '–' : (p.avg == null ? '≈' : '') + nf(v, 2)}</td>`; }).join('')}</tr>`;
  const periods = `<div class="card"><h2>ใช้ไฟช่วงไหนมาก</h2>
    <div class="mute">ข้อมูลครบวัน ${fullDays} วัน จากที่มี ${pu.byDay.length} วัน${fullDays < 14 ? ' · <b class="bad">ยังสรุปไม่ได้ รอครบ 14 วัน</b>' : ''}</div>
    ${pu.byDay.length ? `<div class="tbl"><table class="cp"><tr><th>ช่วง</th><th>เฉลี่ย kW</th><th>kWh/วัน</th><th>สัดส่วน</th><th>สูงสุด kW</th></tr>${pRows}${sumRow}</table></div>
    ${fixedTbl}
    <h3>แต่ละวัน (kWh)</h3><div class="tbl"><table class="cp"><tr><th>วัน</th>${C.PERIODS.map(p => `<th>${p[1] / 60}–${p[2] / 60}</th>`).join('')}</tr>${dRows}${avgRow}</table></div>
    <div class="mute">* = ช่วงนั้นข้อมูลยังไม่ครบ · ≈ = ประมาณจากกำลังไฟเฉลี่ย × 4 ชม. เพราะยังไม่มีวันที่ช่วงนั้นครบ</div>
    <details class="legend"><summary>วิธีอ่านและความหมายของสี</summary><div class="mute">
      <div>kWh/วัน = เฉลี่ยจากวันที่ช่วงนั้นมีข้อมูลอย่างน้อย 85%</div><div>เฉลี่ย kW = จากข้อมูลทุกรอบที่เก็บได้ รวมช่วงที่ยังไม่ครบ</div><div>สัดส่วน = คิดจากข้อมูลที่เก็บได้ จึงยังเอนตามช่วงที่เก็บ</div><div>สูงสุด kW = อย่างน้อยเท่านี้ เพราะอ่านทุก 15 นาที</div>
      <div><span class="sw hg"></span>ใช้เฉลี่ยต่ำกว่า 0.5 kW</div><div><span class="sw hw"></span>0.5–1.5 kW · โหลดสูงสุด 2.5–4 kW</div><div><span class="sw hb"></span>ตั้งแต่ 1.5 kW · โหลดสูงสุดตั้งแต่ 4 kW</div></div></details>` : '<div class="mute">ยังไม่มีข้อมูล</div>'}</div>`;
  return { periods, long };
}

pageFns.dell = () => {
  const uc = usageCards();
  const full = d => d ? '' : ' <span class="tag warn">ไม่ครบ</span>';
  const days = C.dellDays(S.raw.dellInterval), nd = C.nightDay(S.raw.dellInterval);
  const okNight = nd.filter(d => d.nightFull && d.dayFull);
  const med = k => okNight.length ? nf(C.median(okNight.map(d => d[k])), 2) : '–';
  const nightRows = [...nd].reverse().slice(0, 60).map(d => `<tr class="${d.nightFull && d.dayFull ? '' : 'partial'}"><td>${thd(d.date)}</td><td>${d.nightMin ? nf(d.night, 2) : '–'}${full(d.nightFull)}</td><td>${d.dayMin ? nf(d.surplus, 2) : '–'}${full(d.dayFull)}</td></tr>`).join('');
  const buyRows = Object.values(days).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60).map(d => `<tr class="${d.full ? '' : 'partial'}"><td>${thd(d.date)}${openTag(d.date)}</td><td class="${d.full ? (d.imp >= 6 ? 'hb' : d.imp >= 3 ? 'hw' : 'hg') : ''}">${nf(d.imp, 2)}</td><td class="${d.exp >= 0.5 ? 'hw' : ''}">${nf(d.exp, 2)}</td><td>${nf(d.min / 60, 1)}${full(d.full)}</td></tr>`).join('');
  const none = '<div class="mute">ยังไม่มีข้อมูล</div>';
  return `${dellStatus()}
  ${uc.periods}
  ${uc.long}
  <details class="card"><summary style="margin:0;font-size:16px;color:var(--ink);font-weight:700">ไฟกลางคืน (ใช้ประเมินแบต)</summary>
    ${nightRows ? `<div class="mute">มัธยฐานของวันที่ครบ (${okNight.length} วัน): กลางคืน <b>${med('night')}</b> · ไฟเหลือ <b>${med('surplus')}</b></div><div class="tbl"><table class="cp"><tr><th>วัน</th><th>กลางคืน</th><th>ไฟเหลือ</th></tr>${nightRows}</table></div>` : none}
    ${okNight.length < 30 ? `<div class="alert" style="margin-top:8px">วันที่ครบมี ${okNight.length} วัน ยังไม่พอใช้เลือกขนาดแบตเตอรี่ (ควรมีอย่างน้อย 1–3 เดือน และครอบคลุมช่วง มี.ค.–เม.ย.)</div>` : ''}
    <div class="mute">กลางคืน = หลังพระอาทิตย์ตกของวันนั้นถึงพระอาทิตย์ขึ้นวันถัดไป · ไฟเหลือ = ไฟที่ไหลออกช่วงกลางวัน ถ้า Zero Export เปิดอยู่ ค่านี้จะใกล้ 0 และใช้เลือกขนาดแบตไม่ได้ · เป็นค่าประมาณจากการอ่านทุก 15 นาที</div></details>
  <details class="card"><summary style="margin:0;font-size:16px;color:var(--ink);font-weight:700">ไฟซื้อ/ไหลออก รายวัน</summary>${buyRows ? `<div class="tbl"><table class="cp"><tr><th>วัน</th><th>ซื้อ</th><th>ขาย</th><th>ครอบคลุม ชม.</th></tr>${buyRows}</table></div>` : none}
    <div class="mute">กำลังไฟ grid × interval_min ข้ามแถวที่ status หรือ delta_flag ผิดปกติ · ครบวัน = อย่างน้อย ${C.FULL_DAY_MIN / 60} ชม. เฉพาะวันที่ครบจึงนำไปใช้แทน Net Grid</div>${legend([['hg', 'ซื้อต่ำกว่า 3 kWh (เฉพาะวันครบ)'], ['hw', 'ซื้อ 3–6 kWh · หรือไฟไหลออกตั้งแต่ 0.5 kWh'], ['hb', 'ซื้อตั้งแต่ 6 kWh']])}</details>`;
};

function crossCard() {
  if (!S.raw.dellDaily) return '';
  const dif = v => v == null ? '<td>–</td>' : `<td class="${Math.abs(v) > 0.2 ? 'hb' : ''}">${sgn(v, 2)}</td>`;
  const rows = C.crossCheck(S.raw).reverse().slice(0, 60).map(r => `<tr><td>${thd(r.date)}</td><td>${nf(r.mdSolar, 2)}</td><td>${nf(r.dellSolar, 2)}</td>${dif(r.dSolar)}</tr>` + subRow(4, `ใช้ไฟ MacroDroid <b>${nf(r.mdHome, 2)}</b> · Dell <b>${nf(r.dellHome, 2)}</b> · ต่าง <b class="${Math.abs(r.dHome) > 0.2 ? 'bad' : ''}">${sgn(r.dHome, 2)}</b> kWh`)).join('');
  return `<div class="card"><h2>เทียบ MacroDroid กับ Dell (ผลิต kWh)</h2>${rows ? `<div class="tbl"><table class="cp"><tr><th>วัน</th><th>MacroDroid</th><th>Dell</th><th>ต่าง</th></tr>${rows}</table></div>` : '<div class="mute">ยังไม่มีข้อมูล</div>'}
    <div class="mute">ต่าง = Dell − MacroDroid · สีแดงเมื่อเกิน 0.2 kWh · หน้าอื่นยังใช้ MacroDroid Daily_Data เป็นหลัก</div></div>`;
}

pageFns.events = () => {
  const evs = C.configEvents(S.raw.config);
  const NAMES = { system_kwp: 'ขนาดระบบ (kWp)', service_fee_thb_month: 'ค่าบริการ', export_enabled: 'ขายไฟคืน', export_rate_thb_kwh: 'ราคาขายไฟ', battery_kwh: 'แบตเตอรี่ (kWh)' };
  const evHtml = evs.length ? evs.map(e => {
    const ba = C.beforeAfter(M.vals, e.date, 30);
    const line = (n, f, d) => `<tr><td>${n}</td><td>${ba.pre ? nf(f(ba.pre), d) : '–'}</td><td>${ba.post ? nf(f(ba.post), d) : '–'}</td></tr>`;
    return `<div class="card"><h2>${esc(NAMES[e.key] || e.key)}: ${esc(e.from)} → ${esc(e.to)} <span class="tag">${thdy(e.date)}</span></h2>
    ${!ba.sameSeason ? '<div class="alert">ช่วงก่อนกับหลังอยู่คนละฤดู ผลต่างส่วนหนึ่งมาจากแดด ไม่ใช่การเปลี่ยนระบบ</div>' : ''}
    <div class="tbl"><table><tr><th>30 วัน</th><th>ก่อน</th><th>หลัง</th></tr>
    ${line('ผลิต (มธ.) kWh/วัน', r => r.solarMed, 2)}${zeroExport() ? '' : line('kWh/kWp/วัน (มธ.)', r => r.yieldMed, 2)}${line('ใช้ไฟ (มธ.) kWh/วัน', r => r.homeMed, 1)}${line('ซื้อไฟ (มธ.) kWh/วัน', r => r.impMed, 1)}${zeroExport() ? '' : line('ขายไฟ (มธ.) kWh/วัน', r => r.expMed, 1)}${line('สุทธิ (เฉลี่ย) บาท/วัน', r => r.net, 1)}</table></div></div>`;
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
  const meas = M.rows.filter(r => r.expKnown && r.impSrc !== 'net').slice(-30);
  const mAvg = k => C.mean(meas.map(r => r[k]));
  const mExp = meas.length ? +mAvg('expPhys').toFixed(2) : null;
  const d = Object.assign({ basis: meas.length ? 'measured' : '30', exportOn: 0, exportPerDay: mExp ?? 3, exportRate: 2.2, upgrade: 0, addSolar: +(r30.solar * 0.5).toFixed(1), addSelfShare: 50, fee: c.fee, batteryKwh: 0, batteryEff: 90, surplusPerDay: mExp ?? 3 }, S.wi || {});
  const batOff = !hasExportData();
  const phys = rs => C.mean(rs.map(r => r.expPhys));
  const B = d.basis === 'measured' && meas.length ? { home: mAvg('home'), solar: mAvg('solar'), imp: mAvg('imp'), exp: mAvg('expPhys') }
    : d.basis === 'cycle' ? { home: c.avg.home, solar: c.avg.solar, imp: c.avg.imp, exp: phys(c.rows) } : { home: r30.home, solar: r30.solar, imp: r30.imp, exp: phys(M.vals.slice(-30)) };
  const now = C.scenario({ ...B, exportOn: c.proj.exp > 0, exportRate: c.expRate, fee: c.fee, days: 30 }, c.tariff);
  const sc = C.scenario({ ...B, exportOn: !!+d.exportOn, exportPerDay: +d.exportPerDay, exportRate: +d.exportRate, addSolar: +d.upgrade ? +d.addSolar : 0, addSelfShare: +d.addSelfShare / 100, batteryKwh: batOff ? 0 : +d.batteryKwh, batteryEff: +d.batteryEff / 100, surplusPerDay: +d.surplusPerDay, fee: +d.fee, days: 30 }, c.tariff);
  const inp = (k, label, step = 'any', hint = '') => `<div><label for="wi-${k}">${label}</label><input id="wi-${k}" data-wi="${k}" type="number" inputmode="decimal" step="${step}" value="${esc(d[k])}">${hint ? `<div class="mute">${hint}</div>` : ''}</div>`;
  const row = (n, a, b, dd = 0, good) => `<tr><td>${n}</td><td>${nf(a, dd)}</td><td>${nf(b, dd)}</td><td class="${good === undefined ? '' : cls(good ? b - a : a - b)}">${sgn(b - a, dd)}</td></tr>`;
  return `${zeBanner()}<div class="alert">เป็นการประมาณจากค่าเฉลี่ยรายวัน + สมมติฐานที่กรอก ไม่ใช่ข้อมูลวัด · คิดค่าไฟขั้นบันไดตามอัตราของรอบปัจจุบัน เดือนละ 30 วัน</div>
  <div class="card"><h2>สมมติฐาน</h2>
    <label for="wi-basis">ฐานค่าเฉลี่ย</label><select id="wi-basis" data-wi="basis">${meas.length ? `<option value="measured" ${d.basis === 'measured' ? 'selected' : ''}>วันที่วัดซื้อ/ขายได้ (${meas.length} วัน)</option>` : ''}<option value="30" ${d.basis === '30' ? 'selected' : ''}>30 วันล่าสุด</option><option value="cycle" ${d.basis === 'cycle' ? 'selected' : ''}>รอบบิลปัจจุบัน</option></select>
    <div class="mute">ฐาน (ค่าเฉลี่ย ใช้คูณเป็นยอดรวมรายเดือน): ใช้ไฟ ${nf(B.home, 1)} · ผลิต ${nf(B.solar, 1)} · ซื้อ ${nf(B.imp, 1)} kWh/วัน</div>
    <h3>ขายไฟคืน PEA</h3>
    <div class="row"><div><label for="wi-exportOn">สถานะ</label><select id="wi-exportOn" data-wi="exportOn"><option value="1" ${+d.exportOn ? 'selected' : ''}>ขายได้</option><option value="0" ${+d.exportOn ? '' : 'selected'}>Zero Export</option></select></div>
    ${inp('exportPerDay', 'ไฟส่งออก kWh/วัน', '0.1', meas.length ? 'ค่าเริ่มต้น = ค่าเฉลี่ยจากข้อมูลวัด ' + meas.length + ' วัน' : 'ยังไม่มีวันที่วัดครบ ค่านี้เป็นสมมติฐาน')}${inp('exportRate', 'ราคาขาย บาท/kWh', '0.01')}</div>
    <h3>อัปเกรดระบบ</h3>
    <div class="row"><div><label for="wi-upgrade">เพิ่มแผง</label><select id="wi-upgrade" data-wi="upgrade"><option value="0" ${+d.upgrade ? '' : 'selected'}>ไม่</option><option value="1" ${+d.upgrade ? 'selected' : ''}>เพิ่ม (เช่น 6 kW)</option></select></div>
    ${inp('addSolar', 'ผลิตเพิ่ม kWh/วัน', '0.1', 'สมมติฐาน ยังไม่ยืนยัน: อิงยอดผลิตช่วง Zero Export ซึ่งถูกจำกัด')}${inp('addSelfShare', 'ส่วนที่ใช้เองได้ %', '5', 'ที่เหลือส่งออก (ถ้าขายได้) หรือถูกตัดทิ้ง')}</div>
    ${inp('fee', 'ค่าบริการ บาท/เดือน', '1', 'ปัจจุบัน 1,399 · แพ็กเกจ 6 kW 1,990')}
    ${batOff ? '<h3>แบตเตอรี่</h3><div class="alert bad">ปิดไว้: ยังไม่มีข้อมูลไฟส่วนเกินที่วัดได้ (ต้องมีข้อมูล Dell ครบวัน หรือ Daily_Extra)</div>' : `    <h3>แบตเตอรี่</h3>
    <div class="row">${inp('batteryKwh', 'ความจุใช้งานได้ kWh', '0.5')}${inp('batteryEff', 'ประสิทธิภาพไป-กลับ %', '1')}${+d.exportOn ? '' : inp('surplusPerDay', 'ไฟส่วนเกินที่ชาร์จได้ kWh/วัน', '0.1', 'กรณี Zero Export')}</div>
    <div class="mute">แบตชาร์จจากไฟส่วนเกินที่จะส่งออก แล้วจ่ายแทนไฟที่ซื้อ ต่อวันไม่เกินความจุ — เป็นเพดานบนจากค่าเฉลี่ยรายวัน (ดูแยกกลางวัน/กลางคืนที่หน้า Dell) จำนวนวันที่วัดได้: ${meas.length}</div>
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
  return `${threeCard(M.cur)}<div class="card"><h2>บิล PEA</h2><div class="tbl"><table class="cp"><tr><th>บิล</th><th>หน่วยซื้อ</th><th>ยอดบิล</th><th>คำนวณ</th></tr>
    ${[...bc].reverse().map(b => `<tr><td>${thm(b.month + '-01')}<div class="mute" style="font-size:12px">จด ${thd(b.read)}</div></td><td>${nf(b.imp)}</td><td>${b.amount != null ? nf(b.amount, 2) : '–'}</td><td>${b.calc ? nf(b.calc.total, 2) + (b.calcDiff != null ? (Math.abs(b.calcDiff) < 0.05 ? ' <span class="good">✓</span>' : ` <span class="bad">${sgn(b.calcDiff, 2)}</span>`) : '') : '–'}</td></tr>`
      + subRow(4, `${T[b.type] || esc(b.type)} · แอปซื้อ ${b.appImp != null ? `<b>${nf(b.appImp, 0)}</b> kWh (${b.covered}/${b.days} วัน)` + (b.appDiffPct != null ? ` <span class="${Math.abs(b.appDiffPct) > 5 ? 'bad' : 'good'}">${sgn(b.appDiffPct, 1)}%</span>` : '') : '–'}`)).join('')}
  </table></div>
  <div class="mute">"คำนวณ" = ค่าไฟที่แอปนี้คำนวณจากหน่วยในบิล ✓ = ตรงกับบิลจริง (ใช้ยืนยันว่าตั้งอัตราถูก) · "แอปซื้อ" = ผลรวมหน่วยซื้อในช่วงเดียวกัน (Daily_Extra หรือ Dell ถ้ามีครบวัน ไม่งั้นใช้ Net Grid จาก BlueRing) เทียบได้เมื่อครบทุกวันและบิลอ่านจากมิเตอร์จริง</div>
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
  return statusCard() + crossCard() + `<div class="card"><h2>วันที่ตัวเลขไม่สอดคล้อง</h2>${q.issues.length ? `<div class="tbl"><table><tr><th>วัน</th><th>เรื่อง</th></tr>${[...q.issues].reverse().map(i => `<tr><td>${thd(i.date)}</td><td style="text-align:left;white-space:normal">${i.why.map(esc).join(' · ')}</td></tr>`).join('')}</table></div>` : '<div class="good">ไม่พบ</div>'}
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
// ตารางที่กว้างเกินจอ: ใส่ลูกศร › ขอบเฟด แถบตำแหน่ง และข้อความบอกให้เลื่อน (แสดงเฉพาะตารางที่ล้นจริง)
function markScroll() {
  document.querySelectorAll('#app .tbl').forEach(t => {
    const w = document.createElement('div'); w.className = 'tblw';
    t.parentNode.insertBefore(w, t); w.appendChild(t);
    const arrow = document.createElement('button'); arrow.className = 'sarrow'; arrow.type = 'button'; arrow.setAttribute('aria-label', 'เลื่อนตารางไปทางขวา'); arrow.textContent = '›';
    const bar = document.createElement('div'); bar.className = 'sbar'; bar.innerHTML = '<i></i>';
    const hint = document.createElement('div'); hint.className = 'shint'; hint.textContent = '‹ เลื่อนตารางซ้าย–ขวาเพื่อดูคอลัมน์ที่เหลือ ›';
    w.append(arrow, bar, hint);
    arrow.onclick = () => t.scrollBy({ left: t.clientWidth * 0.7, behavior: 'smooth' });
    const upd = () => {
      const over = t.scrollWidth > t.clientWidth + 1, max = t.scrollWidth - t.clientWidth, x = t.scrollLeft;
      w.classList.toggle('over', over);
      arrow.style.display = over && x < max - 2 ? '' : 'none';
      const thumb = bar.firstChild; thumb.style.width = (t.clientWidth / t.scrollWidth * 100) + '%'; thumb.style.marginLeft = (max > 0 ? x / t.scrollWidth * 100 : 0) + '%';
    };
    t.addEventListener('scroll', upd, { passive: true }); upd(); setTimeout(upd, 300);
  });
}
addEventListener('resize', () => document.querySelectorAll('#app .tbl').forEach(t => t.dispatchEvent(new Event('scroll'))));
function render() {
  const chip = ([k, n]) => `<button class="chip" data-page="${k}" aria-pressed="${S.page === k}">${n}</button>`;
  $('#nav').innerHTML = `<div class="navrow">${PAGES.filter(p => MAIN.includes(p[0])).map(chip).join('')}</div><div class="navrow">${PAGES.filter(p => !MAIN.includes(p[0])).map(chip).join('')}</div>`;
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
  markScroll();
}
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.page) { S.page = b.dataset.page; store.set('page', S.page); render(); scrollTo(0, 0); }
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
