// คำสั่ง SQL และการคำนวณระยะเวลา (HOSxP XE)
//
//   พยาบาลซักประวัติ = ovst_service_time type OPD-SCREEN -> service_begin_datetime (เวลาแรกสุด)
//   แพทย์ตรวจ        = ovst_service_time type OPD-DOCTOR -> service_begin_datetime (เวลาแรกสุด)
//   จ่ายยา           = ลองทุกแหล่งอัตโนมัติ ทีละราย ใช้แหล่งแรกที่มีค่าตามลำดับใน DRUG_OPTIONS
//                      (โรงพยาบาลที่บางครั้งกดจ่ายยา บางครั้งไม่กด หรือใช้ปะปนกัน ก็คิดเวลาได้)
//
// ห้ามใช้ (กับดัก): opdscreen.begintime/outtime/endtime, service_time.serviceN, ovst.cur_dep_time,
//   ovst_seq.rx_queue_time, opitemrece.rxtime — ไม่ใช่เวลาเริ่มบริการจริง
// ทุกค่าเป็น timestamp เต็ม จึงคำนวณข้ามเที่ยงคืนได้ถูกต้อง

const { maskId, maskFullName } = require('./mask');

const SVC = ['ovst_service_time.service_begin_datetime', 'ovst_service_time.service_end_datetime', 'ovst_service_time.ovst_service_time_type_code'];
const svc = (agg, col, type) =>
  `(SELECT ${agg}(s.${col}) FROM ovst_service_time s WHERE s.vn = o.vn AND s.ovst_service_time_type_code = '${type}')`;

const NURSE = { requires: SVC, expr: svc('MIN', 'service_begin_datetime', 'OPD-SCREEN'), label: 'ovst_service_time (OPD-SCREEN) เวลาเริ่ม' };
const DOCTOR = { requires: SVC, expr: svc('MIN', 'service_begin_datetime', 'OPD-DOCTOR'), label: 'ovst_service_time (OPD-DOCTOR) เวลาเริ่ม' };
// เวลาเสร็จ ใช้เป็นจุดเริ่มนับของขั้นถัดไป
//   ซักประวัติเสร็จ = เวลาสิ้นสุดของการซักประวัติรอบแรก (MIN) — บางรายเปิดหน้าซักประวัติซ้ำภายหลัง
//   แพทย์ตรวจเสร็จ  = เวลาสิ้นสุดของการตรวจครั้งสุดท้าย (MAX) — รับยาหลังแพทย์ทุกห้องตรวจเสร็จ
const NURSE_END = svc('MIN', 'service_end_datetime', 'OPD-SCREEN');

// ห้องแพทย์แผนไทย / กายภาพบำบัด ไม่ได้ซักประวัติผ่านหน้าจอซักประวัติ (OPD-SCREEN)
// -> ถ้าไม่มี OPD-SCREEN ใช้เวลารับคิวที่ห้องตรวจ opd_dep_queue.accept_datetime (depcode = main_dep) เป็นเวลาซักประวัติ
const QUEUE_SCREEN_DEPS = ['262', '263', '357', '358']; // 262/263 แพทย์แผนไทย · 357/358 กายภาพบำบัด
const QUEUE_TABLES = ['opd_dep_queue.vn', 'opd_dep_queue.depcode', 'opd_dep_queue.accept_datetime'];
const NURSE_QUEUE = `CASE WHEN o.main_dep IN (${QUEUE_SCREEN_DEPS.map((d) => `'${d}'`).join(',')})
  THEN (SELECT MIN(q.accept_datetime) FROM opd_dep_queue q WHERE q.vn = o.vn AND q.depcode = o.main_dep) END`;
// เริ่มนับที่ซักประวัติ (checkbox "ใช้เวลาเริ่มซักประวัติของจุดบริการ") : การซักประวัติรอบแรกที่ห้องเดียวกับ main_dep
//   1 visit มักซักประวัติหลายจุด (จุดคัดกรอง / เปลนอน / หลังพบแพทย์) จึงต้องเทียบ depcode
const svcDep = (agg, col) =>
  `(SELECT ${agg}(s.${col}) FROM ovst_service_time s WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN' AND s.depcode = o.main_dep)`;
const NURSE_DEP = svcDep('MIN', 'service_begin_datetime');
const NURSE_DEP_END = svcDep('MIN', 'service_end_datetime');
const DOCTOR_END = svc('MAX', 'service_end_datetime', 'OPD-DOCTOR');
// ตรงกับเมนูคิว 4 กลุ่ม
//   หลังพบแพทย์บันทึก = OPD-SCREEN (เวลาสิ้นสุด หรือเริ่ม) ที่ห้อง "…หลังพบแพทย์…" / "…หลังตรวจ…"
//   ออกคิวรับยา       = app_queue_opd.issued_at (sys_id 25 คิวห้องจ่ายยา)
const POST_REQ = [...SVC, 'ovst_service_time.depcode'];
const POST_DONE = `(SELECT MAX(COALESCE(s.service_end_datetime, s.service_begin_datetime)) FROM ovst_service_time s
  JOIN kskdepartment kp ON kp.depcode = s.depcode
  WHERE s.vn = o.vn AND s.ovst_service_time_type_code = 'OPD-SCREEN' AND (kp.department LIKE '%หลังพบแพทย์%' OR kp.department LIKE '%หลังตรวจ%'))`;
const RXQ_REQ = ['app_queue_opd.issued_at', 'app_queue_opd.sys_id', 'app_queue_opd.vn'];
const RX_QUEUE = '(SELECT MIN(a.issued_at) FROM app_queue_opd a WHERE a.vn = o.vn AND a.sys_id = 25)';
// ห้องการเงิน = OPD-FINANCE (เวลาสิ้นสุดล่าสุด หรือเริ่ม) · ไม่มี ใช้เวลาพิมพ์ใบเสร็จ rcpt_print.bill_date_time
//   ตรวจสอบยาเสร็จ (OPD-RX-CHECK) = ห้องยาส่งไปการเงิน กรณีจ่ายเงินก่อนรับยา
const svcLast = (type) => `(SELECT MAX(COALESCE(s.service_end_datetime, s.service_begin_datetime)) FROM ovst_service_time s WHERE s.vn = o.vn AND s.ovst_service_time_type_code = '${type}')`;
const BILL_REQ = ['rcpt_print.vn', 'rcpt_print.bill_date_time'];
const FIN_SVC = svcLast('OPD-FINANCE');
const FIN_BILL = '(SELECT MAX(r.bill_date_time) FROM rcpt_print r WHERE r.vn = o.vn)';
const RX_CHECK = svcLast('OPD-RX-CHECK');
// กลับบ้าน = เวลาส่งคิวเข้าห้อง "กลับบ้าน" (เช่น 999 กลับบ้าน) ครั้งล่าสุด
//   ไม่มี = ใช้เวลาสุดท้ายที่บันทึกใน visit (คิวห้องใดก็ได้ / ovst_service_time) ทุกคนจึงมีจุดกลับบ้าน
const HOME_REQ = ['opd_dep_queue.queue_datetime', 'opd_dep_queue.finish_datetime', 'opd_dep_queue.depcode', 'opd_dep_queue.vn'];
const HOME_AT = `(SELECT MAX(q.queue_datetime) FROM opd_dep_queue q JOIN kskdepartment kh ON kh.depcode = q.depcode
  WHERE q.vn = o.vn AND kh.department LIKE '%กลับบ้าน%')`;
