/**
 * Solar Dashboard backend — อ่านอย่างเดียว ไม่เขียน Sheet
 * เป็นโปรเจกต์ Apps Script แยก (script.google.com > New project) ห้ามวางทับสคริปต์ตัวรับข้อมูลของ MacroDroid
 * Project Settings > Script properties:
 *   SHEET_ID = ID ของ Sheet ข้อมูลรายวัน (ส่วนระหว่าง /d/ และ /edit ในลิงก์)
 *   APP_KEY  = รหัสที่ตั้งเอง ยาวอย่างน้อย 12 ตัว
 */
var TABS = { daily: 'Daily_Data', extra: 'Daily_Extra', panels: 'Panel_Mapping', config: 'Config_History', tariff: 'Tariff_History', bills: 'PEA_Bills', dellInterval: 'Dell_Interval', dellDaily: 'Dell_Daily' };
/** ส่ง Dell_Interval ย้อนหลังไม่เกินกี่วัน (ประมาณ 96 แถว/วัน) กันข้อมูลใหญ่เกินที่เบราว์เซอร์เก็บได้ */
var DELL_DAYS = 180;

function doPost(e) {
  var out;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var props = PropertiesService.getScriptProperties();
    var key = props.getProperty('APP_KEY');
    if (!key || key.length < 12) throw new Error('ยังไม่ได้ตั้ง APP_KEY (อย่างน้อย 12 ตัว) ใน Script properties');
    var cache = CacheService.getScriptCache(), fails = Number(cache.get('fails') || 0);
    if (fails >= 5) throw new Error('ใส่รหัสผิดหลายครั้ง ล็อกชั่วคราว 5 นาที');
    if (req.key !== key) { cache.put('fails', String(fails + 1), 300); Utilities.sleep(1500); throw new Error('รหัสไม่ถูกต้อง'); }
    if (fails) cache.remove('fails');
    if (req.action !== 'load') throw new Error('ไม่รู้จักคำสั่ง');
    out = { ok: true, data: load_() };
  } catch (err) {
    out = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'ใช้ผ่านหน้าเว็บเท่านั้น' })).setMimeType(ContentService.MimeType.JSON);
}

function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('ยังไม่ได้ตั้ง SHEET_ID ใน Script properties');
  return SpreadsheetApp.openById(id);
}

/** อ่านแท็บเป็น array ของ object ตามชื่อหัวคอลัมน์ (ทนต่อการสลับ/เพิ่มคอลัมน์) */
function rows_(ss, name, required) {
  var s = ss.getSheetByName(name);
  if (!s) { if (required) throw new Error('ไม่พบแท็บ ' + name); return []; }
  var v = s.getDataRange().getValues();
  if (v.length < 2) return [];
  var head = v[0].map(function (h) { return String(h).trim(); }), tz = ss.getSpreadsheetTimeZone();
  return v.slice(1).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { if (h) o[h] = Object.prototype.toString.call(r[i]) === "[object Date]" ? Utilities.formatDate(r[i], tz, h === 'bill_month' ? 'yyyy-MM' : "yyyy-MM-dd'T'HH:mm:ssXXX") : r[i]; });
    return o;
  });
}
function num_(v) { if (v === '' || v === null || v === undefined) return null; var n = Number(v); return isFinite(n) ? n : null; }
function day_(v) { var s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }

function load_() {
  var ss = ss_();
  var daily = rows_(ss, TABS.daily, true).filter(function (r) { return day_(r.date); }).map(function (r) {
    var panels = [];
    for (var i = 1; i <= 8; i++) panels.push(num_(r['panel_' + (i < 10 ? '0' : '') + i + '_wh']));
    return {
      date: day_(r.date), solar: num_(r.solar_produced_kwh), home: num_(r.home_usage_kwh), grid: num_(r.net_grid_kwh),
      appSavings: num_(r.savings_thb), selfPct: num_(r.self_powered_pct), array: num_(r.array_total_kwh), panels: panels,
      chartStatus: String(r.chart_status || ''), arrayStatus: String(r.array_status || ''),
      chartTime: String(r.chart_collection_time || ''), arrayTime: String(r.array_collection_time || '')
    };
  });
  var extra = rows_(ss, TABS.extra).filter(function (r) { return day_(r.date); }).map(function (r) {
    return { date: day_(r.date), imp: num_(r.grid_import_kwh), exp: num_(r.grid_export_kwh), bchg: num_(r.battery_charge_kwh), bdis: num_(r.battery_discharge_kwh), soc: num_(r.battery_soc_end_pct) };
  });
  var panels = rows_(ss, TABS.panels).filter(function (r) { return r.panel_id; }).map(function (r) {
    return { id: String(r.panel_id), inv: String(r.microinverter_id || ''), ch: String(r.channel || '') };
  });
  var config = rows_(ss, TABS.config, true).filter(function (r) { return r.key && day_(r.effective_from); }).map(function (r) {
    var v = r.value; return { key: String(r.key).trim(), from: day_(r.effective_from), value: typeof v === 'number' ? v : (day_(v) || String(v)) };
  });
  var tariff = rows_(ss, TABS.tariff, true).filter(function (r) { return /^(energy|service|ft|vat)$/.test(String(r.kind)) && day_(r.effective_from); }).map(function (r) {
    return { kind: String(r.kind), from: day_(r.effective_from), lo: num_(r.from_unit), hi: num_(r.to_unit), value: num_(r.value) };
  });
  var bills = rows_(ss, TABS.bills).filter(function (r) { return r.bill_month && day_(r.read_date); }).map(function (r) {
    return { month: String(r.bill_month).slice(0, 7), read: day_(r.read_date), imp: num_(r.import_units), exp: num_(r.export_units), amount: num_(r.amount_thb), income: num_(r.export_income_thb), type: String(r.reading_type || 'real'), note: String(r.note || '') };
  });
  var since = Utilities.formatDate(new Date(Date.now() - DELL_DAYS * 864e5), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  var dellInterval = rows_(ss, TABS.dellInterval).filter(function (r) { return day_(r.date) >= since && r.read_at; }).map(function (r) {
    return {
      at: String(r.read_at), date: day_(r.date), solarW: num_(r.solar_w), homeW: num_(r.home_w), gridW: num_(r.grid_w), dir: String(r.grid_dir || ''),
      min: num_(r.interval_min), dc: num_(r.d_consumed_kwh), flag: String(r.delta_flag || ''), status: String(r.status || '')
    };
  });
  var dellDaily = rows_(ss, TABS.dellDaily).filter(function (r) { return day_(r.date); }).map(function (r) {
    return { date: day_(r.date), solar: num_(r.solar_produced_kwh), home: num_(r.home_usage_kwh), grid: num_(r.net_grid_kwh), array: num_(r.array_total_kwh), quality: String(r.quality || '') };
  });
  return { dellInterval: dellInterval, dellDaily: dellDaily, daily: daily, extra: extra, panels: panels, config: config, tariff: tariff, bills: bills, generated: new Date().toISOString() };
}
