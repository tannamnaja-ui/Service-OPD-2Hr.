// ---------- กราฟเปรียบเทียบระยะเวลารอคอยเฉลี่ย รายวัน / รายเดือน ----------
// ใช้ระยะเวลารวมต่อคน (total_min) ชุดเดียวกับแดชบอร์ด · คำนวณทีละวัน แล้วเก็บผลของวันที่ผ่านไปแล้วไว้ใน data/wait-trend.json
// (ข้อมูล 1 เดือนมีหลายหมื่น visit · คำนวณครั้งแรกช้า ครั้งต่อไปอ่านจากที่เก็บไว้)
//   รายวัน  = 30 วัน ถึงวันที่สิ้นสุดที่เลือก
//   รายเดือน = 12 เดือน ถึงเดือนของวันที่สิ้นสุดที่เลือก
const fs = require('fs');
const path = require('path');
const config = require('./config');
const Q = require('./queries');

const FILE = path.join(config.DATA_DIR, 'wait-trend.json');
const LIMIT = 120;
const DAYS = 30, MONTHS = 12, PARALLEL = 3;
const isTrue = (v) => v === true || v === 1 || v === '1' || v === 'true';

let cache = null;
function store() {
  if (!cache) { try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { cache = {}; } }
  return cache;
}
let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { fs.writeFileSync(FILE, JSON.stringify(cache)); } catch { /* ไม่มีสิทธิ์เขียน = คำนวณใหม่ทุกครั้ง */ } }, 1000);
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };

// วันนี้และเมื่อวานยังมีการบันทึกเพิ่มได้ จึงไม่เก็บ
const keepable = (date) => date < addDays(ymd(new Date()), -1);

// ผลของ 1 วัน แยกตามจุดบริการ: c = ผู้รับบริการ, n = มีระยะเวลารวม, s = ผลรวมนาที, o = เกิน 2 ชม.
async function dayStats(run, key, opts, date) {
  const box = (store()[key] = store()[key] || {});
  if (box[date]) return box[date];
  const d = await Q.visits(run, { start: date, end: date, dep: '', ...opts });
  const out = {};
  for (const r of d.rows) {
    const g = (out[r.depcode || ''] = out[r.depcode || ''] || { c: 0, n: 0, s: 0, o: 0 });
    g.c++;
    if (r.total_min !== null && r.total_min !== undefined) { g.n++; g.s += r.total_min; if (r.over) g.o++; }
  }
  for (const g of Object.values(out)) g.s = Math.round(g.s * 100) / 100;
  if (keepable(date)) { box[date] = out; saveSoon(); }
  return out;
}

// กันคำนวณซ้ำเมื่อมีหลายเครื่องเปิดพร้อมกัน
const inflight = new Map();
function dayOnce(run, key, opts, date) {
  const k = key + '|' + date;
  if (!inflight.has(k)) inflight.set(k, dayStats(run, key, opts, date).finally(() => inflight.delete(k)));
  return inflight.get(k);
}

async function waitTrend(run, { mode, end, dep, appt, fromScreen, noInv }) {
  mode = mode === 'month' ? 'month' : 'day';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(end || ''))) throw Object.assign(new Error('วันที่ไม่ถูกต้อง'), { status: 400 });
  dep = String(dep || '').trim();
  if (dep && !/^[A-Za-z0-9_-]{1,20}$/.test(dep)) throw Object.assign(new Error('จุดบริการไม่ถูกต้อง'), { status: 400 });
  const opts = { appt: isTrue(appt), fromScreen: isTrue(fromScreen), noInv: isTrue(noInv) };
  // ห้องที่ไม่นับเวลาเปลี่ยน = ผลเดิมใช้ไม่ได้ จึงรวมไว้ในคีย์
  const key = [opts.appt ? 'A' : '-', opts.fromScreen ? 'S' : '-', opts.noInv ? 'I' : '-', Q.getExcluded().slice().sort().join(',')].join('|');

  const today = ymd(new Date());
  const last = end > today ? today : end;
  let periods; // [{ label key, dates[] }]
  if (mode === 'day') {
    periods = Array.from({ length: DAYS }, (_, i) => addDays(last, i - DAYS + 1)).map((d) => ({ key: d, dates: [d] }));
  } else {
    const e = parse(last);
    periods = Array.from({ length: MONTHS }, (_, i) => {
      const first = new Date(e.getFullYear(), e.getMonth() - MONTHS + 1 + i, 1);
      const dates = [];
      for (const d = new Date(first); d.getMonth() === first.getMonth() && ymd(d) <= last; d.setDate(d.getDate() + 1)) dates.push(ymd(d));
      return { key: ymd(first).slice(0, 7), dates };
    });
  }

  const all = [...new Set(periods.flatMap((p) => p.dates))];
  const res = new Map();
  for (let i = 0; i < all.length; i += PARALLEL) {
    const part = all.slice(i, i + PARALLEL);
    const got = await Promise.all(part.map((d) => dayOnce(run, key, opts, d)));
    part.forEach((d, j) => res.set(d, got[j]));
  }

  const points = periods.map((p) => {
    const t = { c: 0, n: 0, s: 0, o: 0 };
    for (const d of p.dates) {
      const day = res.get(d) || {};
      for (const [code, g] of Object.entries(day)) {
        if (dep && code !== dep) continue;
        t.c += g.c; t.n += g.n; t.s += g.s; t.o += g.o;
      }
    }
    return { period: p.key, days: p.dates.length, count: t.c, with_total: t.n, over: t.o, avg_total: t.n ? Math.round((t.s / t.n) * 60) / 60 : null };
  });
  const sum = points.reduce((a, p) => ({ n: a.n + p.with_total, s: a.s + (p.avg_total || 0) * p.with_total }), { n: 0, s: 0 });
  return { mode, end: last, dep, points, overall: sum.n ? Math.round((sum.s / sum.n) * 60) / 60 : null, limitMinutes: LIMIT };
}

module.exports = { waitTrend };