const LAST_QUEUE = '(SELECT MAX(COALESCE(q.finish_datetime, q.accept_datetime, q.queue_datetime)) FROM opd_dep_queue q WHERE q.vn = o.vn)';
const LAST_SVC = '(SELECT MAX(COALESCE(s.service_end_datetime, s.service_begin_datetime)) FROM ovst_service_time s WHERE s.vn = o.vn)';

// ระยะเวลาระหว่าง 2 จุด (นาที) · ติดลบ = เวลาทับซ้อน · เกิน 24 ชม. = ลงข้อมูลผิด
function span(from, to) {
  if (from === null || to === null) return { min: null, overlap: false };
  if (to < from) return { min: null, overlap: true };
  if (to - from > 1440) return { min: null, overlap: false };
  return { min: Math.round((to - from) * 60) / 60, overlap: false };
}
const firstOf = (...xs) => { for (const x of xs) if (x !== null && x !== undefined) return x; return null; };

// แหล่งเวลาจ่ายยา เรียงจาก 'ใกล้เวลาจ่ายยาจริงที่สุด' ไปหา 'ใกล้เคียง'
const DRUG_OPTIONS = {
  // เฉพาะเวลาที่ "จ่ายยาให้ผู้ป่วยจริง" เท่านั้น (ไม่ใช้ คีย์ยา / ตรวจใบสั่งยา / ตรวจสอบยา ซึ่งเป็นขั้นก่อนจ่าย)
  // rx_dispenser_type_id: 1=ผู้บันทึกรายการใบสั่งยา 2=ผู้จัดยา 3=ผู้ตรวจสอบยา 4=ผู้จ่ายยา
  rx_dispenser:     { label: 'ผู้จ่ายยาบันทึกจ่าย (rx_dispenser_detail type 4 ผู้จ่ายยา → rx_dispenser_datetime)', short: 'ผู้จ่ายยา',
                      requires: ['rx_dispenser_detail.rx_dispenser_datetime', 'rx_dispenser_detail.rx_dispenser_type_id'],
                      expr: '(SELECT MIN(d.rx_dispenser_datetime) FROM rx_dispenser_detail d WHERE d.vn = o.vn AND d.rx_dispenser_type_id = 4)' },
  rx_dispense:      { label: 'กดจ่ายยา (rx_stat.dispense_datetime)', short: 'กดจ่ายยา',
                      requires: ['rx_stat.dispense_datetime'], expr: '(SELECT MAX(r.dispense_datetime) FROM rx_stat r WHERE r.vn = o.vn)' },
  opitem_pay:       { label: 'บันทึกจ่ายยา (opitemrece_pay.pay_datetime)', short: 'บันทึกจ่ายยา',
                      requires: ['opitemrece_pay.pay_datetime', 'opitemrece_pay.vn'], expr: '(SELECT MAX(pp.pay_datetime) FROM opitemrece_pay pp WHERE pp.vn = o.vn)' },
  svc_dispense_end: { label: 'ออกจากจุดจ่ายยา (ovst_service_time OPD-RX-DISPENSE เวลาสิ้นสุด)', short: 'จุดจ่ายยา-สิ้นสุด',
                      requires: SVC, expr: svc('MAX', 'service_end_datetime', 'OPD-RX-DISPENSE') },
  svc_dispense_begin: { label: 'เข้าจุดจ่ายยา (ovst_service_time OPD-RX-DISPENSE เวลาเริ่ม)', short: 'จุดจ่ายยา-เริ่ม',
                      requires: SVC, expr: svc('MIN', 'service_begin_datetime', 'OPD-RX-DISPENSE') },
};
const getDrugSources = () => Object.keys(DRUG_OPTIONS);

// ตาราง ER (ใช้ตรวจว่ามีในฐานข้อมูลหรือไม่)
const ER_TABLES = ['er_regist.vn', 'er_regist.enter_er_time', 'er_regist.triage_datetime', 'er_regist.doctor_tx_time',
  'er_regist.finish_time', 'er_regist.leave_datetime', 'er_regist_triage_history.assessment_datetime', 'er_emergency_level.er_emergency_level_name',
  'lab_head.vn', 'lab_head.report_date', 'lab_head.report_time'];
// visit ที่ลงทะเบียนห้องฉุกเฉิน (มีแถวใน er_regist) = ผู้ป่วย ER -> แยกไปเมนู ER ไม่นับใน OPD
const NOT_ER = 'NOT EXISTS (SELECT 1 FROM er_regist e WHERE e.vn = o.vn)';

// ช่วงเวลาที่เกิน 24 ชม. ถือว่าลงวันที่/เวลาผิด ไม่นำมาคิด
const MAX_VALID_MIN = 1440;
// คนไข้มียาหรือไม่ = มีรายการใน opitemrece หมวดค่ายา (income) 03, 04, 17 · ไม่มียา -> เวลาจ่ายยา = 0
//   03 ค่ายาและสารอาหารทางเส้นเลือด · 04 ค่ายากลับบ้าน · 17 ค่ายานอกบัญชียาหลักแห่งชาติ
const DRUG_INCOME = ['03', '04', '17'];
const HAS_DRUG_REQ = ['opitemrece.vn', 'opitemrece.income'];
const HAS_DRUG_EXPR = `(CASE WHEN EXISTS (SELECT 1 FROM opitemrece i WHERE i.vn = o.vn AND i.income IN (${DRUG_INCOME.map((c) => `'${c}'`).join(',')})) THEN 1 ELSE 0 END)`;
const hasDrugCol = (have) => (HAS_DRUG_REQ.every((r) => have.has(r)) ? HAS_DRUG_EXPR : '1');

