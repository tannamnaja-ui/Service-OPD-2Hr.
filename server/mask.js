// ปิดบังข้อมูลผู้ป่วยก่อนส่งออกไปหน้าเว็บ
//   HN / VN  : 4 ตัวท้ายเป็น XXXX            เช่น 0012345678 -> 001234XXXX
//   ชื่อ-สกุล : คงคำนำหน้า + ชื่อ, นามสกุลเหลือ 2 ตัวแรก + XXXXXX   เช่น นายสมชาย ใจXXXXXX
function maskId(v) {
  if (v === null || v === undefined) return v;
  const s = String(v).trim();
  if (!s) return s;
  return s.length <= 4 ? 'X'.repeat(s.length) : s.slice(0, -4) + 'XXXX';
}

function maskLname(lname) {
  const s = String(lname || '').trim();
  return s ? Array.from(s).slice(0, 2).join('') + 'XXXXXX' : '';
}

function maskFullName(pname, fname, lname) {
  const first = `${String(pname || '').trim()}${String(fname || '').trim()}`;
  return [first, maskLname(lname)].filter(Boolean).join(' ');
}

module.exports = { maskId, maskLname, maskFullName };
