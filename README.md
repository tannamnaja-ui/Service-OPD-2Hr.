# Service Hospital Indicators · ระบบตัวชี้วัดโรงพยาบาลจาก HOSxP

ระบบเว็บ (พอร์ต 3502) ติดตามตัวชี้วัดของโรงพยาบาลจากฐานข้อมูล HOSxP (MySQL / PostgreSQL) — หน้าแรกเลือกได้ 3 ระบบ

| ระบบ | สิ่งที่แสดง |
|---|---|
| **OPD 2 ชม. / ER** (นโยบายของขวัญปีใหม่ 2570) | แดชบอร์ดระยะเวลารอคอย OPD (เกิน / ไม่เกิน 2 ชม.) แยกจุดบริการ · รายชื่อผู้รับบริการและเวลาแต่ละขั้นตอน · ตัวเลือกเริ่มนับเวลาที่ซักประวัติของจุดบริการ / ไม่นับคนที่มี investigation · มอนิเตอร์ SLA แบบเรียลไทม์และจอสถานะผู้ป่วย · พิมพ์สรุป · ER ตามเกณฑ์ระดับคัดแยก พร้อมเหตุผลที่ไม่ผ่าน |
| **ตัวชี้วัด IPD ปี 70** | ตัวชี้วัดกระทรวง (RTA, Stroke, STEMI, ทารกแรกเกิด, Sepsis) · คุณภาพ / ความปลอดภัย (บันทึกรายเดือนต่อหอ) · BOR, ALOS, Readmit, CMI, Productivity |
| **ตัวชี้วัด NCD ปี 70** | คัดกรอง DM/HT อายุ 35+ และติดตามผู้สงสัยป่วย · ควบคุมโรค (HbA1c, BP) · Remission · CV risk, ตา, เท้า, คัดกรองไต, ชะลอไตเสื่อม, ACSC |

ทุกตัวชี้วัดมีปุ่ม **ℹ About** อธิบายสูตร ตัวตั้ง ตัวหาร และตารางที่ใช้

## ติดตั้งบน Windows (แนะนำ)
1. ดาวน์โหลด `service_Hospital_Indicators.exe` จากหน้า [Releases](https://github.com/tannamnaja-ui/service_opd/releases)
2. ดับเบิลคลิกเพื่อติดตั้ง — **ไม่ต้องใช้อินเทอร์เน็ต** (มี Node.js และไลบรารีทั้งหมดมาในตัว)
   - ถ้าเครื่องมี Node.js v18 ขึ้นไปอยู่แล้ว ตัวติดตั้งจะข้ามการติดตั้ง Node.js
   - ถ้ามีเวอร์ชันเดิมอยู่ (รวมถึง Service OPD เดิม) จะถอนการติดตั้งให้อัตโนมัติก่อน (ค่าการเชื่อมต่อเดิมยังอยู่)
3. เปิดโปรแกรมจากไอคอน **Service Hospital Indicators** — ไม่มีหน้าต่าง command prompt
   - หน้าโปรแกรมเปิดเป็นหน้าต่างแอป · ไอคอนที่ถาดระบบ (ข้างนาฬิกา) ใช้เปิดหน้าโปรแกรม / ปิดโปรแกรม
   - ค่าการเชื่อมต่อ ข้อมูลที่บันทึกเอง และ log เก็บที่ `C:\ProgramData\ServiceOPD`

### สร้างตัวติดตั้งเอง
ต้องมี Inno Setup 6, Git, Node.js (สำหรับ npm) และอินเทอร์เน็ตตอน build
```
powershell -ExecutionPolicy Bypass -File installer\build.ps1          # ดึงซอร์สจาก GitHub
powershell -ExecutionPolicy Bypass -File installer\build.ps1 -Local   # ใช้ซอร์สในเครื่อง
```
ได้ไฟล์ `dist\service_Hospital_Indicators.exe`

## รันแบบนักพัฒนา
```
npm install
npm start
```
เปิด http://localhost:3502 (หรือ http://<IP เครื่อง>:3502)

## ขั้นตอนใช้งานครั้งแรก
1. หน้า login กด **ตั้งค่าการเชื่อมต่อ** → เลือก MySQL / PostgreSQL → กรอก IP, Port, Database, Username, Password
2. กด **ทดสอบการเชื่อมต่อ**
3. กด **สร้าง Token** (= รหัสสถานพยาบาล + รหัสสุ่ม 10 หลัก) → **บันทึกข้อมูลเชื่อมต่อ**
4. Login ด้วย `officer.officer_login_name` / รหัสผ่าน (ตรวจเทียบกับ MD5 ใน `officer_login_password_md5`)

## API
- ข้อมูลทั้งหมดเรียกผ่าน `GET /api/x/<เส้นทางที่เข้ารหัส AES-256>` และต้องส่ง header `X-API-Token: <token>`
- ไม่มี token → 401, token ผิด → 403

## โค้ด
- `server/queries.js` — OPD / ER · `server/monitor.js` — มอนิเตอร์ SLA · `server/ipd.js` — IPD · `server/ncd.js` — NCD
- ข้อมูลที่บันทึกเอง: `ipd-manual.json`, `ncd-settings.json`, `opd-monitor.json`, `opd-delay-reasons.json` ในโฟลเดอร์ข้อมูล (ไม่อยู่ใน git)