// ---------- investigation (checkbox "ไม่นับคนที่มี investigation") ----------
// มีรายการใดรายการหนึ่งใน visit นี้ = ตัดออก · ตารางที่ไม่มีในฐานข้อมูลจะข้ามไป
// การวัด/ตรวจพื้นฐานที่ทำแทบทุกคน (O2 sat, วัดสายตา, ความดันลูกตา, ตรวจช่องปาก) บันทึกปนอยู่ในตารางหัตถการ ไม่นับเป็นหัตถการ
const BASIC_OPER = ['%o2 sat%', '%วัดสายตา%', '%ค่าสายตา%', '%ความดันลูกตา%', '%ตาบอดสี%', '%สมรรถภาพการมองเห็น%'];
const BASIC_DENTAL = ['ตรวจ%', 'ติดตามการรักษา%', 'ให้คำแนะนำ%', 'สอน%'];
const notLike = (col, list) => list.map((x) => `LOWER(COALESCE(${col}, '')) NOT LIKE '${x}'`).join(' AND ');
const INVEST = [
  { kind: 'lab', requires: ['lab_head.vn'], cond: 'EXISTS (SELECT 1 FROM lab_head z WHERE z.vn = o.vn)' },
  // xray_report = X-ray / CT / Ultrasound / Mammogram ทุกรายการที่สั่ง
  { kind: 'xray', requires: ['xray_report.vn'], cond: 'EXISTS (SELECT 1 FROM xray_report z WHERE z.vn = o.vn)' },
  { kind: 'xray', requires: ['xray_head.vn'], cond: 'EXISTS (SELECT 1 FROM xray_head z WHERE z.vn = o.vn)' },
  { kind: 'proc', requires: ['doctor_operation.vn', 'doctor_operation.er_oper_code', 'er_oper_code.er_oper_code', 'er_oper_code.name'],
    cond: `EXISTS (SELECT 1 FROM doctor_operation z LEFT JOIN er_oper_code c ON c.er_oper_code = z.er_oper_code WHERE z.vn = o.vn AND ${notLike('c.name', BASIC_OPER)})` },
  { kind: 'proc', requires: ['dtmain.vn', 'dtmain.tmcode', 'dttm.code', 'dttm.name'],
    cond: `EXISTS (SELECT 1 FROM dtmain z LEFT JOIN dttm c ON c.code = z.tmcode WHERE z.vn = o.vn AND ${notLike('c.name', BASIC_DENTAL)})` },
  { kind: 'proc', requires: ['health_med_service.vn', 'health_med_service.health_med_service_id', 'health_med_service_operation.health_med_service_id'],
    cond: 'EXISTS (SELECT 1 FROM health_med_service z JOIN health_med_service_operation c ON c.health_med_service_id = z.health_med_service_id WHERE z.vn = o.vn)' },
  { kind: 'proc', requires: ['physic_list.vn'], cond: 'EXISTS (SELECT 1 FROM physic_list z WHERE z.vn = o.vn)' },
  { kind: 'proc', requires: ['operation_list.vn'], cond: 'EXISTS (SELECT 1 FROM operation_list z WHERE z.vn = o.vn)' },
  // หมวดค่ารักษา 11 = ค่าทำหัตถการ และวิสัญญี
  { kind: 'proc', requires: ['opitemrece.vn', 'opitemrece.income'], cond: "EXISTS (SELECT 1 FROM opitemrece z WHERE z.vn = o.vn AND z.income = '11')" },
];
const INVEST_KINDS = ['lab', 'xray', 'proc'];
// เงื่อนไข SQL ของแต่ละกลุ่ม ตามตารางที่มีจริง · ไม่มีตารางเลย = เป็นเท็จเสมอ
const investCond = (have, kind) => {
  const c = INVEST.filter((x) => x.kind === kind && x.requires.every((r) => have.has(r))).map((x) => x.cond);
  return c.length ? `(${c.join(' OR ')})` : '(1 = 0)';
};
function countInvest(list) {
  const m = { total: list.length };
  for (const k of INVEST_KINDS) m[k] = list.filter((x) => x[k]).length;
  return m;
}

const OVER_LIMIT_MIN = 120; // เกิน 2 ชั่วโมง = สีแดง
const MAX_ROWS = 20000;

let haveCols = null; // cache ตาราง.คอลัมน์ ที่มีจริงในฐานข้อมูล

function resetDetection() { haveCols = null; }

async function loadColumns(run) {
  if (haveCols) return haveCols;
  const all = [NURSE, DOCTOR, ...Object.values(DRUG_OPTIONS), { requires: ER_TABLES }, { requires: HAS_DRUG_REQ }, { requires: QUEUE_TABLES }, { requires: POST_REQ }, { requires: RXQ_REQ }, { requires: BILL_REQ }, ...INVEST].flatMap((x) => x.requires);
  const tables = [...new Set(all.map((x) => x.split('.')[0]))];
  let cols = [];
  try {
    cols = await run(
      `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_name IN (${tables.map(() => '?').join(',')})`,
      tables
    );
  } catch { cols = []; }
  haveCols = new Set(cols.map((r) => {
    const t = r.t ?? r.T ?? r.TABLE_NAME ?? r.table_name;
    const c = r.c ?? r.C ?? r.COLUMN_NAME ?? r.column_name;
    return `${String(t).toLowerCase()}.${String(c).toLowerCase()}`;
  }));
  return haveCols;
}

async function detectSources(run) {
  const have = await loadColumns(run);
  const ok = (x) => x.requires.every((r) => have.has(r));
  const drug = getDrugSources().map((id) => ({ id, ...DRUG_OPTIONS[id], available: ok(DRUG_OPTIONS[id]) }));
  return {
    nurse: ok(NURSE) ? NURSE : null,
    doctor: ok(DOCTOR) ? DOCTOR : null,
    drug, // ตามลำดับความสำคัญ (รวมตัวที่ไม่มีในฐานข้อมูล เพื่อแสดงใน About)
  };
}

function countUsage(list) {
  const m = {};
  for (const r of list) if (r.drug_src) m[r.drug_src] = (m[r.drug_src] || 0) + 1;
  return m;
}

function sourcesInfo(src) {
  return {
    nurse: src.nurse ? src.nurse.label : null,
    doctor: src.doctor ? src.doctor.label : null,
    drug: src.drug.map((d) => ({ id: d.id, label: d.label, short: d.short, available: d.available })),
  };
}

// ---------- validators (ใช้ทั้งเชื่อมตรงและผ่าน BMS API) ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function checkDate(d) {
  if (!DATE_RE.test(d || '')) throw Object.assign(new Error('รูปแบบวันที่ไม่ถูกต้อง'), { status: 400 });
  return d;
}
function checkDep(d) {
  if (!d) return '';
  if (!/^[A-Za-z0-9_\-]{1,20}$/.test(d)) throw Object.assign(new Error('รหัสจุดบริการไม่ถูกต้อง'), { status: 400 });
  return d;
}

