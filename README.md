# Solar

เว็บดูข้อมูลโซลาร์รูฟแบบ "ค่าเฉลี่ยเพื่อดูความคุ้มค่า" ใช้เอง อ่านข้อมูลจาก Google Sheet ที่เก็บรายวันอยู่แล้ว
หน้าเว็บอยู่บน GitHub Pages ส่วนอ่านข้อมูลผ่าน Google Apps Script (อ่านอย่างเดียว ไม่เขียน Sheet)

ใน repo นี้ไม่มีข้อมูลบ้าน รหัส หรือลิงก์ Sheet

## หน้า

- **ความคุ้มค่า**: รอบบิลปัจจุบัน ค่าไฟถ้าไม่มีโซลาร์ vs บิลจริง (คาดการณ์) หักค่าบริการ จุดคุ้มทุน kWh/วัน
- **สรุปรายช่วง**: ค่าไฟตามจริง + หน่วยที่ผลิต/ใช้/ซื้อ และค่าเฉลี่ยต่อวัน แยกตามรอบบิล/เดือน/สัปดาห์
- **รายวัน**: แนวโน้ม การกระจาย ปฏิทิน
- **แผง**: เทียบแต่ละแผงกับค่าเฉลี่ยของวันเดียวกัน เตือนแผงต่ำผิดปกติ
- **ก่อน/หลัง**: เทียบ 30 วันก่อน/หลังการเปลี่ยนระบบ (ขายไฟ แบต อัปเกรด)
- **ฉากทัศน์**: ขายไฟคืน อัปเกรด แบตเตอรี่
- **บิล PEA**: ตรวจเครื่องคิดค่าไฟกับบิลจริง และเทียบหน่วยซื้อกับแอป
- **การใช้ไฟ**: ใช้ไฟสะสม/เฉลี่ย/สูงสุด/ต่ำสุด ตามรอบบิลและปฏิทินรายวัน (MacroDroid) ใช้ไฟตามช่วงเวลา 6 ช่วง ช่วงละ 4 ชม. (Dell ทุก 15 นาที) ไฟกลางคืน/ไฟเหลือ ซื้อ/ขายรายวัน (ประมาณ) (ตารางเทียบ MacroDroid กับ Dell อยู่หน้า ข้อมูล)
- **ข้อมูล**: วันที่ขาด วันที่ตัวเลขไม่สอดคล้อง

ค่าไฟคิดตามอัตราขั้นบันไดของ PEA ทั้งรอบบิล (ค่าพลังงาน + ค่าบริการ + Ft + VAT ปัดทีละบรรทัดแบบใบแจ้งหนี้)
เงินที่ประหยัด = บิล(หน่วยที่บ้านใช้ทั้งหมด) − บิล(หน่วยที่ซื้อจริง)

## แท็บที่ต้องมีใน Sheet

| แท็บ | ใช้ทำอะไร |
|---|---|
| `Daily_Data` | ข้อมูลรายวันจากแอปโซลาร์ (date, solar_produced_kwh, home_usage_kwh, net_grid_kwh, array_total_kwh, panel_01_wh … panel_08_wh ฯลฯ) |
| `Panel_Mapping` | panel_id, microinverter_id, channel |
| `Config_History` | key, effective_from, value — ค่าที่เปลี่ยนตามเวลา |
| `Tariff_History` | kind (energy/service/ft/vat), effective_from, from_unit, to_unit, value |
| `PEA_Bills` | bill_month, read_date, import_units, export_units, amount_thb, export_income_thb, reading_type (real/estimated/faulty) |
| `Daily_Extra` | date, grid_import_kwh, grid_export_kwh, battery_charge_kwh, battery_discharge_kwh, battery_soc_end_pct (ว่างได้) |

| `Dell_Interval` | (อ่านอย่างเดียว) ค่าทุก 15 นาทีจาก `bluering-collector/` |
| `Dell_Daily` | (อ่านอย่างเดียว) ยอดรายวันจาก `bluering-collector/` |

`Daily_Data` (MacroDroid) เป็นแหล่งหลักของหน้าภาพรวมและรายวัน ลำดับของหน่วยซื้อ/ขาย: `Daily_Extra` > `Dell_Interval` (เฉพาะวันที่ครอบคลุม ≥ 23 ชม.) > Net Grid
ทิศซื้อ/ขายของ Dell อ่านจาก `grid_dir` (`grid_w` เป็นค่าบวก) รายได้ขายไฟนับเมื่อ `export_enabled = 1` เท่านั้น
หน้าแผงตัดวันที่ผลรวม 8 แผงต่างจาก Solar เกิน 0.2 kWh

`Config_History` keys: `system_kwp`, `service_fee_thb_month`, `export_enabled` (0/1), `export_rate_thb_kwh`, `battery_kwh`, `battery_efficiency`, `meter_read_day`, `solar_start`
เมื่อระบบเปลี่ยน (ได้อนุมัติขายไฟ ติดแบต อัปเกรด) ให้ **เพิ่มแถวใหม่** ด้วยวันที่เริ่มมีผล ไม่ต้องแก้แถวเดิม
เมื่อ Ft เปลี่ยน ให้เพิ่มแถว `ft` ใน `Tariff_History` ด้วยวันเริ่มรอบบิลแรกที่ใช้ค่าใหม่

## ติดตั้ง (ทำครั้งเดียว)

> ใช้โปรเจกต์ Apps Script **ใหม่** อย่าวางโค้ดนี้ทับสคริปต์ที่รับข้อมูลรายวันอยู่

1. เปิด https://script.google.com > **New project** ตั้งชื่อ เช่น `Solar Dashboard API` วางเนื้อหาจาก `apps-script/Code.gs` แล้ว Save
2. **Project Settings > Script properties** เพิ่ม
   - `SHEET_ID` = ID ของ Sheet ข้อมูลรายวัน (ส่วนระหว่าง `/d/` กับ `/edit` ในลิงก์)
   - `APP_KEY` = รหัสที่ตั้งเอง ยาวอย่างน้อย 12 ตัว
3. **Deploy > New deployment > Web app** ตั้ง Execute as: **Me**, Who has access: **Anyone** แล้วกด Deploy และอนุญาตสิทธิ์ (ขอสิทธิ์อ่าน Sheet)
4. คัดลอกลิงก์ที่ลงท้าย `/exec`
5. เปิดหน้าเว็บ ใส่ลิงก์และรหัสที่หน้า ⚙︎
6. iPhone: Safari > Share > **Add to Home Screen**

ใครที่มีทั้งลิงก์ `/exec` และรหัส จะอ่านข้อมูลได้ (เขียนไม่ได้) ถ้ารหัสหลุดให้เปลี่ยน `APP_KEY`

## แก้โค้ด Apps Script ภายหลัง

วางโค้ดใหม่ แล้ว **Deploy > Manage deployments > Edit > Version: New version** (ลิงก์เดิมยังใช้ได้)

## ตัวเก็บข้อมูล

โค้ดอยู่ที่ [`bluering-collector/`](bluering-collector/) (รันบน PC ที่บ้าน)

## ทดสอบ

`node tests/calc.test.js`

## ออกเวอร์ชันหน้าเว็บ

เปลี่ยน `VERSION` ใน `app.js` และ `?v=` ของ `calc.js`/`app.js` ใน `index.html` ให้ตรงกัน
