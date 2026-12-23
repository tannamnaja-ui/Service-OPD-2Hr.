// มอนิเตอร์ OPD SLA (เป้าหมาย 2 ชั่วโมง) แบบเรียลไทม์
//
// 1) จำแนกเส้นทางการรับบริการ (Care Pathway) อัตโนมัติ ทุกครั้งที่ดึงข้อมูล (ปรับกลุ่มทันทีเมื่อมีสั่ง Lab/X-ray เพิ่ม)
//    P5 กรณีพิเศษ  : จุดบริการหลักเป็น ไตเทียม / เคมีบำบัด / ผ่าตัด / ห้องคลอด ... → ไม่ใช้เกณฑ์ 2 ชม. แยกแสดง
//    P4 หลายคลินิก : พบแพทย์ (OPD-DOCTOR) มากกว่า 1 แผนกใน visit
//    P3 OPD + Lab/X-ray : มี lab_head หรือ xray_head ใน visit
//    P1 Fast Track / รับยาซ้ำ : นัดรับยาเดิม (oapp.is_refill) หรือเจาะเลือดล่วงหน้า และไม่มี Lab/X-ray วันนี้
//    P2 OPD ทั่วไป : ที่เหลือ
// 2) เวลาเริ่ม  = ovst.vsttime · ผู้ป่วยนัดที่มาก่อนเวลานัดเกิน 30 นาที เริ่มนับที่ (เวลานัด − 30 นาที)
//    เวลาสิ้นสุด = มียา: เวลาจ่ายยา · ไม่มียาแต่มีใบเสร็จ: rcpt_print.bill_date_time · ไม่มียา/ไม่มีค่าใช้จ่าย: แพทย์ตรวจเสร็จ
//                (ถ้าไม่มีเวลาเหล่านี้แต่ถูกส่งไปจุด "กลับบ้าน" ใช้เวลาส่งกลับบ้าน)
// 3) อยู่ที่จุดไหน = ovst.cur_dep ↔ kskdepartment · ถึงจุดนี้เมื่อ = opd_dep_queue.queue_datetime
// ไม่นับผู้ป่วย ER (er_regist) และห้องที่ตั้งว่า "ไม่นับเวลา"
const fs = require('fs');
const path = require('path');
const config = require('./config');
const Q = require('./queries');
const { maskId, maskFullName } = require('./mask');

const SETTINGS_FILE = path.join(config.DATA_DIR, 'opd-monitor.json');
const REASONS_FILE = path.join(config.DATA_DIR, 'opd-delay-reasons.json');
const STAGE_ROOM_FILE = path.join(config.DATA_DIR, 'stage-rooms.json'); // ห้องที่แต่ละ user เลือกไว้ในเมนูคิวตามขั้นตอน

const PATHS = [
  { id: 'P1', label: 'Fast Track / รับยาซ้ำ', desc: 'นัดรับยาเดิม หรือเจาะเลือดล่วงหน้า และไม่มีสั่ง Lab / X-ray วันนี้' },
  { id: 'P2', label: 'OPD ทั่วไป', desc: 'พบแพทย์และรับยาปกติ ไม่มี Lab / X-ray' },
  { id: 'P3', label: 'OPD + Lab / X-ray', desc: 'มีใบสั่ง Lab (lab_head) หรือ X-ray (xray_head) ใน visit' },
  { id: 'P4', label: 'หลายคลินิก', desc: 'พบแพทย์มากกว่า 1 แผนกในวันเดียว (consult / ส่งต่อภายใน)' },
  { id: 'P5', label: 'กรณีพิเศษ (ไม่ใช้เกณฑ์ 2 ชม.)', desc: 'ไตเทียม / เคมีบำบัด / ผ่าตัด / ห้องคลอด — แยกแสดง ไม่นับใน KPI' },
];

// จุดบริการย่อย (sub-timer) : เป้าหมาย / เกณฑ์แจ้งเตือนคอขวด (นาที)
const SEGMENTS = [
  { key: 'reg', label: 'ลงทะเบียน / รอคัดกรอง', from: 'มาถึง', to: 'เริ่มซักประวัติ' },
  { key: 'screen', label: 'คัดกรอง / V/S / ซักประวัติ', from: 'เริ่มซักประวัติ', to: 'ซักประวัติเสร็จ' },
  { key: 'doctor', label: 'รอพบแพทย์', from: 'ซักประวัติเสร็จ', to: 'แพทย์เริ่มตรวจ' },
  { key: 'lab', label: 'Lab / X-ray (TAT)', from: 'สั่งตรวจ', to: 'รายงานผล' },
  { key: 'rx', label: 'ห้องยา (จัด + ตรวจ + จ่าย)', from: 'แพทย์ตรวจเสร็จ / ชำระเงินเสร็จ', to: 'จ่ายยา' },
  { key: 'finance', label: 'การเงิน / ปิดสิทธิ์', from: 'แพทย์ตรวจเสร็จ / จ่ายยา', to: 'ชำระเงิน / ออกใบเสร็จ' },
];

const DEFAULTS = {
  paths: {
    P1: { sla: 60, yellow: 30, orange: 45 },
    P2: { sla: 90, yellow: 45, orange: 70 },
    P3: { sla: 120, yellow: 60, orange: 90 },
    P4: { sla: 150, sla3: 180, yellow: 75, orange: 113 }, // 2 แผนก 150 นาที · 3 แผนกขึ้นไป 180 นาที (สีคิดเป็น % เดียวกัน)
  },
  l1Pct: 75,       // ระดับ 1 เฝ้าระวังที่จุดบริการ (+ Priority Boost)
  l2Pct: 85,       // ระดับ 2 Critical Rescue (Pop-up หัวหน้าจุด / ผู้ประสานงาน)
  target: 90,      // เป้าหมาย % จบภายในเพดาน SLA ของกลุ่ม
  stations: {
    reg: { target: 10, alert: 15 }, screen: { target: 15, alert: 20 }, doctor: { target: 30, alert: 45 },
    lab: { target: 45, alert: 60 }, rx: { target: 20, alert: 30 }, finance: { target: 10, alert: 15 },
  },
  lunch: { on: false, from: '12:00', to: '13:00' },
  staleMin: 300,   // อยู่ในระบบเกินนี้ = น่าจะกลับไปแล้วแต่ยังไม่ปิดสถานะ (แยกไว้ ไม่แจ้งเตือน)
  refreshSec: 60,
};

const REASONS = [
  { id: 'lab', label: 'รอผล Lab' },
  { id: 'xray', label: 'รอผล X-ray / CT / อัลตราซาวด์' },
  { id: 'doctor_busy', label: 'แพทย์ติดผ่าตัด / ฉุกเฉิน / ราวด์วอร์ด' },
  { id: 'doctor_short', label: 'แพทย์มาช้า / แพทย์ไม่พอ / คิวนัดซ้อน' },
  { id: 'nurse_short', label: 'ผู้ป่วยกระจุกช่วงเช้า / พยาบาลคัดกรองไม่พอ' },
  { id: 'consult', label: 'ผู้ป่วยขอพบ / ส่งปรึกษาหลายแผนก' },
  { id: 'procedure', label: 'ทำหัตถการ / สังเกตอาการ' },
  { id: 'rights', label: 'ตรวจสอบสิทธิ์ติดขัด / ไม่ได้ยืนยันตัวตน' },
  { id: 'finance', label: 'รอเคลียร์ค่าใช้จ่าย / ระบบเบิกจ่ายขัดข้อง' },
  { id: 'rx_queue', label: 'ห้องยา: ยาหลายรายการ / คิวแน่น' },
  { id: 'rx_fix', label: 'ห้องยา: รอแพทย์แก้ไขใบสั่งยา (Med Error)' },
  { id: 'patient', label: 'ผู้ป่วยไม่อยู่หน้าห้อง / ออกไปก่อน' },
  { id: 'system', label: 'ระบบคอมพิวเตอร์ / เครื่องตรวจขัดข้อง' },
  { id: 'record', label: 'ลงเวลาไม่ตรง / ไม่ได้ปิดสถานะ (ข้อมูลไม่จริง)' },
  { id: 'other', label: 'อื่น ๆ (ระบุ)' },
];