// ---------- time helpers ----------
// คืนค่าเป็นนาทีนับจาก 00:00 ของ vstdate (รองรับทั้ง TIME และ DATETIME)
function toMinutes(val, vstdate) {
  if (val === null || val === undefined || val === '') return null;
  const s = val instanceof Date ? val.toISOString().replace('T', ' ') : String(val);
  const tm = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!tm) return null;
  let min = Number(tm[1]) * 60 + Number(tm[2]) + Number(tm[3] || 0) / 60;
  const dm = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (dm && vstdate && dm[1] !== vstdate) {
    const diffDays = Math.round((Date.parse(dm[1]) - Date.parse(vstdate)) / 86400000);
    min += diffDays * 1440;
  }
  return min;
}
function hhmm(val) {
  if (val === null || val === undefined || val === '') return null;
  const s = val instanceof Date ? val.toISOString() : String(val);
  const tm = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return tm ? tm[1].padStart(2, '0') + ':' + tm[2] + ':' + (tm[3] || '00') : null;
}
// ปัดเป็นวินาที (ค่าหน่วยนาที)
const roundSec = (min) => Math.round(min * 60) / 60;
function avg(arr) {
  const v = arr.filter((x) => x !== null && Number.isFinite(x));
  return v.length ? roundSec(v.reduce((a, b) => a + b, 0) / v.length) : null;
}

// ---------- ห้องที่ไม่นับเวลา (เช่น ห้องให้เลือด / หัตถการ ที่ใช้เวลานานแน่นอน) ----------
// บันทึกไว้ที่ data/config.json (excludedDeps) ใช้ร่วมกันทุกเครื่อง · ตัดออกจากเมนู OPD ทั้งหมด
const config = require('./config');
function getExcluded() {
  const list = config.load().excludedDeps;
  return Array.isArray(list) ? list.filter((d) => /^[A-Za-z0-9_-]{1,20}$/.test(d)) : [];
}
function excludeCond() {
  const list = getExcluded();
  return list.length ? { sql: ` AND (o.main_dep IS NULL OR o.main_dep NOT IN (${list.map(() => '?').join(',')}))`, params: list } : { sql: '', params: [] };
}
async function allDepartments(run) {
  const rows = await run('SELECT depcode, department FROM kskdepartment ORDER BY department');
  return { departments: rows.map((r) => ({ depcode: String(r.depcode).trim(), department: r.department || r.depcode })), excluded: getExcluded() };
}
async function setExcluded(run, { deps }) {
  if (!Array.isArray(deps)) throw Object.assign(new Error('ข้อมูลไม่ถูกต้อง'), { status: 400 });
  const list = [...new Set(deps.map((d) => String(d).trim()))].filter((d) => /^[A-Za-z0-9_-]{1,20}$/.test(d)).slice(0, 500);
  config.save({ ...config.load(), excludedDeps: list });
  return { excluded: list };
}

// ---------- queries ----------
// เฉพาะผู้ป่วยนัด: มีใบนัด (oapp) ของ HN นี้ ที่วันนัดตรงกับวันที่มารับบริการ
const APPT_COND = 'EXISTS (SELECT 1 FROM oapp a WHERE a.hn = o.hn AND a.nextdate = o.vstdate)';
const isAppt = (v) => v === true || v === 1 || v === '1' || v === 'true';

async function departments(run, { start, end, appt, noInv }) {
  checkDate(start); checkDate(end);
  const have = await loadColumns(run);
  const ex = excludeCond();
  const rows = await run(
    `SELECT o.main_dep AS depcode, k.department AS department, COUNT(*) AS cnt
       FROM ovst o LEFT JOIN kskdepartment k ON k.depcode = o.main_dep
      WHERE o.vstdate BETWEEN ? AND ? AND o.main_dep IS NOT NULL${isAppt(appt) ? ' AND ' + APPT_COND : ''}${have.has('er_regist.vn') ? ' AND ' + NOT_ER : ''}${ex.sql}${isAppt(noInv) ? INVEST_KINDS.map((k) => ' AND NOT ' + investCond(have, k)).join('') : ''}
      GROUP BY o.main_dep, k.department
      ORDER BY k.department`,
    [start, end, ...ex.params]
  );
  return rows.map((r) => ({ depcode: r.depcode, department: r.department || `(${r.depcode})`, count: Number(r.cnt) }));
}

