# Service OPD 2Hr. · ระยะเวลาผู้รับบริการ OPD 2 ชม. / ER จาก HOSxP

ระบบเว็บ (พอร์ต 3505) ติดตามระยะเวลาผู้รับบริการจากฐานข้อมูล HOSxP (MySQL / PostgreSQL) — เข้าสู่ระบบแล้วเปิดหน้าข้อมูลผู้มารับบริการ OPD (/index#visits) ทันที

| ระบบ | สิ่งที่แสดง |
|---|---|
| **OPD 2 ชม. / ER** (นโยบายของขวัญปีใหม่ 2570) | แดชบอร์ดระยะเวลารอคอย OPD (เกิน / ไม่เกิน 2 ชม.) แยกจุดบริการ · รายชื่อผู้รับบริการและเวลาแต่ละขั้นตอน · ตัวเลือกเริ่มนับเวลาที่ซักประวัติของจุดบริการ / ไม่นับคนที่มี investigation · คิวเรียลไทม์ 4 ขั้น (ก่อนพบแพทย์ · ห้องตรวจแพทย์ · หลังพบแพทย์ · ห้องจ่ายยา) · มอนิเตอร์ SLA แบบเรียลไทม์และจอสถานะผู้ป่วย · พิมพ์สรุป · ER ตามเกณฑ์ระดับคัดแยก พร้อมเหตุผลที่ไม่ผ่าน |

ทุกตัวชี้วัดมีปุ่ม **ℹ About** อธิบายสูตร ตัวตั้ง ตัวหาร และตารางที่ใช้

## ติดตั้งบน Windows (แนะนำ)
1. ดาวน์โหลด `Service-OPD-2Hr.exe` จากหน้า [Releases](https://github.com/tannamnaja-ui/Service-OPD-2Hr./releases/latest)
2. ดับเบิลคลิกเพื่อติดตั้ง — **ไม่ต้องใช้อินเทอร์เน็ต** (มี Node.js และไลบรารีทั้งหมดมาในตัว)
   - ถ้าเครื่องมี Node.js v18 ขึ้นไปอยู่แล้ว ตัวติดตั้งจะข้ามการติดตั้ง Node.js
   - ถ้ามี Service OPD 2Hr. เวอร์ชันเดิมอยู่ จะถอนการติดตั้งให้อัตโนมัติก่อน (ค่าการเชื่อมต่อเดิมยังอยู่) · ไม่กระทบโปรแกรม Service Hospital Indicators
3. เปิดโปรแกรมจากไอคอน **Service OPD 2Hr.** (วงกลมสีฟ้า OPD-2Hr) — ไม่มีหน้าต่าง command prompt
   - หน้าโปรแกรมเปิดเป็นหน้าต่างแอป · ไอคอนที่ถาดระบบ (ข้างนาฬิกา) ใช้เปิดหน้าโปรแกรม / ปิดโปรแกรม
   - ค่าการเชื่อมต่อ ข้อมูลที่บันทึกเอง และ log เก็บที่ `C:\ProgramData\ServiceOPD2Hr`

### สร้างตัวติดตั้งเอง
ต้องมี Inno Setup 6, Git, Node.js (สำหรับ npm) และอินเทอร์เน็ตตอน build
```
powershell -ExecutionPolicy Bypass -File installer\build.ps1          # ดึงซอร์สจาก GitHub
powershell -ExecutionPolicy Bypass -File installer\build.ps1 -Local   # ใช้ซอร์สในเครื่อง
```
ได้ไฟล์ `dist\Service-OPD-2Hr.exe`

## รันแบบนักพัฒนา
```
npm install
npm start
```
เปิด http://localhost:3505 (หรือ http://<IP เครื่อง>:3505)

## ขั้นตอนใช้งานครั้งแรก
1. หน้า login กด **ตั้งค่าการเชื่อมต่อ** → เลือก MySQL / PostgreSQL → กรอก IP, Port, Database, Username, Password
2. กด **ทดสอบการเชื่อมต่อ**
3. กด **สร้าง Token** (= รหัสสถานพยาบาล + รหัสสุ่ม 10 หลัก) → **บันทึกข้อมูลเชื่อมต่อ**
4. Login ด้วย `officer.officer_login_name` / รหัสผ่าน (ตรวจเทียบกับ MD5 ใน `officer_login_password_md5`)

## API
- ข้อมูลทั้งหมดเรียกผ่าน `GET /api/x/<เส้นทางที่เข้ารหัส AES-256>` และต้องส่ง header `X-API-Token: <token>`
- ไม่มี token → 401, token ผิด → 403

## โค้ด
- `server/queries.js` — OPD / ER · `server/monitor.js` — มอนิเตอร์ SLA
- ข้อมูลที่บันทึกเอง: `opd-monitor.json`, `opd-delay-reasons.json` ในโฟลเดอร์ข้อมูล (ไม่อยู่ใน git)