// กลุ่มจุดบริการ จากชื่อห้อง (ตัวแรกที่ตรงชนะ)
const STATIONS = [
  { key: 'reg', re: /เวชระเบียน|ลงทะเบียน|ทำบัตร|ห้องบัตร|ตรวจสอบสิทธิ/ },
  { key: 'screen', re: /ซักประวัติ|คัดกรอง|คัดแยก/ },
  { key: 'lab', re: /เจาะเลือด|lab|ชันสูตร|พยาธิ|ห้องปฏิบัติการ/i },
  { key: 'xray', re: /x-?ray|เอกซเรย์|เอ็กซเรย์|เอ็กซ์เรย์|รังสี|\bct\b|mri|อัลตรา|ultrasound|mammo/i },
  { key: 'post', re: /หลังพบแพทย์|หลังตรวจ/ },
  { key: 'finance', re: /การเงิน|ชำระเงิน|เก็บเงิน/ },
  { key: 'rx', re: /ห้องยา|จ่ายยา|check\s*ยา|ตรวจสอบยา|เภสัช/i },
  { key: 'proc', re: /ฉีดยา|ทำแผล|หัตถการ|คลื่นไฟฟ้า|ekg|ส่องกล้อง|กายภาพ|บำบัด|ให้เลือด/i },
  { key: 'doctor', re: /ห้องตรวจ|คลินิก|แพทย์|ตรวจโรค/ },
];
const stationOf = (name) => (STATIONS.find((s) => s.re.test(name || '')) || { key: 'other' }).key;
// การ์ดคอขวดเรียงตามลำดับการรับบริการ
const FLOW = [
  { key: 'screen', label: 'ลงทะเบียน / คัดกรอง', from: ['reg', 'screen'] },
  { key: 'doctor', label: 'รอพบแพทย์ / ห้องตรวจ', from: ['doctor', 'post'] },
  { key: 'lab', label: 'Lab / X-ray', from: ['lab', 'xray'] },
  { key: 'rx', label: 'ห้องยา', from: ['rx'] },
  { key: 'finance', label: 'การเงิน / สิทธิ์', from: ['finance'] },
  { key: 'other', label: 'หัตถการ / จุดอื่น ๆ', from: ['proc', 'other'] },
];
const flowOf = (st) => (FLOW.find((x) => x.from.includes(st)) || FLOW[FLOW.length - 1]).key;
// station (cur_dep) → sub-timer ที่ใช้เทียบเกณฑ์คอขวด
const SEG_OF_STATION = { reg: 'reg', screen: 'screen', doctor: 'doctor', post: 'doctor', lab: 'lab', xray: 'lab', rx: 'rx', finance: 'finance' };
const ACTIONS = {
  reg: 'เร่งตรวจสอบสิทธิ์ / ยืนยันตัวตน',
  screen: 'เร่งคัดกรอง / ซักประวัติ เป็นรายถัดไป',
  doctor: 'พยาบาลหน้าห้องแทรกคิวเข้าพบแพทย์เป็นรายถัดไป',
  lab: 'โทรตามผล / เปิด Fast Lane อ่านผล',
  rx: 'ติดธง URGENT SLA ให้เภสัชกรจัดและตรวจสอบเป็นลำดับแรก',
  finance: 'เร่งปิดสิทธิ์ / ชำระเงิน',
  other: 'ประสานจุดบริการให้ดำเนินการต่อทันที',
};
const HOME_RE = /กลับบ้าน/;
const SPECIAL_RE = /ไตเทียม|ฟอกไต|ล้างไต|เคมีบำบัด|ผ่าตัด|ห้องคลอด|day\s*surgery|\bOR\b/i;
// ovstost ที่ถือว่าจบภารกิจในโรงพยาบาลแล้ว (รับยาแล้ว, Admit, ไม่รอ, หนีกลับ, ปฏิเสธ, เสียชีวิต, ส่งต่อ)
const FINAL_OST = ['02', '01', '14', '16', '17', '18', '19', '20', '21', '52', '54'];
const DRUG_INCOME = ['03', '04', '17'];

// ---------- ไฟล์ ----------
function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return def; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
function loadSettings() {
  const f = readJson(SETTINGS_FILE, {});
  const paths = {};
  for (const k of Object.keys(DEFAULTS.paths)) paths[k] = { ...DEFAULTS.paths[k], ...((f.paths || {})[k] || {}) };
  const stations = {};
  for (const k of Object.keys(DEFAULTS.stations)) stations[k] = { ...DEFAULTS.stations[k], ...((f.stations || {})[k] || {}) };
  return { ...DEFAULTS, ...f, paths, stations, lunch: { ...DEFAULTS.lunch, ...(f.lunch || {}) } };
}

// ---------- ตาราง/คอลัมน์ที่มีจริง ----------
let have = null;
const NEED = ['opd_dep_queue.queue_datetime', 'ovst_service_time.ovst_service_time_type_code', 'lab_head.confirm_report', 'lab_head.order_time',
  'xray_head.vn', 'xray_report.confirm', 'rx_dispenser_detail.rx_dispenser_datetime', 'ovstost.name', 'er_regist.vn', 'oapp.nextdate',
  'oapp.nexttime', 'oapp.is_refill', 'ovst.oqueue', 'ovst.cur_dep', 'ovst.pt_priority', 'pt_priority.name', 'rcpt_print.bill_date_time',
  'opitemrece.income', 'app_queue_opd.issued_at', 'app_queue_opd.sys_id', 'app_queue_opd.display', 'opd_qs_slot.queue_slot_number', 'opd_qs_slot.queue_datetime',
  'doctor_operation.vn', 'doctor_operation.begin_date_time', 'doctor_operation.end_date_time', 'oapp.doctor', 'oapp.depcode', 'doctor.name'];
async function columns(run) {
  if (have) return have;
  const tables = [...new Set(NEED.map((x) => x.split('.')[0]))];
  let rows = [];
  try {
    rows = await run(`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_name IN (${tables.map(() => '?').join(',')})`, tables);
  } catch { rows = []; }
  have = new Set(rows.map((r) => `${String(r.t ?? r.TABLE_NAME).toLowerCase()}.${String(r.c ?? r.COLUMN_NAME).toLowerCase()}`));
  return have;
}