// noInv = ตัด visit ที่มี Lab / X-ray / CT / Ultrasound / หัตถการ ออก
// fromScreen = ไม่ใช้เวลาเปิด visit เลย · เริ่มนับที่เวลาเริ่มซักประวัติของจุดบริการ
async function visits(run, { start, end, dep, appt, fromScreen, noInv, cutDep, q }) {
  checkDate(start); checkDate(end); dep = checkDep(dep);
  fromScreen = isAppt(fromScreen); noInv = isAppt(noInv);
  const src = await detectSources(run);
  const drugs = src.drug.filter((d) => d.available);
  const drugCols = drugs.map((d, i) => `${d.expr} AS drug_${i}`).join(', ');
  const params = [start, end];
  let where = 'o.vstdate BETWEEN ? AND ?';
  if (isAppt(appt)) where += ' AND ' + APPT_COND;
  const ex = excludeCond();
  if (ex.sql) { where += ex.sql; params.push(...ex.params); }
  if ((await loadColumns(run)).has('er_regist.vn')) where += ' AND ' + NOT_ER;
  if (dep) { where += ' AND o.main_dep = ?'; params.push(dep); }
  // ค้นหาด้วย HN / ชื่อ / นามสกุลจริง (ฝั่งเซิร์ฟเวอร์ เพราะหน้าเว็บได้ข้อมูลที่ปิดบังแล้ว) · หลายคำ = ต้องตรงทุกคำ
  const words = String(q || '').trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 4);
  for (const w of words) {
    const like = '%' + w.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where += " AND (o.hn LIKE ? OR p.fname LIKE ? OR p.lname LIKE ? OR CONCAT(COALESCE(p.pname, ''), COALESCE(p.fname, '')) LIKE ?)";
    params.push(like, like, like, like);
  }
  const have = await loadColumns(run);
  const depScreen = fromScreen && src.nurse && have.has('ovst_service_time.depcode');
  const rows = await run(
    `SELECT o.vn, o.hn, o.vstdate, o.vsttime, o.main_dep, k.department,
            p.pname, p.fname, p.lname,
            ${src.nurse ? src.nurse.expr : 'NULL'} AS nurse_time, ${src.doctor ? src.doctor.expr : 'NULL'} AS doctor_time,
            ${src.nurse ? NURSE_END : 'NULL'} AS nurse_end, ${src.doctor ? DOCTOR_END : 'NULL'} AS doctor_end,
            ${QUEUE_TABLES.every((c) => have.has(c)) ? NURSE_QUEUE : 'NULL'} AS nurse_queue,
            ${POST_REQ.every((c) => have.has(c)) ? POST_DONE : 'NULL'} AS post_done,
            ${RXQ_REQ.every((c) => have.has(c)) ? RX_QUEUE : 'NULL'} AS rx_queue_at,
            ${SVC.every((c) => have.has(c)) ? FIN_SVC : 'NULL'} AS fin_svc, ${BILL_REQ.every((c) => have.has(c)) ? FIN_BILL : 'NULL'} AS fin_bill,
            ${SVC.every((c) => have.has(c)) ? RX_CHECK : 'NULL'} AS rx_check,
            ${HOME_REQ.every((c) => have.has(c)) ? `${HOME_AT} AS home_at, ${LAST_QUEUE} AS last_queue,` : 'NULL AS home_at, NULL AS last_queue,'}
            ${SVC.every((c) => have.has(c)) ? LAST_SVC : 'NULL'} AS last_svc,
            ${SVC.every((c) => have.has(c)) ? `${svc('MIN', 'service_begin_datetime', 'OPD-RX-DISPENSE')} AS disp_begin, ${svc('MAX', 'service_end_datetime', 'OPD-RX-DISPENSE')} AS disp_end, ${svc('MIN', 'service_begin_datetime', 'OPD-FINANCE')} AS fin_begin` : 'NULL AS disp_begin, NULL AS disp_end, NULL AS fin_begin'},
            ${depScreen ? `${NURSE_DEP} AS nurse_dep, ${NURSE_DEP_END} AS nurse_dep_end,` : ''}
            ${noInv ? INVEST_KINDS.map((k) => `CASE WHEN ${investCond(have, k)} THEN 1 ELSE 0 END AS inv_${k},`).join('\n            ') : ''}
            ${hasDrugCol(have)} AS has_drug${drugCols ? ', ' + drugCols : ''}
       FROM ovst o
       LEFT JOIN patient p ON p.hn = o.hn
       LEFT JOIN kskdepartment k ON k.depcode = o.main_dep
      WHERE ${where}
      ORDER BY o.vstdate, o.vsttime
      LIMIT ${MAX_ROWS}`,
    params
  );

  // แยก visit ที่มี investigation ออก (เก็บไว้นับจำนวนที่ตัดออก)
  const hasInv = (r) => INVEST_KINDS.some((k) => Number(r['inv_' + k]) === 1);
  const invCut = noInv ? rows.filter(hasInv).map((r) => ({ depcode: r.main_dep, ...Object.fromEntries(INVEST_KINDS.map((k) => [k, Number(r['inv_' + k]) === 1])) })) : [];
  const list = (noInv ? rows.filter((r) => !hasInv(r)) : rows).map((r) => {
    const vstdate = String(r.vstdate).slice(0, 10);
    const td = toMinutes(r.doctor_time, vstdate);
    // ซักประวัติ: OPD-SCREEN · ไม่มี (ห้องแผนไทย/กายภาพ) ใช้เวลารับคิวห้องตรวจ
    const nurseQ = !present(r.nurse_time) && present(r.nurse_queue);
    let nurseVal = nurseQ ? r.nurse_queue : r.nurse_time, nurseEnd = r.nurse_end;
    let nurseSrc = nurseQ ? 'รับคิวห้องตรวจ' : null;
    let t0 = toMinutes(r.vsttime, vstdate);
    if (fromScreen) {
      // ซักประวัติที่จุดบริการของ visit ก่อน · ไม่มี ใช้รอบแรกสุดของ visit
      // ที่เริ่มหลังแพทย์ตรวจแล้ว (เช่น ซักที่ "หลังพบแพทย์") ใช้เป็นจุดเริ่มไม่ได้ จะทำให้เวลารวมสั้นเกินจริง
      const usable = (v) => present(v) && (td === null || toMinutes(v, vstdate) <= td);
      if (usable(r.nurse_dep)) { nurseVal = r.nurse_dep; nurseEnd = r.nurse_dep_end; nurseSrc = null; }
      else if (usable(nurseVal)) { if (!nurseQ && depScreen) nurseSrc = 'ซักที่จุดอื่น'; }
      else { nurseVal = null; nurseEnd = null; nurseSrc = null; }
      t0 = toMinutes(nurseVal, vstdate); // ไม่มีเวลาซักประวัติ = ไม่มีจุดเริ่ม ไม่คิดเวลารวม
    }
    const tn = toMinutes(nurseVal, vstdate);
    const tnE = toMinutes(nurseEnd, vstdate), tdE = toMinutes(r.doctor_end, vstdate);
    // จ่ายยา: ใช้แหล่งแรกที่มีค่าของรายนี้
    const di = drugs.findIndex((_, i) => r['drug_' + i] !== null && r['drug_' + i] !== undefined && r['drug_' + i] !== '');
    const drugVal = di >= 0 ? r['drug_' + di] : null;
    const tr = toMinutes(drugVal, vstdate);
    const noDrug = drugVal === null && Number(r.has_drug) === 0; // ไม่มียา และไม่มีเวลาจ่ายยา
    const diff = (t) => (t0 !== null && t !== null && t >= t0 && t - t0 <= MAX_VALID_MIN ? roundSec(t - t0) : null);
    // ไม่มียา: จบที่แพทย์ตรวจเสร็จ (หรือจุดสุดท้ายที่มี)
    // เริ่มนับที่ซักประวัติ: ต้องมีจุดถัดไปจึงจะมีเวลารวม (ไม่เช่นนั้นจะได้ 0 นาที)
    const ends = [fromScreen ? null : tn, td, tr, noDrug ? toMinutes(r.doctor_end, vstdate) : null].filter((x) => diff(x) !== null);
    const total = ends.length ? diff(Math.max(...ends)) : null;
    return {
      vn: maskId(r.vn), hn: maskId(r.hn), vstdate, vsttime: hhmm(r.vsttime), start_time: fromScreen ? hhmm(nurseVal) : hhmm(r.vsttime),
      depcode: r.main_dep, department: r.department || (r.main_dep ? `(${r.main_dep})` : '-'),
      ptname: maskFullName(r.pname, r.fname, r.lname),
      nurse_time: hhmm(nurseVal), nurse_src: nurseSrc, doctor_time: hhmm(r.doctor_time), drug_time: hhmm(drugVal), drug_src: di >= 0 ? drugs[di].short : null, no_drug: noDrug,
      // ตัวเลขเล็กใต้เวลา = ระยะเวลาของแต่ละช่วง
      //   ซักประวัติ = มาถึง -> เริ่มซักประวัติ
      //   แพทย์      = ซักประวัติเสร็จ -> แพทย์เริ่มตรวจ (ไม่มีเวลาเสร็จ ใช้เวลาเริ่มซักประวัติ / มาถึง)
      //   หลังพบแพทย์ = แพทย์ตรวจเสร็จ -> หลังพบแพทย์บันทึก (ไม่มีเวลาเสร็จ ใช้เวลาเริ่มตรวจ)
      //   ออกคิวรับยา = หลังพบแพทย์บันทึก -> ออกคิวรับยา · ไม่มีบันทึกหลังพบแพทย์ ใช้แพทย์ตรวจเสร็จ / เริ่มตรวจ
      //   จ่ายยา     = ออกคิวรับยา -> ได้รับยา · ไม่มีคิว ใช้หลังพบแพทย์บันทึก · ไม่มีทั้งคู่ ใช้แพทย์ตรวจเสร็จ / เริ่มตรวจ / ซักประวัติ / มาถึง
      ...(() => {
        const tp = toMinutes(r.post_done, vstdate), tq = toMinutes(r.rx_queue_at, vstdate);
        const sd = span(firstOf(tnE, tn, t0), td);
        const sp = span(firstOf(tdE, td), tp);
        const sr = span(firstOf(tq, tp, tdE, td, tnE, tn, t0), tr);
        const sq = span(firstOf(tp, tdE, td), tq);
        // ห้องการเงิน: มียา = ห้องยาส่งไปการเงิน (จ่ายยาก่อน = จากเวลาจ่ายยา · จ่ายเงินก่อนรับยา = จากตรวจสอบยาเสร็จ / ออกคิวรับยา)
        //              ไม่มียา = จากหลังพบแพทย์บันทึก (ไม่มี ใช้แพทย์ตรวจเสร็จ / เริ่มตรวจ)
        const finRaw = present(r.fin_svc) ? r.fin_svc : present(r.fin_bill) ? r.fin_bill : null;
        const tf = toMinutes(finRaw, vstdate), tc = toMinutes(r.rx_check, vstdate);
        const before = (t) => (t !== null && tf !== null && t <= tf ? t : null);
        const finFrom = noDrug
          ? (tp !== null ? [tp, 'หลังพบแพทย์บันทึก'] : tdE !== null ? [tdE, 'แพทย์ตรวจเสร็จ'] : td !== null ? [td, 'แพทย์เริ่มตรวจ'] : tnE !== null ? [tnE, 'ซักประวัติเสร็จ'] : tn !== null ? [tn, 'เริ่มซักประวัติ'] : [t0, 'มาถึง'])
          : before(tr) !== null ? [tr, 'จ่ายยา'] : before(tc) !== null ? [tc, 'ตรวจสอบยาเสร็จ'] : before(tq) !== null ? [tq, 'ออกคิวรับยา']
          : tr !== null ? [tr, 'จ่ายยา'] : [firstOf(tp, tdE, td), tp !== null ? 'หลังพบแพทย์บันทึก' : 'แพทย์ตรวจ'];
        const sf = span(finFrom[0], tf);
        return {
          fin_time: hhmm(finRaw), wait_fin: sf.min, fin_from: finFrom[1], fin_overlap: sf.overlap, fin_src: present(r.fin_svc) ? null : finRaw ? 'ใบเสร็จ' : null,
          queue_time: noDrug ? null : hhmm(r.rx_queue_at), wait_queue: noDrug ? null : sq.min, queue_overlap: noDrug ? false : sq.overlap,
          queue_from: tp !== null ? 'หลังพบแพทย์บันทึก' : tdE !== null ? 'แพทย์ตรวจเสร็จ' : 'แพทย์เริ่มตรวจ',
          post_time: hhmm(r.post_done), wait_post: sp.min, post_from: tdE !== null ? 'แพทย์ตรวจเสร็จ' : 'แพทย์เริ่มตรวจ', post_overlap: sp.overlap,
          wait_nurse: fromScreen ? null : diff(tn), wait_doctor: sd.min, wait_drug: noDrug ? 0 : sr.min,
          doctor_from: tnE !== null ? 'ซักประวัติเสร็จ' : tn !== null ? 'เริ่มซักประวัติ' : 'มาถึง',
          drug_from: tq !== null ? 'ออกคิวรับยา' : tp !== null ? 'หลังพบแพทย์บันทึก' : tdE !== null ? 'แพทย์ตรวจเสร็จ' : td !== null ? 'แพทย์เริ่มตรวจ' : tnE !== null ? 'ซักประวัติเสร็จ' : tn !== null ? 'เริ่มซักประวัติ' : 'มาถึง',
          doctor_overlap: sd.overlap, drug_overlap: sr.overlap,
          nurse_end: hhmm(nurseEnd), doctor_end: hhmm(r.doctor_end),
          // popup ไทม์ไลน์: ช่วงรับบริการที่จุดจ่ายยา / การเงิน (OPD-RX-DISPENSE, OPD-FINANCE เริ่ม–เสร็จ)
          disp_begin: hhmm(r.disp_begin), disp_end: hhmm(r.disp_end), fin_begin: present(r.fin_svc) ? hhmm(r.fin_begin) : null,
          // กลับบ้าน: ส่งคิวห้องกลับบ้าน · ไม่มี = เวลาสุดท้ายที่บันทึก (home_src บอกที่มา)
          ...(() => {
            if (present(r.home_at)) return { home_time: hhmm(r.home_at), home_src: null };
            const a = toMinutes(r.last_queue, vstdate), b = toMinutes(r.last_svc, vstdate);
            const last = a === null ? r.last_svc : b === null ? r.last_queue : a >= b ? r.last_queue : r.last_svc;
            return { home_time: hhmm(last), home_src: present(last) ? 'last' : 'none' };
          })(),
        };
      })(),
      total_min: total, complete: tr !== null || noDrug, over: total !== null && total > OVER_LIMIT_MIN,
    };
  });

  // สรุปค่าเฉลี่ยรายจุดบริการ + ทั้งหมด
  const groups = new Map();
  for (const v of list) {
    if (!groups.has(v.depcode)) groups.set(v.depcode, { depcode: v.depcode, department: v.department, items: [] });
    groups.get(v.depcode).items.push(v);
  }
  const summarize = (items) => ({
    count: items.length,
    avg_nurse: avg(items.map((x) => x.wait_nurse)),
    avg_doctor: avg(items.map((x) => x.wait_doctor)),
    avg_post: avg(items.map((x) => x.wait_post)),
    avg_queue: avg(items.map((x) => x.wait_queue)),
    avg_fin: avg(items.map((x) => x.wait_fin)),
    avg_drug: avg(items.map((x) => (x.no_drug ? null : x.wait_drug))),
    avg_total: avg(items.map((x) => x.total_min)),
    over_count: items.filter((x) => x.over).length,
    no_start: items.filter((x) => !x.start_time).length,
  });
  const byDep = [...groups.values()]
    .map((g) => ({ depcode: g.depcode, department: g.department, ...summarize(g.items) }))
    .sort((a, b) => b.count - a.count);

  return {
    rows: list, fromScreen, noInv, invCut: noInv ? countInvest(cutDep ? invCut.filter((x) => x.depcode === cutDep) : invCut) : null,
    summary: { overall: summarize(list), byDep },
    limitMinutes: OVER_LIMIT_MIN,
    truncated: rows.length >= MAX_ROWS,
    sources: sourcesInfo(src),
    drugUsage: countUsage(list),
  };
}

