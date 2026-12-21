// เมนู "การนัดหมาย" → รายชื่อผู้ป่วยนัด (oapp) ของวันที่เลือก
// แยก 2 กลุ่ม: ยังไม่เปิด visit / เปิด visit แล้ว · เรียงตามคิวนัดหมาย (opd_qs_slot) แล้วตามเวลานัด
const { maskId, maskFullName } = require('./mask');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
let colsCache = null;
async function cols(run) {
  if (colsCache) return colsCache;
  const rows = await run(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_name IN ('oapp','opd_qs_slot','opd_queue_slot','oapp_status','clinic','doctor','kskdepartment','ovst')`
  );
  colsCache = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  return colsCache;
}

const hhmm = (t) => (t ? String(t).slice(0, 5) : null);
const clock = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d)) return hhmm(v);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

async function apptList(run, { date }) {
  if (!DATE_RE.test(String(date || ''))) throw Object.assign(new Error('วันที่ไม่ถูกต้อง'), { status: 400 });
  const c = await cols(run);
  const has = (k) => c.has(k);
  const qs = has('oapp.opd_qs_slot_id') && has('opd_qs_slot.queue_slot_number');
  const qslot = has('oapp.opd_queue_slot_id') && has('opd_queue_slot.opd_queue_slot_name');
  const st = has('oapp.oapp_status_id') && has('oapp_status.oapp_status_name');
  const visitVn = has('oapp.visit_vn') ? 'a.visit_vn' : 'NULL';
  // visit ของนัดนี้: visit_vn ที่ HOSxP ผูกไว้ · ไม่มีใช้ visit วันเดียวกันของ HN นี้ (ห้องตรงกับที่นัดก่อน)
  const vnExpr = `COALESCE(NULLIF(${visitVn}, ''), (SELECT v.vn FROM ovst v WHERE v.hn = a.hn AND v.vstdate = a.nextdate
                    ORDER BY (v.main_dep = a.depcode) DESC, v.vsttime LIMIT 1))`;
  const rows = await run(
    `SELECT x.*, v.vsttime, v.oqueue, v.cur_dep, kc.department AS cur_dep_name
       FROM (
         SELECT a.oapp_id, a.hn, a.nexttime, a.depcode, k.department, a.clinic, cl.name AS clinic_name,
                d.name AS doctor_name, a.app_cause, a.note,
                p.pname, p.fname, p.lname,
                ${qs ? 's.queue_slot_number AS qs_no, s.queue_slot_number_int AS qs_int, s.start_time AS qs_start' : 'NULL AS qs_no, NULL::int AS qs_int, NULL::time AS qs_start'},
                ${qslot ? 'q.opd_queue_slot_name AS slot_name, q.opd_queue_slot_start_time AS slot_start' : 'NULL AS slot_name, NULL::time AS slot_start'},
                ${st ? 'a.oapp_status_id AS status_id, os.oapp_status_name AS status_name' : 'NULL::int AS status_id, NULL AS status_name'},
                ${vnExpr} AS vn
           FROM oapp a
           LEFT JOIN kskdepartment k ON k.depcode = a.depcode
           LEFT JOIN clinic cl ON cl.clinic = a.clinic
           LEFT JOIN doctor d ON d.code = a.doctor
           LEFT JOIN patient p ON p.hn = a.hn
           ${qs ? 'LEFT JOIN opd_qs_slot s ON s.opd_qs_slot_id = a.opd_qs_slot_id' : ''}
           ${qslot ? 'LEFT JOIN opd_queue_slot q ON q.opd_queue_slot_id = a.opd_queue_slot_id' : ''}
           ${st ? 'LEFT JOIN oapp_status os ON os.oapp_status_id = a.oapp_status_id' : ''}
          WHERE a.nextdate = ?${st ? ' AND COALESCE(a.oapp_status_id, 1) <> 4' : ''}
       ) x
       LEFT JOIN ovst v ON v.vn = x.vn
       LEFT JOIN kskdepartment kc ON kc.depcode = v.cur_dep
      ORDER BY x.qs_int NULLS LAST, x.qs_start NULLS LAST, x.slot_start NULLS LAST, x.nexttime NULLS LAST, x.oapp_id`,
    [date]
  );
  const out = rows.map((r) => ({
    hn: maskId(r.hn),
    ptname: maskFullName(r.pname, r.fname, r.lname),
    nexttime: hhmm(r.nexttime),
    depcode: r.depcode ? String(r.depcode).trim() : '',
    department: r.department || (r.depcode ? `(${String(r.depcode).trim()})` : '(ไม่ระบุห้อง)'),
    clinic: r.clinic_name || null,
    doctor: r.doctor_name || null,
    cause: r.app_cause || r.note || null,
    qs_no: r.qs_no || null,
    slot_name: r.slot_name || null,
    status: r.status_name || null,
    visited: !!r.vn,
    vn: r.vn ? maskId(r.vn) : null,
    vsttime: hhmm(r.vsttime),
    oqueue: r.oqueue ?? null,
    cur_dep: r.cur_dep_name || (r.cur_dep ? `(${String(r.cur_dep).trim()})` : null),
  }));
  return { date, rows: out };
}

module.exports = { apptList };
