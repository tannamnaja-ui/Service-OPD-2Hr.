(function () {
  const alertEl = document.getElementById('alert');

  // แสดง/ซ่อนรหัสผ่าน
  document.getElementById('btnEye').addEventListener('click', () => {
    const p = document.getElementById('password');
    p.type = p.type === 'password' ? 'text' : 'password';
  });

  // ชื่อโรงพยาบาล + สถานะการเชื่อมต่อฐานข้อมูล
  API.get('/api/info').then((i) => {
    const box = document.getElementById('connStatus');
    const txt = document.getElementById('connText');
    if (!i.configured) { box.className = 'conn-status err'; txt.textContent = 'ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล'; return; }
    const db = i.type === 'postgresql' ? 'postgresql' : 'mysql';
    if (i.connected) { box.className = 'conn-status ok'; txt.textContent = `เชื่อมต่อฐานข้อมูลแล้ว (${db} · ${i.host})`; }
    else { box.className = 'conn-status err'; txt.textContent = `เชื่อมต่อฐานข้อมูลไม่ได้ (${db} · ${i.host})`; }
    if (i.hospname) document.getElementById('hospLine').textContent = `งานผู้ป่วยนอก · ${i.hospname}`;
  }).catch(() => {
    document.getElementById('connStatus').className = 'conn-status err';
    document.getElementById('connText').textContent = 'ไม่สามารถติดต่อเซิร์ฟเวอร์ได้';
  });

  function done(r) {
    API.S.save(r);
    location.href = '/index#visits';
  }

  // ลิงก์จาก Dashboard ที่แนบ ?bms-session-id= มา: ไม่ใช้แล้ว ตัดพารามิเตอร์ทิ้งแล้วให้ login ปกติ
  const url = new URL(location.href);
  const fromDashboard = url.searchParams.has('bms-session-id');
  if (fromDashboard) {
    url.searchParams.delete('bms-session-id');
    history.replaceState(null, '', url.pathname + url.search);
  }
  API.cookie.remove('bms-session-id');
  if (fromDashboard || API.S.kind === 'bms') API.S.clear();

  // ถ้ายังมี session อยู่ ให้เข้าหน้าหลักเลย
  if (API.S.session) {
    API.get('/api/auth/me').then(() => (location.href = '/index#visits')).catch(() => API.S.clear());
  }

  document.getElementById('loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = document.getElementById('btnLogin');
    try {
      const r = await API.busy(btn, () => API.post('/api/auth/login', {
        username: document.getElementById('username').value,
        password: document.getElementById('password').value,
      }));
      done(r);
    } catch (e) {
      API.showAlert(alertEl, e.message, false);
    }
  });

})();