async function dashboard(run, { start, end, dep, appt, fromScreen, noInv }) {
  dep = checkDep(dep);
  const data = await visits(run, { start, end, dep: '', appt, fromScreen, noInv, cutDep: dep });
  const rows = dep ? data.rows.filter((r) => r.depcode === dep) : data.rows;
  // ต่อชั่วโมง: แยก ไม่เกิน 2 ชม. / เกิน 2 ชม. / ยังไม่มีระยะเวลารวม
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0, ok: 0, over: 0, unknown: 0 }));
  for (const r of rows) {
    const h = r.start_time ? Number(r.start_time.slice(0, 2)) : NaN;
    if (h >= 0 && h < 24) {
      const b = hourly[h];
      b.count++;
      if (r.total_min === null) b.unknown++; else if (r.over) b.over++; else b.ok++;
    }
  }
  const byDate = new Map();
  for (const r of rows) byDate.set(r.vstdate, (byDate.get(r.vstdate) || 0) + 1);
  return {
    fromScreen: data.fromScreen, noInv: data.noInv, invCut: data.invCut,
    byDep: data.summary.byDep,
    overall: data.summary.overall,
    selected: dep ? data.summary.byDep.find((d) => d.depcode === dep) || null : null,
    hourly,
    byDate: [...byDate.entries()].sort().map(([date, count]) => ({ date, count })),
    limitMinutes: OVER_LIMIT_MIN,
    sources: data.sources,
    drugUsage: data.drugUsage,
  };
}