// ---------- เวลา ----------
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localToday = () => ymd(new Date());
function nowMin() { const d = new Date(); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
// นาทีนับจาก 00:00 ของ base (รองรับ TIME และ DATETIME)
function toMin(val, base) {
  if (val === null || val === undefined || val === '') return null;
  const s = String(val);
  const tm = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!tm) return null;
  let m = Number(tm[1]) * 60 + Number(tm[2]) + Number(tm[3] || 0) / 60;
  const dm = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (dm && dm[1] !== base) m += Math.round((Date.parse(dm[1]) - Date.parse(base)) / 86400000) * 1440;
  return m;
}
const clock = (m) => (m === null || m === undefined ? null : `${pad(Math.floor((((m % 1440) + 1440) % 1440) / 60))}:${pad(Math.floor(((m % 60) + 60) % 60))}`);
const hm = (val) => { const m = String(val || '').match(/(\d{1,2}):(\d{2})/); return m ? `${pad(m[1])}:${m[2]}` : null; };
const r1 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const hhmmStr = (s) => { const m = String(s || '').match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const avgOf = (a) => { const v = a.filter((x) => x !== null && x !== undefined && Number.isFinite(x)); return v.length ? r1(v.reduce((x, y) => x + y, 0) / v.length) : null; };
const dt = (d, t) => (d && t ? `${String(d).slice(0, 10)} ${t}` : null);

// ชื่อแบบปิดบัง สำหรับจอแสดงผู้ป่วย: นาย ส*** ใ***
function maskName(pname, fname, lname) {
  const cut = (s) => { s = String(s || '').trim(); return s ? Array.from(s)[0] + '***' : ''; };
  return [String(pname || '').trim(), cut(fname), cut(lname)].filter(Boolean).join(' ');
}

// วันที่ + เวลา เป็นข้อความ 'YYYY-MM-DD HH:MM:SS' (ใช้ได้ทั้ง MySQL / PostgreSQL)
const dbConcatDT = (d, t) => `CONCAT(CAST(${d} AS CHAR(10)), ' ', CAST(${t} AS CHAR(8)))`;

// ---------- ดึงข้อมูล 1 วัน ----------
async function dayRows(run, date) {
  const h = await columns(run);
  const has = (c) => h.has(c);
  const svc = has('ovst_service_time.ovst_service_time_type_code');
  const svcT = (agg, col, type) => (svc ? `(SELECT ${agg}(s.${col}) FROM ovst_service_time s WHERE s.vn = o.vn AND s.ovst_service_time_type_code = '${type}')` : 'NULL');
  const dispense = [
    has('rx_dispenser_detail.rx_dispenser_datetime') ? '(SELECT MIN(d.rx_dispenser_datetime) FROM rx_dispenser_detail d WHERE d.vn = o.vn AND d.rx_dispenser_type_id = 4)' : null,
    svc ? svcT('MAX', 'service_end_datetime', 'OPD-RX-DISPENSE') : null,
  ].filter(Boolean);
  const curDep = has('ovst.cur_dep') ? 'o.cur_dep' : 'o.main_dep';
  const labT = has('lab_head.order_time');
  const appt = has('oapp.nextdate');
  const ex = (() => {
    const list = Q.getExcluded();
    return list.length ? { sql: ` AND (o.main_dep IS NULL OR o.main_dep NOT IN (${list.map(() => '?').join(',')}))`, params: list } : { sql: '', params: [] };
  })();
  const rows = await run(
    `SELECT o.vn, o.hn, ${has('ovst.oqueue') ? 'o.oqueue' : 'NULL'} AS oqueue, o.vstdate, o.vsttime, o.main_dep, km.department AS main_name,
            ${curDep} AS cur_dep, kc.department AS cur_name, o.ovstost,
            ${has('ovstost.name') ? '(SELECT t.name FROM ovstost t WHERE t.ovstost = o.ovstost)' : 'NULL'} AS ost_name,
            p.pname, p.fname, p.lname, p.birthday,
            ${has('ovst.pt_priority') ? 'o.pt_priority' : 'NULL'} AS pt_priority,
            ${has('pt_priority.name') ? '(SELECT pp.name FROM pt_priority pp WHERE pp.id = o.pt_priority)' : 'NULL'} AS priority_name,
            ${has('opd_dep_queue.queue_datetime') ? `(SELECT MAX(q.queue_datetime) FROM opd_dep_queue q WHERE q.vn = o.vn AND q.depcode = ${curDep})` : 'NULL'} AS cur_since,
            ${has('opd_dep_queue.queue_datetime') ? `(SELECT MAX(q.queue_datetime) FROM opd_dep_queue q JOIN kskdepartment kf ON kf.depcode = q.depcode WHERE q.vn = o.vn
              AND (kf.department LIKE '%การเงิน%' OR kf.department LIKE '%ชำระเงิน%' OR kf.department LIKE '%เก็บเงิน%'))` : 'NULL'} AS fin_queue_at,
            ${svcT('MIN', 'service_begin_datetime', 'OPD-SCREEN')} AS screen_begin,
            ${svcT('MIN', 'service_end_datetime', 'OPD-SCREEN')} AS screen_end,
            ${svcT('MIN', 'service_begin_datetime', 'OPD-DOCTOR')} AS doctor_begin,
            ${svcT('MAX', 'service_end_datetime', 'OPD-DOCTOR')} AS doctor_end,
            ${svcT('MAX', 'service_end_datetime', 'OPD-FINANCE')} AS finance_end,
            ${has('doctor_operation.end_date_time') && has('doctor_operation.begin_date_time') ? '(SELECT MAX(COALESCE(d.end_date_time, d.begin_date_time)) FROM doctor_operation d WHERE d.vn = o.vn)' : 'NULL'} AS proc_done,
            ${svc ? `(SELECT MAX(COALESCE(s.service_end_datetime, s.service_begin_datetime)) FROM ovst_service_time s JOIN kskdepartment k ON k.depcode = s.depcode
              WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN' AND (k.department LIKE '%หลังพบแพทย์%' OR k.department LIKE '%หลังตรวจ%'))` : 'NULL'} AS post_done,
            ${has('app_queue_opd.issued_at') && has('app_queue_opd.sys_id') ? '(SELECT MIN(a.issued_at) FROM app_queue_opd a WHERE a.vn = o.vn AND a.sys_id = 25)' : 'NULL'} AS rx_queue_at,
            ${has('app_queue_opd.display') && has('app_queue_opd.sys_id') ? '(SELECT a.display FROM app_queue_opd a WHERE a.vn = o.vn AND a.sys_id = 25 ORDER BY a.issued_at LIMIT 1)' : 'NULL'} AS rx_queue_no,
            ${has('opd_qs_slot.queue_slot_number') && has('opd_qs_slot.queue_datetime') ? '(SELECT s.queue_slot_number FROM opd_qs_slot s WHERE s.vn = o.vn ORDER BY s.queue_datetime DESC LIMIT 1)' : 'NULL'} AS slot_q,
            ${svc ? `(SELECT COUNT(DISTINCT s.depcode) FROM ovst_service_time s WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-DOCTOR')` : '0'} AS ndoc,
            ${dispense.length ? `COALESCE(${dispense.join(', ')})` : 'NULL'} AS dispensed,
            ${has('rcpt_print.bill_date_time') ? '(SELECT MAX(r.bill_date_time) FROM rcpt_print r WHERE r.vn = o.vn)' : 'NULL'} AS bill_time,
            ${has('opitemrece.income') ? `(CASE WHEN EXISTS (SELECT 1 FROM opitemrece i WHERE i.vn = o.vn AND i.income IN (${DRUG_INCOME.map((c) => `'${c}'`).join(',')})) THEN 1 ELSE 0 END)` : '1'} AS has_drug,
            ${has('lab_head.confirm_report') ? '(SELECT COUNT(*) FROM lab_head l WHERE l.vn = o.vn)' : '0'} AS lab_n,
            ${has('lab_head.confirm_report') ? `(SELECT COUNT(*) FROM lab_head l WHERE l.vn = o.vn AND COALESCE(l.confirm_report, 'N') <> 'Y')` : '0'} AS lab_pending,
            ${labT ? `(SELECT MIN(${dbConcatDT('l.order_date', 'l.order_time')}) FROM lab_head l WHERE l.vn = o.vn)` : 'NULL'} AS lab_first,
            ${labT ? `(SELECT MIN(${dbConcatDT('l.order_date', 'l.order_time')}) FROM lab_head l WHERE l.vn = o.vn AND COALESCE(l.confirm_report, 'N') <> 'Y')` : 'NULL'} AS lab_pending_since,
            ${labT ? `(SELECT MAX(${dbConcatDT('l.report_date', 'l.report_time')}) FROM lab_head l WHERE l.vn = o.vn AND l.confirm_report = 'Y')` : 'NULL'} AS lab_last_report,
            ${has('xray_head.vn') ? '(SELECT COUNT(*) FROM xray_head x WHERE x.vn = o.vn)' : '0'} AS xray_n,
            ${has('xray_report.confirm') ? `(SELECT COUNT(*) FROM xray_report x WHERE x.vn = o.vn AND COALESCE(x.confirm, 'N') <> 'Y')` : '0'} AS xray_pending,
            ${appt ? `(CASE WHEN EXISTS (SELECT 1 FROM oapp a WHERE a.hn = o.hn AND a.nextdate = o.vstdate) THEN 1 ELSE 0 END)` : '0'} AS appt,
            ${appt && has('oapp.nexttime') ? '(SELECT MIN(a.nexttime) FROM oapp a WHERE a.hn = o.hn AND a.nextdate = o.vstdate)' : 'NULL'} AS appt_time,
            ${has('oapp.doctor') && has('oapp.depcode') && has('doctor.name') ? `(SELECT dr.name FROM oapp a JOIN doctor dr ON dr.code = a.doctor WHERE a.hn = o.hn AND a.nextdate = o.vstdate
              ORDER BY (a.depcode = o.main_dep) DESC, a.nexttime LIMIT 1)` : 'NULL'} AS appt_doctor,
            ${appt && has('oapp.is_refill') ? `(CASE WHEN EXISTS (SELECT 1 FROM oapp a WHERE a.hn = o.hn AND a.nextdate = o.vstdate AND a.is_refill IN ('Y', '1', 'T')) THEN 1 ELSE 0 END)` : '0'} AS refill
       FROM ovst o
       LEFT JOIN patient p ON p.hn = o.hn
       LEFT JOIN kskdepartment km ON km.depcode = o.main_dep
       LEFT JOIN kskdepartment kc ON kc.depcode = ${curDep}
      WHERE o.vstdate = ?${has('er_regist.vn') ? ' AND NOT EXISTS (SELECT 1 FROM er_regist e WHERE e.vn = o.vn)' : ''}${ex.sql}
      ORDER BY o.vsttime`,
    [date, ...ex.params]
  );
  // จุด "กลับบ้าน" — หาจากชื่อห้อง
  let homeDeps = [];
  try {
    homeDeps = (await run('SELECT depcode, department FROM kskdepartment'))
      .filter((d) => HOME_RE.test(d.department || '')).map((d) => ({ depcode: String(d.depcode).trim(), department: d.department }));
  } catch { /* ignore */ }
  let homeTimes = new Map();
  if (has('opd_dep_queue.queue_datetime') && homeDeps.length) {
    const hr = await run(
      `SELECT q.vn, MAX(q.queue_datetime) AS t FROM opd_dep_queue q JOIN ovst o ON o.vn = q.vn
        WHERE o.vstdate = ? AND q.depcode IN (${homeDeps.map(() => '?').join(',')}) GROUP BY q.vn`,
      [date, ...homeDeps.map((d) => d.depcode)]);
    homeTimes = new Map(hr.map((r) => [String(r.vn), r.t]));
  }
  return { rows, homeDeps, homeTimes };
}

// ---------- คำนวณรายเคส ----------
function slaOf(pathId, r, s) {
  if (pathId === 'P5') return null;
  const p = s.paths[pathId];
  if (pathId === 'P4') {
    const sla = Number(r.ndoc) >= 3 ? p.sla3 : p.sla;
    return { sla, yellow: sla * (p.yellow / p.sla), orange: sla * (p.orange / p.sla) };
  }
  return { sla: p.sla, yellow: p.yellow, orange: p.orange };
}
function bandOf(min, lim) {
  if (min === null || !lim) return 'none';
  if (min >= lim.sla) return 'red';
  if (min >= lim.orange) return 'orange';
  if (min > lim.yellow) return 'yellow';
  return 'green';
}
// ระยะเวลาแต่ละจุดย่อย (sub-timer) · ยังไม่จบ = นับถึงตอนนี้
function segmentsOf(m, now, done) {
  const seg = {};
  const span = (a, b) => (a !== null && b !== null && b >= a && b - a <= 1440 ? b - a : null);
  const live = (a) => (!done && a !== null && now >= a ? now - a : null);
  seg.reg = m.screenB !== null ? span(m.start, m.screenB) : live(m.start);
  if (m.screenB !== null) seg.screen = m.screenE !== null ? span(m.screenB, m.screenE) : live(m.screenB);
  const docFrom = m.screenE ?? m.screenB;
  if (docFrom !== null) seg.doctor = m.doctorB !== null ? span(docFrom, m.doctorB) : (m.doctorE === null ? live(docFrom) : null);
  if (m.labFirst !== null) seg.lab = m.labPendingSince !== null ? (done ? null : live(m.labFirst)) : span(m.labFirst, m.labLast);
  // การเงินก่อนหรือหลังห้องยา: ดูจากเวลาที่เกิดก่อน
  const finBeforeRx = m.fin !== null && (m.disp === null || m.fin <= m.disp);
  if (m.doctorE !== null) {
    if (m.hasDrug) {
      const rxFrom = finBeforeRx ? m.fin : m.doctorE;
      seg.rx = m.disp !== null ? span(rxFrom, m.disp) : live(rxFrom);
    }
    if (m.fin !== null) seg.finance = finBeforeRx ? span(m.doctorE, m.fin) : span(m.disp, m.fin);
  }
  for (const k of Object.keys(seg)) seg[k] = r1(seg[k]);
  return seg;
}

function buildCase(r, ctx) {
  const { date, s, now, homeSet, homeTimes } = ctx;
  const vn = String(r.vn);
  const T = (v) => toMin(v, date);
  const arrive = T(r.vsttime);
  // ผู้ป่วยนัดที่มาก่อนนัดเกิน 30 นาที → เริ่มนับที่ (เวลานัด − 30)
  const apptAt = Number(r.appt) === 1 ? T(r.appt_time) : null;
  const earlyStart = apptAt !== null && apptAt > 0 && arrive !== null && arrive < apptAt - 30;
  const start = earlyStart ? apptAt - 30 : arrive;
  const m = {
    start, screenB: T(r.screen_begin), screenE: T(r.screen_end), doctorB: T(r.doctor_begin), doctorE: T(r.doctor_end),
    disp: T(r.dispensed), fin: T(r.finance_end) ?? T(r.bill_time), bill: T(r.bill_time),
    labFirst: T(r.lab_first), labPendingSince: T(r.lab_pending_since), labLast: T(r.lab_last_report),
    hasDrug: Number(r.has_drug) === 1 || !!r.dispensed,
  };
  const procAt = T(r.proc_done); // ทำหัตถการเสร็จล่าสุด (doctor_operation)
  const examAt = m.doctorE ?? m.doctorB ?? procAt;
  const curDep = r.cur_dep === null || r.cur_dep === undefined ? '' : String(r.cur_dep).trim();
  const homeAt = T(homeTimes.get(vn));
  const statusCode = String(r.ovstost || '').trim();
  const st = stationOf(r.cur_name);

  // จบภารกิจหรือยัง + เวลาสิ้นสุด
  const home = homeSet.has(curDep) || homeAt !== null;
  let end = null;
  if (m.hasDrug) end = m.disp;
  else end = m.bill ?? (m.doctorE !== null && st !== 'finance' && statusCode !== '97' ? m.doctorE : null);
  const done = end !== null || home || FINAL_OST.includes(statusCode);
  if (done && end === null) end = homeAt ?? m.bill ?? m.doctorE;
  if (end !== null && start !== null && end < start) end = null;

  // พักเที่ยง (ถ้าเปิดใช้): หยุดนาฬิกาเฉพาะเคสที่ยังไม่ได้เข้าพบแพทย์ก่อนพักเที่ยง
  let pause = 0;
  const L0 = hhmmStr(s.lunch.from), L1 = hhmmStr(s.lunch.to);
  if (s.lunch.on && L0 !== null && L1 !== null && L1 > L0 && start !== null && (m.doctorB === null || m.doctorB > L0)) {
    const waitEnd = m.doctorB ?? (done && end !== null ? end : now);
    pause = Math.max(0, Math.min(L1, waitEnd) - Math.max(L0, start));
  }
  const elapsedRaw = start === null ? null : done ? (end !== null ? end - start : null) : now - start;
  const elapsed = elapsedRaw === null ? null : Math.max(0, elapsedRaw - pause);

  // เส้นทาง + เพดาน SLA
  let pathId;
  if (SPECIAL_RE.test(r.main_name || '')) pathId = 'P5';
  else if (Number(r.ndoc) > 1) pathId = 'P4';
  else if (Number(r.lab_n) > 0 || Number(r.xray_n) > 0) pathId = 'P3';
  else pathId = Number(r.refill) === 1 ? 'P1' : 'P2';
  const preLab = m.labFirst !== null && arrive !== null && m.labFirst < arrive && Number(r.lab_pending) === 0;
  if (pathId === 'P3' && preLab && Number(r.xray_n) === 0) pathId = 'P1'; // เจาะเลือดล่วงหน้ามาแล้ว
  const lim = slaOf(pathId, r, s);
  const band = bandOf(elapsed, lim);
  const over = !!lim && elapsed !== null && elapsed >= lim.sla;

  const flags = [];
  if (Number(r.lab_pending) > 0) flags.push('lab');
  if (Number(r.xray_pending) > 0) flags.push('xray');
  if (Number(r.ndoc) > 1) flags.push('multi');
  if (Number(r.appt) === 1) flags.push('appt');
  if (Number(r.refill) === 1) flags.push('refill');
  if (preLab) flags.push('prelab');
  const prio = Number(r.pt_priority);
  if (prio >= 1 && prio <= 3) flags.push('fast');
  if (earlyStart) flags.push('early');
  if (pause > 0) flags.push('lunch');
  const age = (() => {
    const b = String(r.birthday || '').match(/(\d{4})-(\d{2})-(\d{2})/);
    if (!b) return null;
    const [y, mo, d] = date.split('-').map(Number);
    return y - Number(b[1]) - ((mo < Number(b[2]) || (mo === Number(b[2]) && d < Number(b[3]))) ? 1 : 0);
  })();
  if (age !== null && age >= 70) flags.push('elder');

  // กำลังรออะไร / ค้างที่จุดนี้กี่นาที
  const waitResult = !done && (flags.includes('lab') || flags.includes('xray')) && (statusCode === '00' || ['doctor', 'post', 'lab', 'xray'].includes(st));
  const flow = waitResult ? 'lab' : flowOf(st);
  const segKey = waitResult ? 'lab' : SEG_OF_STATION[st] || null;
  const since = T(r.cur_since);
  let dwell = !done && since !== null && since <= now ? now - since : null;
  const atPoint = dwell;
  if (waitResult && m.labPendingSince !== null && now >= m.labPendingSince) dwell = now - m.labPendingSince;
  const waitingFor = waitResult ? (flags.includes('lab') ? 'รอผล Lab' : 'รอผล X-ray')
    : ['reg', 'screen'].includes(st) && m.screenB === null ? 'รอซักประวัติ'
    : st === 'doctor' && m.doctorB === null ? 'รอพบแพทย์'
    : st === 'doctor' && m.doctorE === null ? 'กำลังพบแพทย์'
    : statusCode === '96' || String(r.ost_name || '').trim() === 'รอตรวจ' ? 'รอพบแพทย์' // สถานะ HOSxP 'รอตรวจ' รวมเป็น 'รอพบแพทย์'
    : r.ost_name || r.cur_name || '-';

  // ระดับการแจ้งเตือน 3 ระดับ: เทียบเพดาน SLA ของกลุ่ม + เวลาค้างที่จุดปัจจุบัน
  const stAlert = segKey && s.stations[segKey] ? s.stations[segKey].alert : null;
  const dwellOver = !done && dwell !== null && stAlert !== null && dwell > stAlert;
  let level = 0;
  if (lim && !done && elapsed !== null) {
    if (elapsed >= lim.sla) level = 3;
    else if (elapsed >= (lim.sla * s.l2Pct) / 100) level = 2;
    else if (elapsed >= (lim.sla * s.l1Pct) / 100 || dwellOver) level = 1;
  }

  const seg = segmentsOf(m, now, done);
  // จุดที่ทำเวลาเกินเป้าหมายมากที่สุด = จุดที่ต้องระบุสาเหตุ
  let culprit = null, worstExcess = 0;
  for (const [k, v] of Object.entries(seg)) {
    const tg = s.stations[k] ? s.stations[k].target : null;
    if (v !== null && tg !== null && v - tg > worstExcess) { worstExcess = v - tg; culprit = k; }
  }

  return {
    vn, hn: maskId(r.hn), q: r.oqueue ?? null,
    name: maskFullName(r.pname, r.fname, r.lname),
    masked: maskName(r.pname, r.fname, r.lname), age, priority: r.priority_name || null,
    arrive: clock(arrive), start: clock(start), apptTime: hm(r.appt_time), apptDoctor: r.appt_doctor || null, isAppt: Number(r.appt) === 1,
    main: r.main_name || r.main_dep || '-',
    station: st, flow, waitingFor, room: r.cur_name || curDep || '-', roomCode: curDep,
    status: r.ost_name || null, statusCode: statusCode || null,
    since: clock(since), dwell: r1(dwell), dwellOver, stationAlert: stAlert, segKey,
    path: pathId, sla: lim ? r1(lim.sla) : null, yellowAt: lim ? r1(lim.yellow) : null, orangeAt: lim ? r1(lim.orange) : null, pctSla: lim && elapsed !== null ? Math.round((elapsed / lim.sla) * 100) : null,
    remain: lim && elapsed !== null && !done ? r1(lim.sla - elapsed) : null,
    elapsed: r1(elapsed), pause: r1(pause), band, over, level, done, end: clock(end),
    action: level >= 2 ? ACTIONS[segKey || 'other'] : null,
    seg, culprit, flags, seen: m.doctorB !== null, atPoint: r1(atPoint),
    hasInv: Number(r.lab_n) > 0 || Number(r.xray_n) > 0,
    screened: m.screenB !== null, sinceVisit: !done && arrive !== null && arrive <= now ? r1(now - arrive) : null,
    // ซักประวัติเสร็จ (OPD-SCREEN เวลาสิ้นสุดรอบแรก · ไม่มี ใช้เวลาเริ่ม) → ตอนนี้ — ใช้ในเมนูห้องตรวจแพทย์
    screenDone: clock(m.screenE ?? m.screenB), screenNoEnd: m.screenB !== null && m.screenE === null,
    sinceScreen: !done && (m.screenE ?? m.screenB) !== null && (m.screenE ?? m.screenB) <= now ? r1(now - (m.screenE ?? m.screenB)) : null,
    examEnded: m.doctorE !== null,
    // ตรวจเสร็จ (OPD-DOCTOR เวลาสิ้นสุดครั้งสุดท้าย · ไม่มี ใช้เวลาเริ่ม · ไม่มีเวลาตรวจเลย ใช้เวลาทำหัตถการเสร็จ doctor_operation) → ตอนนี้ — ใช้ในเมนูหลังพบแพทย์
    examDone: clock(examAt), examNoEnd: m.doctorB !== null && m.doctorE === null,
    examByProc: m.doctorB === null && m.doctorE === null && procAt !== null,
    sinceExam: !done && examAt !== null && examAt <= now ? r1(now - examAt) : null,
    // หลังพบแพทย์บันทึกแล้ว → ตอนนี้ — ใช้ในเมนูห้องจ่ายยา
    postDone: clock(T(r.post_done)), postSaved: T(r.post_done) !== null,
    sincePost: !done && T(r.post_done) !== null && T(r.post_done) <= now ? r1(now - T(r.post_done)) : null,
    hasDrug: m.hasDrug,
    // ออกคิวจ่ายยา (app_queue_opd sys_id 25 = จ่ายยา OPD) → ตอนนี้ — ห้องจ่ายยาใช้เวลานี้ก่อนถ้ามี
    rxQueueAt: clock(T(r.rx_queue_at)), rxQueueNo: r.rx_queue_no ?? null,
    // คิว slot ของจุดบริการ (opd_qs_slot.queue_slot_number ล่าสุด เช่น AG040)
    slotQ: r.slot_q ? String(r.slot_q).trim() : null,
    sinceRxQueue: !done && T(r.rx_queue_at) !== null && T(r.rx_queue_at) <= now ? r1(now - T(r.rx_queue_at)) : null,
    // การเงินเสร็จ (OPD-FINANCE เวลาสิ้นสุด · ไม่มี ใช้เวลาออกใบเสร็จ) · อยู่ห้องยาและการเงินเสร็จแล้ว = กลับมาจากการเงิน
    // กลับมาจากการเงิน = อยู่ห้องยา และเคยถูกส่งไปการเงินแล้ว (มีคิวเข้าห้องการเงิน หรือการเงินบันทึกแล้ว)
    finDone: clock(m.fin), finBack: st === 'rx' && (T(r.fin_queue_at) !== null || m.fin !== null),
    // สถานะ visit 97 รอชำระเงิน และการเงินยังไม่บันทึก = ถูกส่งไปการเงินแล้ว (แม้ห้องปัจจุบันยังไม่เปลี่ยน)
    toFinance: statusCode === '97' && m.fin === null,
    sinceFin: !done && m.fin !== null && m.fin <= now ? r1(now - m.fin) : null,
  };
}

async function computeDay(run, date) {
  const s = loadSettings();
  const isToday = date === localToday();
  const { rows, homeDeps, homeTimes } = await dayRows(run, date);
  const now = isToday ? nowMin() : 1440 * 2;
  const ctx = { date, s, now, homeSet: new Set(homeDeps.map((d) => d.depcode)), homeTimes };
  return { s, now, homeDeps, cases: rows.map((r) => buildCase(r, ctx)) };
}

// ---------- ขอเร่งคิว — เก็บเฉพาะวันนี้ (ในหน่วยความจำ) ----------
let nudges = { day: '', items: {} };
function nudgeStore() {
  const d = localToday();
  if (nudges.day !== d) nudges = { day: d, items: {} };
  return nudges.items;
}
function nudge(run, { vn, note, clear }, ctx) {
  vn = String(vn || '').trim();
  if (!/^[0-9A-Za-z]{1,20}$/.test(vn)) throw Object.assign(new Error('VN ไม่ถูกต้อง'), { status: 400 });
  const st = nudgeStore();
  if (clear) { delete st[vn]; return { vn, nudge: null }; }
  const user = ctx && ctx.user ? ctx.user.name || ctx.user.login || '' : '';
  const d = new Date();
  st[vn] = { note: String(note || '').trim().slice(0, 200), by: user, at: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
  return { vn, nudge: st[vn] };
}

// ---------- สรุปรายจุดย่อย (sub-timer benchmark) ----------
function segmentStats(list, s) {
  return SEGMENTS.map((g) => {
    const v = list.map((c) => c.seg[g.key]).filter((x) => x !== null && x !== undefined);
    const tg = s.stations[g.key];
    return {
      key: g.key, label: g.label, from: g.from, to: g.to, target: tg.target, alert: tg.alert,
      n: v.length, avg: avgOf(v), within: v.length ? r1((v.filter((x) => x <= tg.target).length / v.length) * 100) : null,
      overAlert: v.filter((x) => x > tg.alert).length,
      culprit: list.filter((c) => c.over && c.culprit === g.key).length,
    };
  });
}

async function live(run) {
  const today = localToday();
  const { s, now, homeDeps, cases } = await computeDay(run, today);
  const tagged = readJson(REASONS_FILE, {});
  const nd = nudgeStore();
  const inKpi = cases.filter((c) => c.path !== 'P5');
  const finished = inKpi.filter((c) => c.done);
  const active = inKpi.filter((c) => !c.done && c.elapsed !== null);
  const stale = active.filter((c) => c.elapsed > s.staleMin);
  const liveList = active.filter((c) => c.elapsed <= s.staleMin)
    .sort((a, b) => (b.pctSla ?? 0) - (a.pctSla ?? 0) || b.elapsed - a.elapsed);
  for (const c of [...liveList, ...stale]) { c.nudge = nd[c.vn] || null; c.reason = tagged[c.vn] || null; }
  const special = cases.filter((c) => c.path === 'P5' && !c.done);

  const bands = { green: 0, yellow: 0, orange: 0, red: 0 };
  for (const c of liveList) bands[c.band] = (bands[c.band] || 0) + 1;
  const isRisk = (c) => c.band === 'orange';

  const flow = FLOW.map((f) => {
    const items = liveList.filter((c) => c.flow === f.key);
    return {
      key: f.key, label: f.label, count: items.length,
      avgWait: avgOf(items.map((c) => c.dwell)), maxWait: items.length ? r1(Math.max(0, ...items.map((c) => c.dwell || 0))) : null,
      orange: items.filter(isRisk).length, red: items.filter((c) => c.over).length, dwellOver: items.filter((c) => c.dwellOver).length,
    };
  });
  const worst = flow.filter((f) => f.count && (f.orange + f.red) > 0).sort((a, b) => (b.avgWait || 0) - (a.avgWait || 0))[0];
  if (worst) worst.hot = true;

  const roomMap = new Map();
  for (const c of liveList) {
    const k = c.roomCode || c.room;
    if (!roomMap.has(k)) roomMap.set(k, { room: c.room, roomCode: c.roomCode, flow: c.flow, items: [] });
    roomMap.get(k).items.push(c);
  }
  const rooms = [...roomMap.values()].map((g) => ({
    room: g.room, roomCode: g.roomCode, flow: g.flow, count: g.items.length,
    avgWait: avgOf(g.items.map((c) => c.dwell)), orange: g.items.filter(isRisk).length, red: g.items.filter((c) => c.over).length,
  })).sort((a, b) => (b.red + b.orange) - (a.red + a.orange) || b.count - a.count);

  // รายชั่วโมงตามเวลามาถึง: จำนวนผู้ป่วย + เวลาเฉลี่ยรวม (จบแล้ว = เวลาจริง · ยังอยู่ = เวลาสะสมถึงตอนนี้)
  const finTimed = finished.filter((c) => c.elapsed !== null);
  const timed = [...finTimed, ...liveList];
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0, over: 0, avg: null, _e: [] }));
  for (const c of inKpi) { const h = Number(String(c.arrive || '').slice(0, 2)); if (h >= 0 && h < 24) hourly[h].count++; }
  for (const c of timed) { const h = Number(String(c.arrive || '').slice(0, 2)); if (h >= 0 && h < 24) { hourly[h]._e.push(c.elapsed); if (c.over) hourly[h].over++; } }
  for (const b of hourly) { b.avg = avgOf(b._e); delete b._e; }

  // คลินิก (main_dep) ที่เกิน SLA มากที่สุด + สาเหตุหลัก / จุดต้นเหตุ
  const label = Object.fromEntries(REASONS.map((x) => [x.id, x.label]));
  const segLabel = Object.fromEntries(SEGMENTS.map((x) => [x.key, x.label]));
  const clinicMap = new Map();
  for (const c of timed) {
    if (!clinicMap.has(c.main)) clinicMap.set(c.main, { clinic: c.main, total: 0, over: 0, el: [], reasons: {}, culprits: {} });
    const g = clinicMap.get(c.main);
    g.total++; g.el.push(c.elapsed);
    if (c.over) {
      g.over++;
      const t = tagged[c.vn];
      if (t) g.reasons[t.reason] = (g.reasons[t.reason] || 0) + 1;
      if (c.culprit) g.culprits[c.culprit] = (g.culprits[c.culprit] || 0) + 1;
    }
  }
  const top = (o, lab) => { const e = Object.entries(o).sort((a, b) => b[1] - a[1])[0]; return e ? `${lab[e[0]] || e[0]} (${e[1]})` : null; };
  const clinics = [...clinicMap.values()].filter((g) => g.over > 0).map((g) => ({
    clinic: g.clinic, total: g.total, over: g.over, pct: r1((g.over / g.total) * 100), avg: avgOf(g.el),
    topReason: top(g.reasons, label), topStation: top(g.culprits, segLabel),
  })).sort((a, b) => b.over - a.over || b.pct - a.pct).slice(0, 15);

  // แยกตามเส้นทาง
  const paths = PATHS.map((p) => {
    const all = cases.filter((c) => c.path === p.id);
    const fin = all.filter((c) => c.done && c.elapsed !== null);
    return { id: p.id, label: p.label, desc: p.desc, total: all.length, active: liveList.filter((c) => c.path === p.id).length,
      finished: fin.length, ok: p.id === 'P5' ? null : fin.filter((c) => !c.over).length, avg: avgOf(fin.map((c) => c.elapsed)),
      sla: p.id === 'P5' ? null : p.id === 'P4' ? `${s.paths.P4.sla}–${s.paths.P4.sla3}` : String(s.paths[p.id].sla) };
  });

  const finOk = finTimed.filter((c) => !c.over).length;
  const overActive = liveList.filter((c) => c.over);
  // อัตราสำเร็จ = จบภายในเพดาน SLA ของกลุ่ม ÷ (จบแล้ว + ยังอยู่แต่เกินเพดานแล้ว) — เคสที่เกินแล้วนับเป็นไม่สำเร็จทันที
  const slaDen = finTimed.length + overActive.length;
  const in2h = finTimed.filter((c) => c.elapsed <= 120).length;
  const den2h = finTimed.length + liveList.filter((c) => c.elapsed > 120).length;
  const overAll = [...finTimed.filter((c) => c.over), ...overActive];
  const breachFinished = finTimed.filter((c) => c.over).map((c) => ({ ...c, reason: tagged[c.vn] || null }))
    .sort((a, b) => (a.reason ? 1 : 0) - (b.reason ? 1 : 0) || b.elapsed - a.elapsed);
  return {
    today, now: clock(now), nowMin: r1(now), settings: s,
    totals: {
      visits: inKpi.length, active: liveList.length, stale: stale.length, special: special.length, finished: finished.length,
      finOk, finOver: finTimed.length - finOk, finAvg: avgOf(finTimed.map((c) => c.elapsed)),
      slaRate: slaDen ? r1((finOk / slaDen) * 100) : null, slaDen,
      rate2h: den2h ? r1((in2h / den2h) * 100) : null,
      risk: liveList.filter(isRisk).length, overNow: overActive.length,
      overAvgExceed: avgOf(overAll.map((c) => c.elapsed - c.sla)), overAll: overAll.length,
      overUntagged: breachFinished.filter((c) => !c.reason).length,
      l1: liveList.filter((c) => c.level === 1).length, l2: liveList.filter((c) => c.level === 2).length, l3: liveList.filter((c) => c.level === 3).length,
      nudges: Object.keys(nd).length,
    },
    bands, flow, rooms, hourly, clinics, paths, segments: segmentStats(timed, s),
    cases: liveList, stale: stale.sort((a, b) => b.elapsed - a.elapsed).slice(0, 500), special,
    breachFinished, homeDeps: homeDeps.map((d) => d.department),
    reasons: REASONS, segmentLabels: segLabel,
  };
}

// ---------- คิวเรียลไทม์แยกตามขั้นตอน (เมนูด้านซ้ายหน้า index) ----------
// แบ่งจากห้องที่ผู้ป่วยอยู่ตอนนี้ (ovst.cur_dep → ชื่อห้อง): ห้องตรวจ / หลังพบแพทย์ / ห้องยา ตามชื่อห้อง
// จุดอื่น (ลงทะเบียน ซักประวัติ Lab X-ray หัตถการ การเงิน ฯลฯ) ใช้ว่าพบแพทย์แล้วหรือยัง ตัดสินว่าอยู่ก่อนหรือหลังพบแพทย์
const STAGES = [
  { key: 'pre', label: 'ก่อนพบแพทย์', desc: 'ผู้ป่วยที่ยังไม่ได้ซักประวัติ · นับจากเวลาเปิด visit' },
  { key: 'doctor', label: 'ห้องตรวจแพทย์', desc: 'ซักประวัติแล้ว ยังไม่ได้ตรวจ · นับจากเวลาซักประวัติเสร็จ' },
  { key: 'post', label: 'หลังพบแพทย์', desc: 'ตรวจแล้ว ยังไม่มีบันทึกหลังพบแพทย์ · นับจากเวลาตรวจเสร็จ (ไม่มี ใช้เวลาทำหัตถการเสร็จ)' },
  { key: 'rx', label: 'ห้องจ่ายยา', desc: 'หลังพบแพทย์บันทึกแล้ว ยังไม่ได้รับยา · นับจากเวลาออกคิวยา (กลับมาจากการเงิน นับใหม่จากเวลาส่งกลับมาห้องยา)' },
  { key: 'fin', label: 'การเงิน', desc: 'ผู้ป่วยที่อยู่ห้องการเงินตอนนี้ · นับจากเวลาที่ถูกส่งมาการเงิน (มียา จากห้องยา · ไม่มียา จากหลังพบแพทย์)' },
];
const AFTER_DOCTOR_OST = ['97', '98', '99'];
function stageOf(c) {
  // ตรวจแล้ว = มีเวลาแพทย์เริ่มตรวจ (OPD-DOCTOR) หรือสถานะ visit เป็นหลังตรวจ (ovst.ovstost 97 รอชำระเงิน / 98 รอรับยา / 99 ตรวจแล้ว)
  const after = c.seen || AFTER_DOCTOR_OST.includes(c.statusCode);
  // ก่อนพบแพทย์ = ยังไม่ได้ซักประวัติ · ห้องตรวจแพทย์ = ซักประวัติแล้ว ยังไม่ได้ตรวจ
  if (!after) return c.screened ? 'doctor' : 'pre';
  // การเงิน = ตรวจแล้ว และอยู่ห้องการเงินตอนนี้ (ovst.cur_dep) · การเงินส่งต่อไปจุดอื่น = หลุดจากเมนูนี้เอง
  // มียา: การเงินส่งกลับห้องยา → กลับไปเมนูห้องจ่ายยา · ไม่มียา: บันทึกใบเสร็จ / ส่งออก = จบ
  if (c.station === 'finance' || c.toFinance) return 'fin';
  // ห้องจ่ายยา = หลังพบแพทย์บันทึกแล้ว มียา ยังไม่ได้รับยา (ได้รับยาแล้ว = จบบริการ ถูกตัดออกตั้งแต่ต้น)
  // หรืออยู่ห้องยาแล้ว (ovst.cur_dep) แม้ไม่มีบันทึกหลังพบแพทย์ (คลินิกที่ไม่มีจุดหลังพบแพทย์)
  if (c.postSaved || (c.station === 'rx' && c.hasDrug)) return c.hasDrug ? 'rx' : null;
  // กำลังตรวจอยู่ (เริ่มตรวจแล้ว ยังไม่บันทึกตรวจเสร็จ และสถานะยังไม่ใช่หลังตรวจ) — ยังไม่ถึงหลังพบแพทย์
  if (c.examNoEnd && !AFTER_DOCTOR_OST.includes(c.statusCode)) return null;
  // อยู่การเงินแล้ว (ovst.cur_dep ชื่อมี การเงิน / ชำระเงิน / เก็บเงิน) — ไม่แสดงในหลังพบแพทย์
  if (c.station === 'finance') return null;
  // หลังพบแพทย์ = ตรวจเสร็จแล้ว ยังไม่มีบันทึกของจุดหลังพบแพทย์
  return 'post';
}
// ช่องตามเวลา: ก่อนพบแพทย์ = จากเปิด visit · ห้องตรวจแพทย์ = จากซักประวัติเสร็จ · หลังพบแพทย์ = จากตรวจเสร็จ · ห้องจ่ายยา = จากหลังพบแพทย์บันทึก
// ปกติ ≤ 30 นาที · เฝ้าระวัง > 30 · เสี่ยง > 40 · เกินเวลา > 50
const STAGE_LANES = [
  { key: 'green', label: 'นั่งรอตามเวลาปกติ', max: 30 },
  { key: 'yellow', label: 'นั่งรอเกิน 30 นาที', max: 40 },
  { key: 'orange', label: 'นั่งรอเกิน 40 นาที', max: 50 },
  { key: 'red', label: 'นั่งรอเกิน 50 นาที', max: null },
];
const laneOf = (w) => (w === null ? 'unknown' : (STAGE_LANES.find((l) => l.max !== null && w <= l.max) || STAGE_LANES[3]).key);
async function stages(run) {
  const today = localToday();
  const { s, now, cases } = await computeDay(run, today);
  const nd = nudgeStore();
  // ใช้ชุดเดียวกับคิวปฏิบัติการ: ยังไม่จบ ไม่ใช่กลุ่มพิเศษ (P5) และไม่ค้างนานผิดปกติ
  const list = cases.filter((c) => c.path !== 'P5' && !c.done && c.elapsed !== null && c.elapsed <= s.staleMin);
  return {
    today, now: clock(now), staleMin: s.staleMin,
    lanes: STAGE_LANES.map((l, i) => ({ key: l.key, label: l.label, from: i ? STAGE_LANES[i - 1].max : 0, to: l.max })),
    stages: STAGES.map((g) => {
      const items = list.filter((c) => stageOf(c) === g.key)
        // ก่อนพบแพทย์นับจากเวลาเปิด visit · เมนูอื่นนับจากเวลาที่จุดก่อนหน้าส่งคิวมา
        .map((c) => { // ห้องจ่ายยา: เวลาออกคิวจ่ายยา → ไม่มี ใช้หลังพบแพทย์บันทึก → ไม่มี ใช้เวลาส่งคิวมาห้องยา
          // ห้องจ่ายยา: กลับมาจากการเงินแล้ว = เริ่มนับใหม่จากเวลาส่งกลับมาห้องยา (ไม่มี ใช้เวลาการเงินเสร็จ)
          // การเงิน: เวลาที่ถูกส่งมาการเงิน (opd_dep_queue) · ไม่มี: มียา ใช้ออกคิวยา / ไม่มียา ใช้หลังพบแพทย์บันทึก → ตรวจเสร็จ
          const w = { pre: c.sinceVisit, doctor: c.sinceScreen, post: c.sinceExam,
            rx: c.finBack ? c.atPoint ?? c.sinceFin : c.sinceRxQueue ?? c.sincePost ?? c.atPoint,
            fin: (c.station === 'finance' ? c.atPoint : null) ?? (c.hasDrug ? c.sinceRxQueue ?? c.sincePost : c.sincePost ?? c.sinceExam) }[g.key]; return { ...c, wait: w, lane: laneOf(w), nudge: nd[c.vn] || null }; })
        .sort((a, b) => (b.wait ?? -1) - (a.wait ?? -1) || b.elapsed - a.elapsed);
      const counts = { green: 0, yellow: 0, orange: 0, red: 0, unknown: 0 };
      for (const c of items) counts[c.lane]++;
      const w = items.map((c) => c.wait);
      return {
        ...g, count: items.length, counts, avgWait: avgOf(w),
        maxWait: items.some((c) => c.wait !== null) ? r1(Math.max(...w.filter((x) => x !== null))) : null, items,
      };
    }),
  };
}

// ห้องที่เลือกไว้ในเมนูคิวตามขั้นตอน: จำแยกตาม user ที่ login (officer_login_name) และแยกตามเมนู
const loginOf = (ctx) => (ctx && ctx.user && ctx.user.login ? String(ctx.user.login) : '');
function stageRoomGet(run, p, ctx) {
  const u = loginOf(ctx);
  return u ? readJson(STAGE_ROOM_FILE, {})[u] || {} : {};
}
function stageRoomSave(run, { stage, code, name }, ctx) {
  const u = loginOf(ctx);
  if (!u) throw Object.assign(new Error('กรุณาเข้าสู่ระบบ'), { status: 401 });
  if (stage !== 'appt' && !STAGES.some((g) => g.key === stage)) throw Object.assign(new Error('ไม่พบเมนู'), { status: 400 });
  code = String(code ?? '').trim().slice(0, 100);
  name = String(name ?? '').trim().slice(0, 200);
  const all = readJson(STAGE_ROOM_FILE, {});
  const mine = all[u] || {};
  if (code) mine[stage] = { code, name }; else delete mine[stage];
  all[u] = mine;
  writeJson(STAGE_ROOM_FILE, all);
  return mine;
}

// จอแสดงสถานะสำหรับผู้ป่วย: ชื่อปิดบัง ไม่มี HN / เวลา
async function board(run) {
  const d = await live(run);
  const groups = d.flow.filter((f) => f.count > 0).map((f) => ({
    key: f.key, label: f.label,
    items: d.cases.filter((c) => c.flow === f.key)
      .sort((a, b) => (a.since || '').localeCompare(b.since || ''))
      .map((c) => ({ q: c.q, name: c.masked, room: c.room, status: c.waitingFor,
        ready: c.flow === 'rx' && /รอรับยา/.test(c.status || ''), pay: c.flow === 'finance' })),
  }));
  return { now: d.now, today: d.today, groups };
}

// ---------- ไทม์ไลน์ผู้ป่วยหนึ่งราย ----------
async function journey(run, { vn }) {
  vn = String(vn || '').trim();
  if (!/^[0-9A-Za-z]{1,20}$/.test(vn)) throw Object.assign(new Error('VN ไม่ถูกต้อง'), { status: 400 });
  const h = await columns(run);
  const v = (await run('SELECT o.vstdate, o.vsttime FROM ovst o WHERE o.vn = ?', [vn]))[0];
  if (!v) throw Object.assign(new Error('ไม่พบ visit'), { status: 404 });
  const steps = [{ t: dt(v.vstdate, v.vsttime), kind: 'checkin', label: 'ลงทะเบียน / มาถึง' }];
  if (h.has('opd_dep_queue.queue_datetime')) {
    const rows = await run(`SELECT q.depcode, k.department, q.queue_datetime, q.accept_datetime, q.finish_datetime
      FROM opd_dep_queue q LEFT JOIN kskdepartment k ON k.depcode = q.depcode WHERE q.vn = ? ORDER BY q.queue_datetime`, [vn]);
    for (const r of rows) steps.push({ t: r.queue_datetime, kind: 'queue', label: `ส่งไป ${r.department || r.depcode}`, accept: hm(r.accept_datetime), finish: hm(r.finish_datetime) });
  }
  if (h.has('ovst_service_time.ovst_service_time_type_code')) {
    const NAMES = { 'OPD-SCREEN': 'ซักประวัติ', 'OPD-DOCTOR': 'แพทย์ตรวจ', 'OPD-FINANCE': 'การเงิน', 'OPD-RX-ENTRY': 'คีย์ยา', 'OPD-RX-CHECK': 'ตรวจสอบยา', 'OPD-RX-DISPENSE': 'จ่ายยา', 'OPD-LAB': 'Lab', 'OPD-DENTAL': 'ทันตกรรม', 'OPD-PCU': 'PCU' };
    const rows = await run(`SELECT s.ovst_service_time_type_code AS t, s.service_begin_datetime AS b, s.service_end_datetime AS e, k.department
      FROM ovst_service_time s LEFT JOIN kskdepartment k ON k.depcode = s.depcode WHERE s.vn = ? ORDER BY s.service_begin_datetime`, [vn]);
    for (const r of rows) {
      if (['OPD-NEW-VISIT', 'OPD-NEW-VISIT-APP'].includes(r.t)) continue;
      steps.push({ t: r.b, kind: 'service', label: `${NAMES[r.t] || r.t}${r.department ? ' · ' + r.department : ''}`, end: hm(r.e) });
    }
  }
  if (h.has('lab_head.confirm_report')) {
    const rows = await run('SELECT order_date, order_time, report_date, report_time, confirm_report, form_name FROM lab_head WHERE vn = ?', [vn]);
    for (const r of rows) steps.push({ t: dt(r.order_date, r.order_time), kind: 'lab', label: `สั่ง Lab${r.form_name ? ' · ' + r.form_name : ''}`,
      end: r.confirm_report === 'Y' ? hm(r.report_time) : null, pending: r.confirm_report !== 'Y' });
  }
  if (h.has('xray_report.confirm')) {
    const rows = await run(`SELECT x.request_date, x.request_time, x.report_time, x.confirm, i.xray_items_name
      FROM xray_report x LEFT JOIN xray_items i ON i.xray_items_code = x.xray_items_code WHERE x.vn = ?`, [vn]).catch(() => []);
    for (const r of rows) steps.push({ t: dt(r.request_date, r.request_time), kind: 'xray', label: `สั่ง X-ray${r.xray_items_name ? ' · ' + r.xray_items_name : ''}`,
      end: r.confirm === 'Y' ? hm(r.report_time) : null, pending: r.confirm !== 'Y' });
  }
  if (h.has('rcpt_print.bill_date_time')) {
    const rows = await run('SELECT bill_date_time FROM rcpt_print WHERE vn = ?', [vn]).catch(() => []);
    for (const r of rows) steps.push({ t: r.bill_date_time, kind: 'bill', label: 'ออกใบเสร็จ' });
  }
  const key = (x) => String(x.t || '9999');
  steps.sort((a, b) => key(a).localeCompare(key(b)));
  const day = String(v.vstdate).slice(0, 10);
  const d = await computeDay(run, day);
  const c = d.cases.find((x) => x.vn === vn) || null;
  return {
    vn, steps: steps.map(({ t, ...x }) => ({ ...x, time: hm(t), day: t && String(t).slice(0, 10) !== day ? String(t).slice(0, 10) : null })),
    case: c, segments: SEGMENTS, stations: d.s.stations,
  };
}

// ---------- ตั้งค่า ----------
function settingsGet() {
  return { settings: loadSettings(), defaults: DEFAULTS, reasons: REASONS, flow: FLOW.map((x) => ({ key: x.key, label: x.label })), paths: PATHS, segments: SEGMENTS };
}
function settingsSave(run, { settings }) {
  if (!settings || typeof settings !== 'object') throw Object.assign(new Error('ข้อมูลไม่ถูกต้อง'), { status: 400 });
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw bad('ค่าไม่ถูกต้อง: ' + name); return Math.round(n); };
  const out = { paths: {}, stations: {} };
  for (const k of Object.keys(DEFAULTS.paths)) {
    const p = (settings.paths || {})[k] || {};
    const o = { sla: num(p.sla, 10, 600, `${k} เพดาน`), yellow: num(p.yellow, 1, 600, `${k} เหลือง`), orange: num(p.orange, 1, 600, `${k} ส้ม`) };
    if (k === 'P4') o.sla3 = num(p.sla3, 10, 600, 'P4 เพดาน 3 แผนก');
    if (!(o.yellow < o.orange && o.orange < o.sla)) throw bad(`${k}: ต้องเรียง เหลือง < ส้ม < เพดาน SLA`);
    out.paths[k] = o;
  }
  for (const k of Object.keys(DEFAULTS.stations)) {
    const p = (settings.stations || {})[k] || {};
    const o = { target: num(p.target, 1, 600, `${k} เป้าหมาย`), alert: num(p.alert, 1, 600, `${k} แจ้งเตือน`) };
    if (o.alert < o.target) throw bad(`${k}: เกณฑ์แจ้งเตือนต้องไม่น้อยกว่าเป้าหมาย`);
    out.stations[k] = o;
  }
  out.l1Pct = num(settings.l1Pct, 10, 99, 'ระดับ 1 (%)');
  out.l2Pct = num(settings.l2Pct, 10, 99, 'ระดับ 2 (%)');
  if (out.l1Pct >= out.l2Pct) throw bad('ระดับ 1 ต้องน้อยกว่าระดับ 2');
  out.target = num(settings.target, 1, 100, 'เป้าหมาย %');
  out.staleMin = num(settings.staleMin, 60, 1440, 'ค้างในระบบ');
  out.refreshSec = Math.max(15, num(settings.refreshSec, 15, 3600, 'รีเฟรช'));
  const l = settings.lunch || {};
  out.lunch = { on: !!l.on, from: hhmmStr(l.from) !== null ? l.from : '12:00', to: hhmmStr(l.to) !== null ? l.to : '13:00' };
  if (out.lunch.on && hhmmStr(out.lunch.to) <= hhmmStr(out.lunch.from)) throw bad('ช่วงพักเที่ยงไม่ถูกต้อง');
  writeJson(SETTINGS_FILE, out);
  return settingsGet();
}

// ---------- สาเหตุที่เกินเพดาน SLA ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function weekStart(d) {
  const x = new Date(d + 'T00:00:00');
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // จันทร์
  return ymd(x);
}
async function delayList(run, { start, end }) {
  if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '')) throw Object.assign(new Error('รูปแบบวันที่ไม่ถูกต้อง'), { status: 400 });
  if (end < start) [start, end] = [end, start];
  const days = [];
  for (let d = new Date(start + 'T00:00:00'); ymd(d) <= end; d.setDate(d.getDate() + 1)) days.push(ymd(d));
  if (days.length > 31) throw Object.assign(new Error('เลือกช่วงได้ไม่เกิน 31 วัน'), { status: 400 });
  const tagged = readJson(REASONS_FILE, {});
  let total = 0;
  const rows = [];
  for (const day of days) {
    const d = await computeDay(run, day);
    const fin = d.cases.filter((c) => c.path !== 'P5' && c.done && c.elapsed !== null);
    total += fin.length;
    for (const c of fin.filter((x) => x.over)) {
      rows.push({ vn: c.vn, hn: c.hn, name: c.name, date: day, arrive: c.arrive, start: c.start, end: c.end, main: c.main,
        path: c.path, sla: c.sla, elapsed: c.elapsed, exceed: r1(c.elapsed - c.sla), seg: c.seg, culprit: c.culprit, flags: c.flags,
        reason: tagged[c.vn] || null });
    }
  }
  const label = Object.fromEntries(REASONS.map((x) => [x.id, x.label]));
  const segLabel = Object.fromEntries(SEGMENTS.map((x) => [x.key, x.label]));
  const byReason = {}, byStation = {};
  const byWeek = new Map();
  for (const r of rows) {
    const w = weekStart(r.date);
    if (!byWeek.has(w)) byWeek.set(w, { week: w, over: 0, tagged: 0, reasons: {} });
    const g = byWeek.get(w);
    g.over++;
    if (r.culprit) byStation[r.culprit] = (byStation[r.culprit] || 0) + 1;
    if (r.reason) {
      g.tagged++;
      byReason[r.reason.reason] = (byReason[r.reason.reason] || 0) + 1;
      g.reasons[r.reason.reason] = (g.reasons[r.reason.reason] || 0) + 1;
    }
  }
  rows.sort((a, b) => (a.reason ? 1 : 0) - (b.reason ? 1 : 0) || b.date.localeCompare(a.date) || b.exceed - a.exceed);
  return {
    rows: rows.slice(0, 3000), total, over: rows.length, tagged: rows.filter((r) => r.reason).length,
    byReason: Object.entries(byReason).map(([id, n]) => ({ id, label: label[id] || id, n })).sort((a, b) => b.n - a.n),
    byStation: Object.entries(byStation).map(([id, n]) => ({ id, label: segLabel[id] || id, n })).sort((a, b) => b.n - a.n),
    byWeek: [...byWeek.values()].sort((a, b) => a.week.localeCompare(b.week)),
    reasons: REASONS, segmentLabels: segLabel,
  };
}
function delaySave(run, { vn, reason, note, station }, ctx) {
  vn = String(vn || '').trim();
  if (!/^[0-9A-Za-z]{1,20}$/.test(vn)) throw Object.assign(new Error('VN ไม่ถูกต้อง'), { status: 400 });
  const all = readJson(REASONS_FILE, {});
  if (!reason) { delete all[vn]; writeJson(REASONS_FILE, all); return { vn, reason: null }; }
  if (!REASONS.some((x) => x.id === reason)) throw Object.assign(new Error('เหตุผลไม่ถูกต้อง'), { status: 400 });
  note = String(note || '').trim().slice(0, 300);
  if (reason === 'other' && !note) throw Object.assign(new Error('กรุณาระบุรายละเอียดของ “อื่น ๆ”'), { status: 400 });
  station = SEGMENTS.some((x) => x.key === station) ? station : null;
  const user = ctx && ctx.user ? ctx.user.name || ctx.user.login || '' : '';
  all[vn] = { reason, note, station, by: user, at: new Date().toISOString() };
  writeJson(REASONS_FILE, all);
  return { vn, reason: all[vn] };
}

function resetDetection() { have = null; }

module.exports = { live, stages, stageRoomGet, stageRoomSave, board, journey, nudge, settingsGet, settingsSave, delayList, delaySave, resetDetection };