// ---------- ห้องฉุกเฉิน (ER) ----------
//   เข้าห้องฉุกเฉิน       = er_regist.enter_er_time (จุดเริ่มนับ)
//   คัดแยก/ซักประวัติ     = er_regist.triage_datetime (ถ้าว่าง ใช้ MIN(er_regist_triage_history.assessment_datetime))
//   แพทย์เริ่มรักษา       = er_regist.doctor_tx_time
//   จ่ายยา                = เหมือน OPD (DRUG_OPTIONS)
//   ออกจาก ER            = er_regist.leave_datetime (ถ้าว่าง ใช้ finish_time)
// ไม่ใช้: ovst_service_time OPD-ER (เวลาเปิด-ปิด chart), er_nursing_detail.arrive_time (ว่าง), opdscreen.begintime
function dayTag(val, vstdate) {
  const m = String(val || '').match(/(\d{4}-\d{2}-\d{2})/);
  if (!m || m[1] === vstdate) return '';
  const n = Math.round((Date.parse(m[1]) - Date.parse(vstdate)) / 86400000);
  return n ? ` (${n > 0 ? '+' : ''}${n} วัน)` : '';
}
const timeLabel = (val, vstdate) => (hhmm(val) ? hhmm(val) + dayTag(val, vstdate) : null);
const present = (v) => v !== null && v !== undefined && v !== '';
// เวลาออก/จบเคส ที่เป็น 00:00:00 พอดี มักเป็นค่าที่ลงแค่วันที่ ไม่ได้ลงเวลา -> ถือว่าไม่มี
const realTime = (v) => present(v) && !/(^|\s|T)00:00:00(\.0+)?$/.test(String(v).trim());

// เกณฑ์ ER แยกจาก OPD ตามระดับคัดแยก
//   Level 1 วิกฤต        = รักษาทันที · คัดแยกภายใน 4 นาที (เข้า ER → คัดแยก)
//   Level 2 ฉุกเฉินเร่งด่วน = พบแพทย์ภายใน 10 นาที (เข้า ER → แพทย์เริ่มรักษา)
//   Level 3 ฉุกเฉินทั่วไป  = ไม่เกิน 2 ชั่วโมง รวมเวลาทำ lab (เข้า ER → ออก/ผล lab ออก อันที่หลังสุด)
//   Level 4-5 / ไม่ระบุระดับ = ไม่เกิน 2 ชั่วโมง (เหมือน Level 3)
const ER_CRITERIA = {
  1: { key: 'triage', target: 4, label: 'คัดแยก ≤ 4 นาที' },
  2: { key: 'doctor', target: 10, label: 'พบแพทย์ ≤ 10 นาที' },
  3: { key: 'total', target: OVER_LIMIT_MIN, label: 'รวม lab ≤ 2 ชม.' },
};
const ER_DEFAULT = { key: 'total', target: OVER_LIMIT_MIN, label: '≤ 2 ชม.' };
function erCriterion(level, m) {
  const c = ER_CRITERIA[Number(level)] || ER_DEFAULT;
  const value = m[c.key];
  return { key: c.key, target: c.target, label: c.label, value: value ?? null, met: value === null || value === undefined ? null : value <= c.target };
}

async function erVisits(run, { start, end }) {
  checkDate(start); checkDate(end);
  const have = await loadColumns(run);
  if (!have.has('er_regist.vn')) throw Object.assign(new Error('ฐานข้อมูลนี้ไม่มีตาราง er_regist'), { status: 404 });
  const src = await detectSources(run);
  const drugs = src.drug.filter((d) => d.available);
  const drugCols = drugs.map((d, i) => `${d.expr} AS drug_${i}`).join(', ');
  const hasHist = have.has('er_regist_triage_history.assessment_datetime');
  const hasLevel = have.has('er_emergency_level.er_emergency_level_name');
  const hasLab = ['vn', 'report_date', 'report_time'].every((c) => have.has('lab_head.' + c));
  const rows = await run(
    `SELECT e.vn, o.hn, e.vstdate, e.enter_er_time, o.vsttime, e.er_emergency_level_id AS level_id,
            ${hasLevel ? 'l.er_emergency_level_name' : 'NULL'} AS level_name,
            p.pname, p.fname, p.lname,
            e.triage_datetime AS triage_main,
            ${hasHist ? '(SELECT MIN(h.assessment_datetime) FROM er_regist_triage_history h WHERE h.vn = e.vn)' : 'NULL'} AS triage_hist,
            e.doctor_tx_time, ${src.doctor ? DOCTOR_END : 'NULL'} AS doctor_end, e.finish_time, e.leave_datetime,
            ${hasLab ? "(SELECT MAX(CONCAT(lh.report_date, ' ', lh.report_time)) FROM lab_head lh WHERE lh.vn = e.vn AND lh.report_date IS NOT NULL AND lh.report_time IS NOT NULL)" : 'NULL'} AS lab_report,
            ${hasLab ? '(SELECT COUNT(*) FROM lab_head lh WHERE lh.vn = e.vn)' : '0'} AS lab_count,
            ${hasDrugCol(have)} AS has_drug${drugCols ? ', ' + drugCols : ''}
       FROM er_regist e
       JOIN ovst o ON o.vn = e.vn
       LEFT JOIN patient p ON p.hn = o.hn
       ${hasLevel ? 'LEFT JOIN er_emergency_level l ON l.er_emergency_level_id = e.er_emergency_level_id' : ''}
      WHERE e.vstdate BETWEEN ? AND ?
      ORDER BY e.vstdate, e.enter_er_time
      LIMIT ${MAX_ROWS}`,
    [start, end]
  );

  const list = rows.map((r) => {
    const vstdate = String(r.vstdate).slice(0, 10);
    const startVal = present(r.enter_er_time) ? r.enter_er_time : r.vsttime;
    const t0 = toMinutes(startVal, vstdate);
    const triageVal = present(r.triage_main) ? r.triage_main : r.triage_hist;
    const di = drugs.findIndex((_, i) => present(r['drug_' + i]));
    const drugVal = di >= 0 ? r['drug_' + di] : null;
    const outVal = realTime(r.leave_datetime) ? r.leave_datetime : realTime(r.finish_time) ? r.finish_time : null;
    const tt = toMinutes(triageVal, vstdate), td = toMinutes(r.doctor_tx_time, vstdate);
    const tr = toMinutes(drugVal, vstdate), to = toMinutes(outVal, vstdate);
    const tl = toMinutes(realTime(r.lab_report) ? r.lab_report : null, vstdate);
    const noDrug = drugVal === null && Number(r.has_drug) === 0;
    const diff = (t) => (t0 !== null && t !== null && t >= t0 && t - t0 <= MAX_VALID_MIN ? roundSec(t - t0) : null);
    // ระยะเวลารวม = เข้า ER ถึงออกจาก ER หรือผล lab ออก (อันที่หลังสุด) · ถ้ายังไม่ออก ใช้จุดสุดท้ายที่มีเวลา
    const outOk = to !== null && diff(to) !== null;
    const labOk = diff(tl) !== null;
    const ends = [tt, td, tr, labOk ? tl : null].filter((x) => diff(x) !== null);
    const total = outOk ? diff(labOk ? Math.max(to, tl) : to) : ends.length ? diff(Math.max(...ends)) : null;
    const crit = erCriterion(r.level_id, { triage: diff(tt), doctor: diff(td), total });
    return {
      vn: maskId(r.vn), hn: maskId(r.hn), vstdate, enter_time: timeLabel(startVal, vstdate),
      ptname: maskFullName(r.pname, r.fname, r.lname),
      level_id: r.level_id, level_name: r.level_name || (r.level_id ? `ระดับ ${r.level_id}` : null),
      triage_time: timeLabel(triageVal, vstdate), triage_src: present(r.triage_main) ? null : present(r.triage_hist) ? 'ประวัติคัดแยก' : null,
      doctor_time: timeLabel(r.doctor_tx_time, vstdate),
      drug_time: timeLabel(drugVal, vstdate), drug_src: di >= 0 ? drugs[di].short : null, no_drug: noDrug,
      lab_time: timeLabel(labOk ? r.lab_report : null, vstdate), lab_min: labOk ? diff(tl) : null, lab_count: Number(r.lab_count || 0),
      lab_after_out: outOk && labOk && tl > to,
      door_doctor: diff(td),
      out_time: timeLabel(outVal, vstdate), out_src: realTime(r.leave_datetime) ? null : realTime(r.finish_time) ? 'จบเคส' : null,
      // ตัวเลขเล็กใต้เวลา = ระยะเวลาของแต่ละช่วง (เหมือน OPD)
      //   คัดแยก   = เข้า ER -> คัดแยก
      //   แพทย์    = คัดแยก -> แพทย์เริ่มรักษา (ER ไม่มีเวลาคัดแยกเสร็จแยก จึงใช้เวลาคัดแยก)
      //   จ่ายยา   = แพทย์ตรวจเสร็จ (OPD-DOCTOR เวลาสิ้นสุด) -> ได้รับยา (ไม่มี ใช้เวลาแพทย์เริ่มรักษา / คัดแยก / เข้า ER)
      //   ออกจาก ER = เข้า ER -> ออก (ระยะเวลารวม)
      ...(() => {
        const tdE = toMinutes(r.doctor_end, vstdate);
        const sd = span(firstOf(tt, t0), td);
        const sr = span(firstOf(tdE, td, tt, t0), tr);
        return {
          wait_triage: diff(tt), wait_doctor: sd.min, wait_drug: noDrug ? 0 : sr.min, out_min: diff(to),
          doctor_from: tt !== null ? 'คัดแยก' : 'เข้า ER',
          drug_from: tdE !== null ? 'แพทย์ตรวจเสร็จ' : td !== null ? 'แพทย์เริ่มรักษา' : tt !== null ? 'คัดแยก' : 'เข้า ER',
          doctor_overlap: sd.overlap, drug_overlap: sr.overlap,
        };
      })(),
      total_min: total, complete: outOk,
      crit, over: crit.met === false, ok: crit.met === true,
    };
  });

  const summarize = (items) => ({
    count: items.length,
    ok_count: items.filter((x) => x.ok).length,
    avg_crit: avg(items.map((x) => x.crit.value)),
    avg_door_doctor: avg(items.map((x) => x.door_doctor)),
    avg_triage: avg(items.map((x) => x.wait_triage)),
    avg_doctor: avg(items.map((x) => x.wait_doctor)),
    avg_drug: avg(items.map((x) => (x.no_drug ? null : x.wait_drug))),
    avg_total: avg(items.map((x) => x.total_min)),
    over_count: items.filter((x) => x.over).length,
  });
  const levels = new Map();
  for (const r of list) {
    const k = r.level_id ?? 0;
    if (!levels.has(k)) levels.set(k, { level_id: r.level_id, level_name: r.level_name || 'ยังไม่ระบุระดับ', items: [] });
    levels.get(k).items.push(r);
  }
  return {
    rows: list,
    summary: {
      overall: summarize(list),
      byLevel: [...levels.values()].sort((a, b) => (a.level_id ?? 99) - (b.level_id ?? 99))
        .map((g) => ({ level_id: g.level_id, level_name: g.level_name, crit: erCriterion(g.level_id, {}), ...summarize(g.items) })),
    },
    limitMinutes: OVER_LIMIT_MIN,
    truncated: rows.length >= MAX_ROWS,
    sources: sourcesInfo(src),
    drugUsage: countUsage(list),
    hasHistory: hasHist,
    hasLab,
  };
}

module.exports = { departments, visits, dashboard, erVisits, allDepartments, setExcluded, getExcluded, resetDetection };
