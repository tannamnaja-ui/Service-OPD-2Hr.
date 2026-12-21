// OPD SLA Monitor — มอนิเตอร์เป้าหมาย 2 ชั่วโมงแบบเรียลไทม์
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('th-TH');
  const alertEl = $('alert');

  // ---------- auth ----------
  if (!API.S.session || !API.S.token) { location.href = '/'; return; }
  API.get('/api/auth/me').catch(() => { API.S.clear(); location.href = '/'; });
  const user = API.S.user || {};
  $('userName').textContent = user.name || '-';
  $('userKind').textContent = 'HOSxP User';
  $('avatar').textContent = (user.name || '?').trim().charAt(0);
  $('btnLogout').onclick = async () => {
    try { await API.post('/api/auth/logout'); } catch { /* ignore */ }
    API.S.clear(); location.href = '/';
  };

  // ---------- tooltip ----------
  const tip = $('tip');
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.style.display = 'none'; return; }
    tip.innerHTML = t.dataset.tip; tip.style.display = 'block';
    tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8) + 'px';
  });

  // ---------- ค่าคงที่การแสดงผล ----------
  const BAND = {
    green: { label: 'ปกติ', icon: '●', cls: 'b-green' },
    yellow: { label: 'เฝ้าระวัง', icon: '◐', cls: 'b-yellow' },
    orange: { label: 'เสี่ยงใกล้เกิน', icon: '▲', cls: 'b-orange' },
    red: { label: 'เกิน SLA', icon: '⛔', cls: 'b-red' },
  };
  const LEVEL = {
    1: { label: 'ระดับ 1 เฝ้าระวัง', cls: 'lv-1' },
    2: { label: 'ระดับ 2 Critical Rescue', cls: 'lv-2' },
    3: { label: 'ระดับ 3 เกิน SLA', cls: 'lv-3' },
  };
  const FLAG = {
    fast: { t: 'Fast Track', c: 'tg-fast', tip: 'ระดับความเร่งด่วน 1–3 (ovst.pt_priority)' },
    appt: { t: 'ผู้ป่วยนัด', c: 'tg-appt', tip: 'มีใบนัด (oapp) วันนี้' },
    refill: { t: 'นัดรับยาซ้ำ', c: 'tg-appt', tip: 'oapp.is_refill' },
    prelab: { t: 'เจาะเลือดล่วงหน้า', c: 'tg-lab', tip: 'สั่ง Lab ก่อนเวลามาถึง และผลออกแล้ว' },
    elder: { t: 'ผู้สูงอายุ 70+', c: 'tg-elder', tip: 'อายุ 70 ปีขึ้นไป' },
    multi: { t: 'หลายแผนก', c: 'tg-multi', tip: 'พบแพทย์มากกว่า 1 แผนก' },
    lab: { t: 'รอผล Lab', c: 'tg-lab', tip: 'มีใบสั่ง Lab ที่ยังไม่ยืนยันผล' },
    xray: { t: 'รอผล X-ray', c: 'tg-lab', tip: 'มีใบสั่ง X-ray ที่ยังไม่ยืนยันผล' },
    early: { t: 'มาก่อนนัด', c: 'tg-gray', tip: 'มาก่อนเวลานัดเกิน 30 นาที — เริ่มนับที่ (เวลานัด − 30 นาที)' },
    lunch: { t: 'ข้ามพักเที่ยง', c: 'tg-gray', tip: 'หยุดนาฬิกาช่วงพักเที่ยงตามที่ตั้งค่า' },
  };
  const PATH_SHORT = { P1: 'P1 Fast Track', P2: 'P2 ทั่วไป', P3: 'P3 Lab/X-ray', P4: 'P4 หลายคลินิก', P5: 'P5 พิเศษ' };
  const flagHtml = (flags) => (flags || []).filter((f) => FLAG[f]).map((f) => `<span class="tag ${FLAG[f].c}" data-tip="${esc(FLAG[f].tip)}">${FLAG[f].t}</span>`).join('');
  const fmtHM = (min) => {
    if (min === null || min === undefined) return '–';
    const m = Math.max(0, Math.floor(min));
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  const fmtMin = (v) => (v === null || v === undefined ? '–' : `${Math.round(v)}`);

  // ---------- state ----------
  let D = null;            // ผลล่าสุดจาก mon_live
  let fetchedAt = 0;
  let settingsInfo = null; // mon_settings_get
  let timer = null, tick = null, countdown = 0;
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const LS = {
    get: (k, def) => { try { const v = localStorage.getItem('mon.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
    set: (k, v) => localStorage.setItem('mon.' + k, JSON.stringify(v)),
  };
  let soundOn = LS.get('sound', true);
  const staff = { flow: LS.get('flow', ''), room: LS.get('room', ''), band: '', q: '' };

  // ---------- เมนู ----------
  const TITLES = { command: 'ผู้บริหาร / หัวหน้างาน', staff: 'คิวปฏิบัติการ (เจ้าหน้าที่)', reasons: 'สาเหตุความล่าช้า (CQI)', settings: 'ตั้งค่าเกณฑ์ SLA' };
  function route() {
    let v = location.hash.slice(1);
    if (!TITLES[v]) v = 'command';
    for (const k of Object.keys(TITLES)) $('view-' + k).classList.toggle('hidden', k !== v);
    document.querySelectorAll('.menu a[data-view]').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
    $('pageTitle').textContent = TITLES[v];
    document.title = `${TITLES[v]} · OPD SLA Monitor`;
    if (v === 'reasons' && !rLoaded) loadReasons();
    if (v === 'settings') renderSettings();
  }
  window.addEventListener('hashchange', route);

  // ---------- ดึงข้อมูล ----------
  async function load() {
    try {
      const d = await API.data('mon_live', {});
      D = d; fetchedAt = Date.now();
      alertEl.classList.remove('show');
      renderAll();
      checkAlerts();
    } catch (e) {
      API.showAlert(alertEl, e.message, false);
    } finally {
      countdown = (D && D.settings.refreshSec) || 60;
    }
  }
  function schedule() {
    clearInterval(timer);
    timer = setInterval(() => {
      countdown--;
      if (countdown <= 0) { countdown = 999; load(); }
      updateSub();
    }, 1000);
    clearInterval(tick);
    tick = setInterval(liveTick, 5000);
  }
  function updateSub() {
    if (!D) return;
    $('pageSub').textContent = `ข้อมูลวันนี้ ณ ${D.now} น. · อัปเดตอัตโนมัติใน ${Math.max(0, countdown)} วินาที · ไม่นับผู้ป่วย ER และห้องที่ตั้งว่าไม่นับเวลา`;
  }
  $('btnRefresh').onclick = () => load();

  // เวลาสะสมเดินหน้าระหว่างรอรอบดึงข้อมูลถัดไป
  const addMin = () => (Date.now() - fetchedAt) / 60000;
  function liveBand(c, el) {
    if (!c.sla) return 'none';
    if (el >= c.sla) return 'red';
    if (el >= c.orangeAt) return 'orange';
    if (el > c.yellowAt) return 'yellow';
    return 'green';
  }
  function liveTick() {
    if (!D) return;
    const add = addMin();
    document.querySelectorAll('[data-live-vn]').forEach((el) => {
      const c = caseMap.get(el.dataset.liveVn);
      if (!c) return;
      const e = c.elapsed + add;
      const b = liveBand(c, e);
      el.querySelector('.t-clock').textContent = fmtHM(e);
      el.querySelector('.t-pct').textContent = `${Math.round((e / c.sla) * 100)}% ของ ${c.sla} นาที`;
      el.querySelector('.t-remain').textContent = e >= c.sla ? `เกินมา ${Math.round(e - c.sla)} นาที` : `เหลือ ${Math.round(c.sla - e)} นาที`;
      el.className = 'sla-timer ' + (BAND[b] ? BAND[b].cls : '');
      el.querySelector('.t-ico').textContent = BAND[b] ? BAND[b].icon : '';
    });
  }

  // ---------- render ทั้งหมด ----------
  let caseMap = new Map();
  function renderAll() {
    caseMap = new Map(D.cases.map((c) => [c.vn, c]));
    updateSub();
    renderCommand();
    renderStaff();
    const nAlert = D.cases.filter((c) => c.level >= 2).length;
    $('navAlert').textContent = nAlert; $('navAlert').classList.toggle('hidden', !nAlert);
    $('navUntag').textContent = D.totals.overUntagged; $('navUntag').classList.toggle('hidden', !D.totals.overUntagged);
  }

  // ---------- 1) ผู้บริหาร ----------
  function kpi(label, value, note, cls = '', attrs = '') {
    return `<div class="kpi ${cls}" ${attrs}><div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-note">${note}</div></div>`;
  }
  function renderCommand() {
    const t = D.totals, s = D.settings;
    const rate = t.slaRate;
    const pass = rate !== null && rate >= s.target;
    $('cmdKpis').innerHTML =
      kpi('ผู้ป่วยอยู่ในระบบขณะนี้', num(t.active), `ยังไม่จบภารกิจ · จบแล้ววันนี้ ${num(t.finished)} ราย${t.stale ? ` · <span data-tip="อยู่ในระบบเกิน ${s.staleMin} นาที น่าจะกลับแล้วแต่ยังไม่ปิดสถานะ">ค้างผิดปกติ ${num(t.stale)}</span>` : ''}`, 'kpi-click', 'data-go="staff" data-b=""') +
      kpi('อัตราจบภายใน SLA วันนี้', rate === null ? '–' : `<span class="${pass ? 'okc-t' : 'bad-t'}">${rate}%</span> <small class="k-target">/ เป้า ${s.target}%</small>`,
        `${pass ? '✓ ผ่านเป้า' : '✗ ต่ำกว่าเป้า'} · จบใน SLA ${num(t.finOk)} จาก ${num(t.slaDen)} ราย · จบใน 2 ชม. ${t.rate2h ?? '–'}%`) +
      kpi('▲ กลุ่มเสี่ยงใกล้เกินเวลา (สีส้ม)', `<span class="c-orange">${num(t.risk)}</span>`, 'คลิกเพื่อดูรายชื่อ', 'kpi-click', 'data-go="staff" data-b="risk"') +
      kpi('⛔ เกินเวลาแล้ว (สีแดง)', `<span class="c-red">${num(t.overNow)}</span>`, `ยังอยู่ในระบบ · ทั้งวันเกิน ${num(t.overAll)} ราย เกินเฉลี่ย ${t.overAvgExceed ?? '–'} นาที`, 'kpi-click', 'data-go="staff" data-b="red"') +
      kpi('📝 รอระบุสาเหตุ', `<span class="${t.overUntagged ? 'c-red' : ''}">${num(t.overUntagged)}</span>`, 'เคสเกิน SLA ที่จบแล้ว ยังไม่บันทึกสาเหตุ', 'kpi-click', 'data-go="staff-breach"');

    // แถบสี
    const tot = Object.values(D.bands).reduce((a, b) => a + b, 0) || 1;
    const order = ['green', 'yellow', 'orange', 'red'];
    $('bandBar').innerHTML = order.map((k) => D.bands[k] ? `<div class="m-band ${BAND[k].cls}" style="flex:${D.bands[k]}" data-tip="<b>${BAND[k].label}</b>${num(D.bands[k])} ราย (${Math.round((D.bands[k] / tot) * 100)}%)">${D.bands[k] / tot > 0.06 ? `${BAND[k].icon} ${num(D.bands[k])}` : ''}</div>` : '').join('') || '<div class="m-band b-none" style="flex:1">ไม่มีผู้ป่วยในระบบ</div>';
    $('bandLegend').innerHTML = order.map((k) => `<span><i class="${BAND[k].cls}"></i>${BAND[k].icon} ${BAND[k].label} ${num(D.bands[k])}</span>`).join('') +
      `<span class="muted">เกณฑ์สีขึ้นกับกลุ่ม เช่น P3: เขียว ≤ ${s.paths.P3.yellow} · เหลือง ถึง ${s.paths.P3.orange - 1} · ส้ม ${s.paths.P3.orange}–${s.paths.P3.sla - 1} · แดง ≥ ${s.paths.P3.sla} นาที</span>`;

    // แผงคอขวด
    $('flowCards').innerHTML = D.flow.map((f, i) => `
      ${i ? '<div class="m-arrow">→</div>' : ''}
      <button type="button" class="m-fcard ${f.hot ? 'hot' : ''} ${f.red ? 'has-red' : f.orange ? 'has-orange' : ''}" data-flow="${f.key}">
        <div class="m-fhead">${esc(f.label)}${f.hot ? ' <span class="m-hot">ค้างนานสุด</span>' : ''}</div>
        <div class="m-fnums">
          <div><b>${num(f.count)}</b><small>รออยู่ (คน)</small></div>
          <div><b>${f.avgWait === null ? '–' : Math.round(f.avgWait)}</b><small>รอเฉลี่ย (นาที)</small></div>
          <div><b><span class="c-orange">${f.orange}</span> / <span class="c-red">${f.red}</span></b><small>ส้ม / แดง</small></div>
        </div>
        ${f.dwellOver ? `<div class="m-fwarn">⚠ ค้างเกินเกณฑ์จุดนี้ ${f.dwellOver} ราย</div>` : ''}
      </button>`).join('');

    // รายชั่วโมง
    const hrs = D.hourly.map((h, i) => ({ ...h, i })).filter((h) => h.count);
    const from = hrs.length ? Math.max(0, Math.min(...hrs.map((h) => h.i))) : 7;
    const to = hrs.length ? Math.max(...hrs.map((h) => h.i)) : 16;
    const range = D.hourly.slice(from, to + 1);
    const maxC = Math.max(1, ...range.map((h) => h.count));
    const maxA = Math.max(130, ...range.map((h) => h.avg || 0));
    $('hourCount').innerHTML = range.map((h) => {
      const okN = h.count - h.over;
      return `<div class="m-hcol" data-tip="<b>${String(h.hour).padStart(2, '0')}:00–${String(h.hour).padStart(2, '0')}:59</b>มาถึง ${num(h.count)} ราย<br>เกิน SLA ${num(h.over)} ราย">
        ${h.count ? `<span class="m-hval">${h.count}</span>` : ''}
        <div class="m-hstack" style="height:${(h.count / maxC) * 100}%"><div class="sg-bad" style="flex:${h.over}"></div><div class="sg-ok" style="flex:${okN}"></div></div></div>`;
    }).join('');
    $('hourAvg').innerHTML = `<div class="m-hline" style="bottom:${(120 / maxA) * 100}%"></div>` + range.map((h) => `
      <div class="m-hcol" data-tip="<b>${String(h.hour).padStart(2, '0')}:00</b>เวลารวมเฉลี่ย ${h.avg === null ? '–' : Math.round(h.avg) + ' นาที'}">
        ${h.avg !== null ? `<span class="m-hval">${Math.round(h.avg)}</span>` : ''}
        <div class="m-hbar ${h.avg !== null && h.avg >= 120 ? 'sg-bad' : 'sg-ok'}" style="height:${((h.avg || 0) / maxA) * 100}%"></div></div>`).join('');
    $('hourAxis').innerHTML = range.map((h) => `<span>${String(h.hour).padStart(2, '0')}</span>`).join('');

    // sub-timer
    $('segBody').innerHTML = D.segments.map((g) => `<tr>
      <td data-tip="นับจาก ${esc(g.from)} → ${esc(g.to)}">${esc(g.label)}</td><td class="num">≤ ${g.target}</td><td class="num">&gt; ${g.alert}</td>
      <td class="num ${g.avg !== null && g.avg > g.alert ? 'bad-t' : g.avg !== null && g.avg > g.target ? 'c-orange' : 'okc-t'}">${g.avg === null ? '–' : Math.round(g.avg)}</td>
      <td class="num">${g.within === null ? '–' : g.within + '%'}</td><td class="num">${num(g.overAlert)}</td>
      <td class="num">${g.culprit ? `<b class="c-red">${num(g.culprit)}</b>` : '0'}</td></tr>`).join('');

    $('clinicBody').innerHTML = D.clinics.length ? D.clinics.map((c, i) => `<tr><td>${i + 1}</td><td>${esc(c.clinic)}</td><td class="num">${num(c.total)}</td>
      <td class="num c-red"><b>${num(c.over)}</b></td><td class="num">${c.pct}%</td><td class="num">${Math.round(c.avg)}</td>
      <td>${esc(c.topStation || '–')}</td><td>${esc(c.topReason || 'ยังไม่บันทึก')}</td></tr>`).join('') : '<tr><td colspan="8" class="empty">ยังไม่มีเคสเกิน SLA วันนี้ 🎉</td></tr>';

    $('pathBody').innerHTML = D.paths.map((p) => {
      const pct = p.finished && p.ok !== null ? Math.round((p.ok / p.finished) * 100) : null;
      return `<tr><td data-tip="${esc(p.desc)}"><span class="path-pill p-${p.id}">${p.id}</span> ${esc(p.label)}</td><td class="num">${p.sla ? p.sla + ' นาที' : 'ไม่ใช้เกณฑ์'}</td>
        <td class="num">${num(p.total)}</td><td class="num">${num(p.active)}</td><td class="num">${num(p.finished)}</td>
        <td class="num">${pct === null ? '–' : `<span class="${pct >= s.target ? 'okc-t' : 'bad-t'}">${pct}%</span>`}</td><td class="num">${p.avg === null ? '–' : Math.round(p.avg)}</td></tr>`;
    }).join('');

    $('roomBody').innerHTML = D.rooms.length ? D.rooms.map((r) => `<tr class="m-click" data-room="${esc(r.roomCode)}"><td>${esc(r.room)}</td><td>${esc(flowLabel(r.flow))}</td>
      <td class="num">${num(r.count)}</td><td class="num">${r.avgWait === null ? '–' : Math.round(r.avgWait)}</td>
      <td class="num c-orange">${r.orange || ''}</td><td class="num c-red">${r.red || ''}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">ไม่มีผู้ป่วยในระบบ</td></tr>';
  }
  const flowLabel = (k) => ((D && D.flow.find((f) => f.key === k)) || { label: k }).label;

  // คลิกจากหน้าผู้บริหาร → ไปหน้าเจ้าหน้าที่พร้อมตัวกรอง
  $('view-command').addEventListener('click', (e) => {
    const k = e.target.closest('[data-go]');
    if (k) {
      if (k.dataset.go === 'staff-breach') { location.hash = 'staff'; setTimeout(() => $('breachBody').scrollIntoView({ behavior: 'smooth' }), 50); return; }
      setStaff({ band: k.dataset.b || '', flow: '', room: '' }); location.hash = 'staff'; return;
    }
    const f = e.target.closest('[data-flow]');
    if (f) { setStaff({ flow: f.dataset.flow, room: '', band: '' }); location.hash = 'staff'; return; }
    const r = e.target.closest('[data-room]');
    if (r) { setStaff({ room: r.dataset.room, flow: '', band: '' }); location.hash = 'staff'; }
  });

  // ---------- 2) เจ้าหน้าที่ ----------
  function setStaff(o) {
    Object.assign(staff, o);
    LS.set('flow', staff.flow); LS.set('room', staff.room);
    renderStaff();
  }
  function fillFilters() {
    const fSel = $('fFlow');
    fSel.innerHTML = '<option value="">ทุกจุด</option>' + D.flow.map((f) => `<option value="${f.key}">${esc(f.label)} (${f.count})</option>`).join('');
    fSel.value = staff.flow;
    const rooms = D.rooms.filter((r) => !staff.flow || r.flow === staff.flow);
    const rSel = $('fRoom');
    rSel.innerHTML = '<option value="">ทุกห้อง</option>' + rooms.map((r) => `<option value="${esc(r.roomCode)}">${esc(r.room)} (${r.count})</option>`).join('');
    if (staff.room && !rooms.some((r) => r.roomCode === staff.room)) rSel.insertAdjacentHTML('beforeend', `<option value="${esc(staff.room)}">${esc(staff.room)} (0)</option>`);
    rSel.value = staff.room;
    document.querySelectorAll('#fBand button').forEach((b) => b.classList.toggle('on', b.dataset.b === staff.band));
  }
  $('fFlow').onchange = (e) => setStaff({ flow: e.target.value, room: '' });
  $('fRoom').onchange = (e) => setStaff({ room: e.target.value });
  $('fBand').onclick = (e) => { const b = e.target.closest('button'); if (b) setStaff({ band: b.dataset.b }); };
  $('fSearch').oninput = (e) => { staff.q = e.target.value.trim().toLowerCase(); renderStaff(); };

  const inMyStation = (c) => (!staff.flow || c.flow === staff.flow) && (!staff.room || c.roomCode === staff.room);
  function staffRows() {
    return D.cases.filter((c) => inMyStation(c)
      && (!staff.band || (staff.band === 'risk' ? ['orange', 'red'].includes(c.band) : staff.band === 'red' ? c.band === 'red' : c.level >= 1))
      && (!staff.q || [c.hn, String(c.q ?? ''), c.name].some((x) => String(x || '').toLowerCase().includes(staff.q))));
  }
  function renderStaff() {
    if (!D) return;
    fillFilters();
    const rows = staffRows();
    $('staffCount').textContent = `${num(rows.length)} ราย`;
    $('staffNote').textContent = `· เรียงคนที่ใกล้ / เกินเพดาน SLA ไว้บนสุด · ตัวนับเวลาเดินอัตโนมัติ`;
    $('staffLegend').innerHTML = ['green', 'yellow', 'orange', 'red'].map((k) => `<span><i class="${BAND[k].cls}"></i>${BAND[k].icon} ${BAND[k].label}</span>`).join('');
    const add = addMin();
    $('staffBody').innerHTML = rows.length ? rows.map((c) => {
      const e = c.elapsed + add;
      const b = liveBand(c, e);
      const lv = LEVEL[c.level];
      return `<tr class="${c.level >= 1 ? 'm-lv' + c.level : ''}">
        <td><div class="sla-timer ${BAND[b] ? BAND[b].cls : ''}" data-live-vn="${c.vn}">
          <span class="t-ico">${BAND[b] ? BAND[b].icon : ''}</span><span class="t-clock">${fmtHM(e)}</span><small>ชม.</small>
          <div class="t-pct">${Math.round((e / c.sla) * 100)}% ของ ${c.sla} นาที</div>
          <div class="t-remain">${e >= c.sla ? `เกินมา ${Math.round(e - c.sla)} นาที` : `เหลือ ${Math.round(c.sla - e)} นาที`}</div></div>
          ${c.fastLane || c.level >= 1 ? '<span class="tag tg-boost" data-tip="Priority Boost: ควรดันคิวขึ้นก่อน (ถึงระดับ 1 แล้ว)">🚀 ดันคิว</span>' : ''}</td>
        <td><button type="button" class="m-link" data-journey="${c.vn}">${esc(c.name || '-')}</button>
          <div class="m-sub">HN ${esc(c.hn)}${c.q !== null ? ` · คิว ${esc(c.q)}` : ''}${c.age !== null ? ` · ${c.age} ปี` : ''} · มาถึง ${esc(c.arrive)}${c.start !== c.arrive ? ` (นับจาก ${esc(c.start)})` : ''}</div>
          <div class="m-tags">${flagHtml(c.flags)}</div></td>
        <td><span class="path-pill p-${c.path}" data-tip="${esc(PATH_SHORT[c.path])}">${c.path}</span></td>
        <td><b>${esc(c.waitingFor)}</b> ${c.dwell !== null ? `<span class="${c.dwellOver ? 'bad-t' : 'muted'}">— ค้าง ${Math.round(c.dwell)} นาที${c.dwellOver ? ` ⚠ (เกณฑ์ ${c.stationAlert})` : ''}</span>` : ''}
          <div class="m-sub">${esc(c.room)}${c.since ? ` · ถึงจุดนี้ ${esc(c.since)}` : ''}</div></td>
        <td>${lv ? `<span class="lv ${lv.cls}">${lv.label}</span>` : '<span class="muted">–</span>'}
          ${c.action ? `<div class="m-action">👉 ${esc(c.action)}</div>` : ''}
          ${c.nudge ? `<div class="m-nudge-row">📣 ขอเร่งคิว ${esc(c.nudge.at)}${c.nudge.by ? ' โดย ' + esc(c.nudge.by) : ''}${c.nudge.note ? ': ' + esc(c.nudge.note) : ''}</div>` : ''}
          ${c.reason ? `<div class="m-sub">📝 ${esc(reasonLabel(c.reason.reason))}</div>` : ''}</td>
        <td class="c m-actions">
          <button type="button" class="btn btn-light btn-sm" data-journey="${c.vn}" title="ดูไทม์ไลน์ย้อนหลัง">🕒 ไทม์ไลน์</button>
          <button type="button" class="btn btn-light btn-sm" data-nudge="${c.vn}" title="ส่งข้อความเร่งไปยังจุดบริการที่ผู้ป่วยค้างอยู่">📣 ${c.nudge ? 'ยกเลิกเร่ง' : 'ขอเร่ง'}</button>
          <button type="button" class="btn btn-light btn-sm" data-reason="${c.vn}" title="บันทึกสาเหตุความล่าช้า">📝 สาเหตุ</button></td></tr>`;
    }).join('') : '<tr><td colspan="6" class="empty">ไม่มีผู้ป่วยตามตัวกรองนี้</td></tr>';

    // ข้อความขอเร่งคิวที่ส่งมายังจุดของฉัน
    const myNudges = D.cases.filter((c) => c.nudge && inMyStation(c));
    $('nudgeBanner').classList.toggle('hidden', !myNudges.length);
    $('nudgeBanner').innerHTML = myNudges.length ? `<b>📣 มีการขอเร่งคิว ${myNudges.length} ราย${staff.flow || staff.room ? 'ที่จุดของคุณ' : ''}</b> ` +
      myNudges.map((c) => `<span class="m-nchip" data-journey="${c.vn}">${esc(c.q !== null ? 'คิว ' + c.q : c.hn)} ${esc(c.name)} — ${esc(c.waitingFor)}${c.nudge.note ? ' · ' + esc(c.nudge.note) : ''}</span>`).join('') : '';

    // เคสเกิน SLA ที่จบแล้ว
    const br = D.breachFinished.filter((c) => !staff.q || [c.hn, c.name].some((x) => String(x || '').toLowerCase().includes(staff.q)));
    $('breachCount').textContent = D.totals.overUntagged;
    $('breachBody').innerHTML = br.length ? br.slice(0, 400).map((c) => `<tr class="${c.reason ? '' : 'm-need'}">
      <td>${esc(c.hn)}</td><td><button type="button" class="m-link" data-journey="${c.vn}">${esc(c.name)}</button></td>
      <td><span class="path-pill p-${c.path}">${c.path}</span></td><td class="c">${esc(c.start)} → ${esc(c.end || '–')}</td>
      <td class="num"><b class="c-red">${Math.round(c.elapsed)}</b> / ${c.sla}</td>
      <td>${c.culprit ? esc(D.segmentLabels[c.culprit]) + ` <small class="muted">(${Math.round(c.seg[c.culprit])} นาที)</small>` : '–'}</td>
      <td>${reasonSelect(c)}</td>
      <td class="c">${c.reason ? '<span class="okc-t">✓</span>' : ''}</td></tr>`).join('') + (br.length > 400 ? `<tr><td colspan="8" class="muted">แสดง 400 จาก ${num(br.length)} ราย · ดูทั้งหมดที่เมนู “สาเหตุความล่าช้า”</td></tr>` : '')
      : '<tr><td colspan="8" class="empty">ไม่มีเคสเกิน SLA ที่จบแล้ว</td></tr>';

    $('staleMinLbl').textContent = D.settings.staleMin;
    $('staleCount').textContent = D.totals.stale;
    $('staleBody').innerHTML = D.stale.length ? D.stale.map((c) => `<tr><td>${esc(c.hn)}</td><td>${esc(c.name)}</td><td class="c">${esc(c.arrive)}</td>
      <td class="num">${Math.round(c.elapsed)}</td><td>${esc(c.room)}</td><td>${esc(c.status || '–')}</td>
      <td class="c"><button type="button" class="btn btn-light btn-sm" data-journey="${c.vn}">🕒</button></td></tr>`).join('') : '<tr><td colspan="7" class="empty">ไม่มี</td></tr>';
    $('specialCount').textContent = D.special.length;
    $('specialBody').innerHTML = D.special.length ? D.special.map((c) => `<tr><td>${esc(c.hn)}</td><td>${esc(c.name)}</td><td>${esc(c.main)}</td>
      <td class="c">${esc(c.arrive)}</td><td class="num">${fmtMin(c.elapsed)}</td><td>${esc(c.room)}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">ไม่มี</td></tr>';
  }

  // ---------- สาเหตุ ----------
  const reasonList = () => (D && D.reasons) || (R && R.reasons) || (settingsInfo && settingsInfo.reasons) || [];
  const reasonLabel = (id) => (reasonList().find((r) => r.id === id) || { label: id }).label;
  function reasonSelect(c) {
    const reasons = reasonList();
    const cur = c.reason ? c.reason.reason : '';
    return `<select class="m-rsel" data-rsel="${c.vn}" data-station="${c.culprit || ''}">
      <option value="">— เลือกสาเหตุ —</option>${reasons.map((r) => `<option value="${r.id}" ${r.id === cur ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select>
      ${c.reason && c.reason.note ? `<div class="m-sub">${esc(c.reason.note)}</div>` : ''}`;
  }
  async function saveReason(vn, reason, note, station) {
    const r = await API.data('mon_delay_save', { vn, reason, note, station });
    // อัปเดตในหน่วยความจำ
    for (const list of [D && D.breachFinished, D && D.cases, R && R.rows]) {
      (list || []).forEach((x) => { if (x.vn === vn) x.reason = r.reason; });
    }
    if (D) D.totals.overUntagged = D.breachFinished.filter((c) => !c.reason).length;
    return r;
  }
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-rsel]');
    if (!sel) return;
    const vn = sel.dataset.rsel;
    if (sel.value === 'other') { openReasonForm(vn, 'other', sel.dataset.station); return; }
    try {
      sel.disabled = true;
      await saveReason(vn, sel.value, '', sel.dataset.station);
      toast('ok', 'บันทึกสาเหตุแล้ว', reasonLabel(sel.value) || 'ล้างสาเหตุ');
      if (D) { renderStaff(); $('navUntag').textContent = D.totals.overUntagged; $('navUntag').classList.toggle('hidden', !D.totals.overUntagged); }
      if (R) renderReasons();
    } catch (err) { toast('err', 'บันทึกไม่สำเร็จ', err.message); } finally { sel.disabled = false; }
  });

  // ---------- modal ----------
  function openModal(id) { const m = $(id); m.classList.add('show'); m.setAttribute('aria-hidden', 'false'); }
  function closeModal(m) { m.classList.remove('show'); m.setAttribute('aria-hidden', 'true'); }
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) closeModal(m); }));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal.show').forEach(closeModal); });

  function openReasonForm(vn, preset, station) {
    const c = caseMap.get(vn) || (D && D.breachFinished.find((x) => x.vn === vn)) || (R && R.rows.find((x) => x.vn === vn)) || { vn };
    const reasons = (D && D.reasons) || (R && R.reasons) || [];
    const cur = c.reason || {};
    $('fTitle').textContent = '📝 บันทึกสาเหตุความล่าช้า';
    $('fBody').innerHTML = `<p class="about-lead">${esc(c.name || '')} ${c.hn ? '· HN ' + esc(c.hn) : ''}${c.culprit ? `<br>จุดที่ใช้เวลาเกินเป้าหมายมากที่สุด: <b>${esc(((D && D.segmentLabels) || (R && R.segmentLabels) || {})[c.culprit] || c.culprit)}</b>` : ''}</p>
      <div class="m-rgrid">${reasons.map((r) => `<label class="m-ropt"><input type="radio" name="rr" value="${r.id}" ${(preset || cur.reason) === r.id ? 'checked' : ''}> ${esc(r.label)}</label>`).join('')}</div>
      <div class="field" style="margin-top:12px"><label for="rNote">รายละเอียดเพิ่มเติม (จำเป็นถ้าเลือก “อื่น ๆ”)</label><input id="rNote" maxlength="300" value="${esc(cur.note || '')}"></div>
      <div class="entry-actions"><button type="button" class="btn btn-primary" id="rSave">💾 บันทึก</button>
      ${cur.reason ? '<button type="button" class="btn btn-ghost" id="rClear">ล้างสาเหตุ</button>' : ''}<span class="entry-msg" id="rMsg"></span></div>`;
    openModal('fModal');
    $('rSave').onclick = async () => {
      const v = (document.querySelector('input[name=rr]:checked') || {}).value;
      if (!v) { $('rMsg').textContent = 'กรุณาเลือกสาเหตุ'; return; }
      try {
        await API.busy($('rSave'), () => saveReason(vn, v, $('rNote').value, station || c.culprit || c.segKey || ''));
        closeModal($('fModal')); toast('ok', 'บันทึกสาเหตุแล้ว', reasonLabel(v));
        if (D) renderStaff(); if (R) renderReasons();
      } catch (e) { $('rMsg').textContent = e.message; }
    };
    if ($('rClear')) $('rClear').onclick = async () => { await saveReason(vn, '', '', ''); closeModal($('fModal')); if (D) renderStaff(); if (R) renderReasons(); };
  }

  function openNudge(vn) {
    const c = caseMap.get(vn);
    if (!c) return;
    if (c.nudge) {
      API.data('mon_nudge', { vn, clear: true }).then(() => { c.nudge = null; renderStaff(); toast('ok', 'ยกเลิกการขอเร่งคิวแล้ว', c.name); }).catch((e) => toast('err', 'ไม่สำเร็จ', e.message));
      return;
    }
    $('fTitle').textContent = '📣 ขอเร่งคิว — แจ้งจุดบริการที่ผู้ป่วยค้างอยู่';
    $('fBody').innerHTML = `<p class="about-lead"><b>${esc(c.name)}</b> · HN ${esc(c.hn)}${c.q !== null ? ' · คิว ' + esc(c.q) : ''}<br>
      ตอนนี้: <b>${esc(c.waitingFor)}</b> ที่ ${esc(c.room)} · อยู่ในระบบ ${Math.round(c.elapsed)} / ${c.sla} นาที</p>
      <p class="card-sub">ข้อความจะขึ้นเป็นแถบเตือนบนจอ “คิวปฏิบัติการ” ของเครื่องที่เลือกดูจุด / ห้องนี้ และป้ายที่แถวของผู้ป่วย (ล้างเองทุกวัน)</p>
      <div class="field"><label for="nNote">ข้อความถึงจุดบริการ</label><input id="nNote" maxlength="200" value="${esc(c.action || 'ผู้ป่วยใกล้เกิน 2 ชม. ช่วยดันคิวขึ้นก่อน')}"></div>
      <div class="entry-actions"><button type="button" class="btn btn-primary" id="nSend">📣 ส่งขอเร่ง</button>
      <button type="button" class="btn btn-ghost" id="nCopy" title="คัดลอกข้อความไปวางในกลุ่ม LINE">📋 คัดลอกข้อความ</button><span class="entry-msg" id="nMsg"></span></div>`;
    openModal('fModal');
    const text = () => `[ขอเร่งคิว OPD] ${c.q !== null ? 'คิว ' + c.q + ' ' : ''}HN ${c.hn} ${c.name} — ${c.waitingFor} ที่ ${c.room} · อยู่ในระบบ ${Math.round(c.elapsed)} นาที (เพดาน ${c.sla}) · ${$('nNote').value}`;
    $('nSend').onclick = async () => {
      try {
        const r = await API.busy($('nSend'), () => API.data('mon_nudge', { vn, note: $('nNote').value }));
        c.nudge = r.nudge; renderStaff(); closeModal($('fModal')); toast('ok', 'ส่งขอเร่งคิวแล้ว', c.room);
      } catch (e) { $('nMsg').textContent = e.message; }
    };
    $('nCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(text()); $('nMsg').textContent = 'คัดลอกแล้ว นำไปวางในกลุ่ม LINE ได้เลย'; } catch { $('nMsg').textContent = text(); }
    };
  }

  // ไทม์ไลน์
  async function openJourney(vn) {
    $('jTitle').textContent = '🕒 ไทม์ไลน์ผู้ป่วย';
    $('jBody').innerHTML = '<div class="empty">กำลังโหลด...</div>';
    openModal('jModal');
    try {
      const j = await API.data('mon_journey', { vn });
      const c = j.case || caseMap.get(vn) || {};
      const segs = j.segments.map((g) => {
        const v = c.seg ? c.seg[g.key] : null;
        if (v === null || v === undefined) return '';
        const tg = j.stations[g.key];
        const max = Math.max(tg.alert * 1.5, v, 1);
        const cls = v > tg.alert ? 'sg-bad' : v > tg.target ? 'sg-serious' : 'sg-ok';
        return `<div class="hbar"><div class="lbl">${esc(g.label)}${c.culprit === g.key ? ' <span class="badge red">ต้นเหตุ</span>' : ''}</div>
          <div class="track"><div class="fill ${cls}" style="width:${(v / max) * 100}%"></div><div class="limit-line" style="left:${(tg.target / max) * 100}%" data-tip="เป้าหมาย ${tg.target} นาที"></div></div>
          <div class="val ${v > tg.alert ? 'over' : ''}">${Math.round(v)} นาที <small class="muted">/ ≤ ${tg.target}</small></div></div>`;
      }).join('');
      let prev = null;
      const toM = (t) => { const m = String(t || '').match(/(\d{2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
      const steps = j.steps.map((s) => {
        const m = toM(s.time);
        const gap = prev !== null && m !== null && !s.day ? m - prev : null;
        if (m !== null && !s.day) prev = m;
        return `<li class="tl-${s.kind}${s.pending ? ' tl-pending' : ''}"><span class="tl-time">${esc(s.time || '–')}${s.day ? `<small>${esc(s.day)}</small>` : ''}</span>
          <span class="tl-label">${esc(s.label)}${s.end ? ` <small class="muted">→ เสร็จ ${esc(s.end)}</small>` : ''}${s.accept ? ` <small class="muted">· รับคิว ${esc(s.accept)}${s.finish ? ' · เสร็จ ' + esc(s.finish) : ''}</small>` : ''}${s.pending ? ' <span class="badge red">ยังไม่ออกผล</span>' : ''}</span>
          ${gap !== null && gap > 0 ? `<span class="tl-gap ${gap > 30 ? 'bad-t' : ''}">+${gap} นาที</span>` : ''}</li>`;
      }).join('');
      $('jTitle').textContent = `🕒 ${c.name || ''} · HN ${c.hn || ''}`;
      $('jBody').innerHTML = `
        <div class="m-jhead">
          <div><span class="path-pill p-${c.path}">${c.path || ''}</span> ${esc(PATH_SHORT[c.path] || '')} · เพดาน ${c.sla ?? '–'} นาที</div>
          <div>มาถึง ${esc(c.arrive || '–')}${c.start && c.start !== c.arrive ? ` (เริ่มนับ ${esc(c.start)} เพราะมาก่อนนัด ${esc(c.apptTime || '')})` : ''} · ${c.done ? `จบ ${esc(c.end || '–')}` : 'ยังอยู่ในระบบ'} · ใช้เวลา <b class="${c.over ? 'c-red' : ''}">${fmtMin(c.elapsed)} นาที</b></div>
          <div class="m-tags">${flagHtml(c.flags)}</div>
        </div>
        <h4>เวลาแต่ละจุดเทียบเป้าหมาย (sub-timer)</h4>
        <div class="hbars">${segs || '<div class="muted">ยังไม่มีข้อมูลเวลาของจุดย่อย</div>'}</div>
        <h4>ลำดับเหตุการณ์ (จาก HOSxP)</h4>
        <ol class="m-timeline">${steps}</ol>
        <p class="about-muted">“ส่งไป …” = opd_dep_queue (เวลาส่งคิว · รับคิว · เสร็จ) · ซักประวัติ / แพทย์ตรวจ / การเงิน / จ่ายยา = ovst_service_time · สั่ง Lab = lab_head · สั่ง X-ray = xray_report · ออกใบเสร็จ = rcpt_print · ตัวเลข +นาที = ห่างจากเหตุการณ์ก่อนหน้า</p>`;
    } catch (e) { $('jBody').innerHTML = `<div class="alert err show">${esc(e.message)}</div>`; }
  }

  document.addEventListener('click', (e) => {
    const j = e.target.closest('[data-journey]');
    if (j) { openJourney(j.dataset.journey); return; }
    const n = e.target.closest('[data-nudge]');
    if (n) { openNudge(n.dataset.nudge); return; }
    const r = e.target.closest('[data-reason]');
    if (r) { const c = caseMap.get(r.dataset.reason); openReasonForm(r.dataset.reason, null, c ? c.segKey : ''); }
  });

  // ---------- แจ้งเตือน (ระดับ 2 / 3) ----------
  function toast(kind, title, body, actions) {
    const el = document.createElement('div');
    el.className = 'm-toast t-' + kind;
    el.innerHTML = `<button type="button" class="m-tx" title="ปิด">×</button><b>${esc(title)}</b><div>${body}</div>${actions || ''}`;
    $('toasts').prepend(el);
    el.querySelector('.m-tx').onclick = () => el.remove();
    setTimeout(() => el.remove(), kind === 'l3' || kind === 'l2' ? 60000 : 6000);
    while ($('toasts').children.length > 6) $('toasts').lastChild.remove();
    return el;
  }
  function beep(level) {
    if (!soundOn) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const tones = level === 3 ? [880, 660, 880] : [660, 880];
      tones.forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.15, ctx.currentTime + i * 0.22);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.22 + 0.2);
        o.start(ctx.currentTime + i * 0.22); o.stop(ctx.currentTime + i * 0.22 + 0.21);
      });
    } catch { /* ignore */ }
  }
  function checkAlerts() {
    const key = 'alerted.' + today();
    const done = LS.get(key, {});
    const fresh = [];
    for (const c of D.cases) {
      if (c.level < 2 || !inMyStation(c)) continue;
      const k = c.vn + ':' + c.level;
      if (done[k]) continue;
      done[k] = 1; fresh.push(c);
    }
    LS.set(key, done);
    // ล้างของวันก่อน
    Object.keys(localStorage).filter((k) => k.startsWith('mon.alerted.') && k !== 'mon.' + key).forEach((k) => localStorage.removeItem(k));
    if (!fresh.length) return;
    // ครั้งแรกที่เปิดหน้า ไม่เด้งทีละคน ให้สรุปรวม
    if (!checkAlerts.started) {
      checkAlerts.started = true;
      toast('l2', `มีผู้ป่วยถึงระดับแจ้งเตือน ${fresh.length} ราย`, 'ดูรายชื่อที่เมนู “คิวปฏิบัติการ” (กรอง “มีแจ้งเตือน”)');
      return;
    }
    const top = Math.max(...fresh.map((c) => c.level));
    beep(top);
    for (const c of fresh.slice(0, 5)) {
      const t = toast(c.level === 3 ? 'l3' : 'l2', `${LEVEL[c.level].label} · ${c.q !== null ? 'คิว ' + c.q + ' · ' : ''}${c.name}`,
        `${esc(c.waitingFor)} ที่ ${esc(c.room)} · ${Math.round(c.elapsed)} / ${c.sla} นาที${c.action ? `<br>👉 ${esc(c.action)}` : ''}`,
        `<div class="m-tbtns"><button type="button" class="btn btn-light btn-sm" data-journey="${c.vn}">🕒 ไทม์ไลน์</button><button type="button" class="btn btn-light btn-sm" data-nudge="${c.vn}">📣 ขอเร่ง</button></div>`);
      t.dataset.vn = c.vn;
    }
    if (fresh.length > 5) toast('l2', `และอีก ${fresh.length - 5} ราย`, 'ดูที่เมนู “คิวปฏิบัติการ”');
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      try { new Notification('OPD SLA: มีผู้ป่วยถึงระดับแจ้งเตือน', { body: fresh.slice(0, 3).map((c) => `${c.name} — ${c.waitingFor} (${Math.round(c.elapsed)}/${c.sla} นาที)`).join('\n'), icon: '/favicon.ico' }); } catch { /* ignore */ }
    }
  }
  function soundLabel() { $('btnSound').textContent = soundOn ? '🔔 เสียงเตือน: เปิด' : '🔕 เสียงเตือน: ปิด'; }
  $('btnSound').onclick = () => { soundOn = !soundOn; LS.set('sound', soundOn); soundLabel(); if (soundOn) beep(2); };
  soundLabel();
  $('btnNotify').onclick = async () => {
    if (!('Notification' in window)) return toast('err', 'เบราว์เซอร์นี้ไม่รองรับ', '');
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'ok' : 'err', p === 'granted' ? 'เปิดแจ้งเตือน Windows แล้ว' : 'ไม่ได้รับอนุญาต', p === 'granted' ? 'จะแจ้งเตือนเมื่อหน้านี้ไม่ได้อยู่ด้านหน้า' : 'อนุญาตได้ที่ไอคอนแม่กุญแจหน้าที่อยู่เว็บ');
  };

  // ---------- 3) สาเหตุความล่าช้า ----------
  let R = null, rLoaded = false;
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function quickRange(q) {
    const d = new Date();
    const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (q === 'today') return [ymd(d), ymd(d)];
    if (q === 'week') return [ymd(mon), ymd(d)];
    if (q === 'last') { const a = new Date(mon); a.setDate(mon.getDate() - 7); const b = new Date(mon); b.setDate(mon.getDate() - 1); return [ymd(a), ymd(b)]; }
    return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(d)];
  }
  [$('rStart').value, $('rEnd').value] = quickRange('week');
  $('rQuick').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('#rQuick button').forEach((x) => x.classList.toggle('on', x === b));
    [$('rStart').value, $('rEnd').value] = quickRange(b.dataset.q);
    loadReasons();
  };
  $('btnReasons').onclick = () => loadReasons();
  $('rSearch').oninput = () => renderReasons();
  $('rOnlyUntag').onchange = () => renderReasons();
  async function loadReasons() {
    rLoaded = true;
    $('rBody').innerHTML = '<tr><td colspan="9" class="empty">กำลังโหลด... (คำนวณย้อนหลังทีละวัน)</td></tr>';
    try {
      R = await API.busy($('btnReasons'), () => API.data('mon_delay_list', { start: $('rStart').value, end: $('rEnd').value }));
      renderReasons();
    } catch (e) { API.showAlert(alertEl, e.message, false); $('rBody').innerHTML = '<tr><td colspan="9" class="empty">โหลดไม่สำเร็จ</td></tr>'; }
  }
  function hbars(el, list, total) {
    const max = Math.max(1, ...list.map((x) => x.n));
    el.innerHTML = list.length ? list.map((x) => `<div class="hbar"><div class="lbl">${esc(x.label)}</div><div class="track"><div class="fill" style="width:${(x.n / max) * 100}%"></div></div>
      <div class="val">${num(x.n)}${total ? ` <small class="muted">(${Math.round((x.n / total) * 100)}%)</small>` : ''}</div></div>`).join('') : '<div class="muted">ยังไม่มีข้อมูล</div>';
  }
  function renderReasons() {
    if (!R) return;
    R.rows.forEach((r) => { r.reason = r.reason || null; });
    const tagged = R.rows.filter((r) => r.reason).length;
    $('rKpis').innerHTML =
      kpi('จบแล้วทั้งหมด (ไม่รวม P5)', num(R.total), `${$('rStart').value} ถึง ${$('rEnd').value}`) +
      kpi('เกินเพดาน SLA', `<span class="c-red">${num(R.over)}</span>`, R.total ? `${Math.round((R.over / R.total) * 100)}% ของที่จบแล้ว` : '') +
      kpi('ระบุสาเหตุแล้ว', `${num(tagged)}`, R.over ? `${Math.round((tagged / R.over) * 100)}% ของเคสเกิน · เหลือ ${num(R.over - tagged)} ราย` : '');
    const byReason = {};
    R.rows.forEach((r) => { if (r.reason) byReason[r.reason.reason] = (byReason[r.reason.reason] || 0) + 1; });
    hbars($('rByReason'), Object.entries(byReason).map(([id, n]) => ({ label: reasonLabel(id) || id, n })).sort((a, b) => b.n - a.n), tagged);
    hbars($('rByStation'), R.byStation, R.over);
    $('rWeekBody').innerHTML = R.byWeek.length ? R.byWeek.map((w) => {
      const rs = {};
      R.rows.filter((r) => r.reason && weekOf(r.date) === w.week).forEach((r) => { rs[r.reason.reason] = (rs[r.reason.reason] || 0) + 1; });
      const tg = Object.values(rs).reduce((a, b) => a + b, 0);
      const top = Object.entries(rs).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `${esc(reasonLabel(id))} (${n})`).join(' · ');
      return `<tr><td>${thDate(w.week)}</td><td class="num">${num(w.over)}</td><td class="num">${num(tg)} <small class="muted">(${w.over ? Math.round((tg / w.over) * 100) : 0}%)</small></td><td>${top || '<span class="muted">ยังไม่บันทึก</span>'}</td></tr>`;
    }).join('') : '<tr><td colspan="4" class="empty">ไม่มีเคสเกิน SLA</td></tr>';
    const q = $('rSearch').value.trim().toLowerCase();
    const only = $('rOnlyUntag').checked;
    const rows = R.rows.filter((r) => (!only || !r.reason) && (!q || [r.hn, r.name, r.main].some((x) => String(x || '').toLowerCase().includes(q))));
    $('rBody').innerHTML = rows.length ? rows.slice(0, 500).map((r) => `<tr class="${r.reason ? '' : 'm-need'}"><td>${thDate(r.date)}</td><td>${esc(r.hn)}</td>
      <td><button type="button" class="m-link" data-journey="${r.vn}">${esc(r.name)}</button></td><td>${esc(r.main)}</td>
      <td><span class="path-pill p-${r.path}">${r.path}</span></td><td class="num"><b class="c-red">${Math.round(r.elapsed)}</b> / ${r.sla}</td>
      <td>${r.culprit ? esc(R.segmentLabels[r.culprit]) : '–'}</td><td>${reasonSelect(r)}</td><td class="c">${r.reason ? '<span class="okc-t">✓</span>' : ''}</td></tr>`).join('')
      + (rows.length > 500 ? `<tr><td colspan="9" class="muted">แสดง 500 จาก ${num(rows.length)} ราย · ส่งออก CSV เพื่อดูทั้งหมด</td></tr>` : '')
      : '<tr><td colspan="9" class="empty">ไม่มีรายการ</td></tr>';
  }
  function weekOf(d) { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); }
  const thDate = (s) => { if (!s) return '–'; const [y, m, d] = s.split('-').map(Number); return `${d} ${['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'][m - 1]} ${y + 543}`; };
  $('btnCsv').onclick = () => {
    if (!R) return;
    const head = ['วันที่', 'VN', 'HN', 'ชื่อ-สกุล', 'คลินิก', 'กลุ่ม', 'เริ่มนับ', 'จบ', 'ใช้เวลา(นาที)', 'เพดาน(นาที)', 'จุดต้นเหตุ', 'สาเหตุ', 'รายละเอียด', 'ผู้บันทึก'];
    const rows = R.rows.map((r) => [r.date, String(r.vn || '').replace(/.{4}$/, 'XXXX'), r.hn, r.name, r.main, r.path, r.start, r.end, Math.round(r.elapsed), r.sla,
      r.culprit ? R.segmentLabels[r.culprit] : '', r.reason ? reasonLabel(r.reason.reason) : '', r.reason ? r.reason.note : '', r.reason ? r.reason.by : '']);
    const csv = '﻿' + [head, ...rows].map((a) => a.map((x) => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `opd-sla-delay_${$('rStart').value}_${$('rEnd').value}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ---------- 4) ตั้งค่า ----------
  async function renderSettings(useDefaults) {
    try {
      if (!settingsInfo) settingsInfo = await API.data('mon_settings_get', {});
      const s = useDefaults ? settingsInfo.defaults : settingsInfo.settings;
      const inp = (id, v, min = 1, max = 600) => `<input type="number" id="${id}" value="${v}" min="${min}" max="${max}" class="m-num">`;
      $('setPaths').innerHTML = settingsInfo.paths.map((p) => {
        if (p.id === 'P5') return `<tr><td><span class="path-pill p-P5">P5</span> ${esc(p.label)}</td><td>${esc(p.desc)}</td><td colspan="3" class="muted">ไม่ใช้เกณฑ์ 2 ชม. แยกแสดง ไม่นับใน KPI</td></tr>`;
        const v = s.paths[p.id];
        return `<tr><td><span class="path-pill p-${p.id}">${p.id}</span> ${esc(p.label)}</td><td>${esc(p.desc)}</td>
          <td class="num">${inp(`sp_${p.id}_yellow`, v.yellow)}</td><td class="num">${inp(`sp_${p.id}_orange`, v.orange)}</td>
          <td class="num">${inp(`sp_${p.id}_sla`, v.sla)}${p.id === 'P4' ? `<div class="hint">3 แผนกขึ้นไป ${inp('sp_P4_sla3', v.sla3)}<br>(สีคิดเป็นสัดส่วนเดียวกัน)</div>` : ''}</td></tr>`;
      }).join('');
      $('setStations').innerHTML = settingsInfo.segments.map((g) => `<tr><td>${esc(g.label)}</td><td class="muted">${esc(g.from)} → ${esc(g.to)}</td>
        <td class="num">${inp(`ss_${g.key}_target`, s.stations[g.key].target)}</td><td class="num">${inp(`ss_${g.key}_alert`, s.stations[g.key].alert)}</td></tr>`).join('');
      $('sL1').value = s.l1Pct; $('sL2').value = s.l2Pct; $('sTarget').value = s.target; $('sStale').value = s.staleMin; $('sRefresh').value = s.refreshSec;
      $('sLunch').checked = !!s.lunch.on; $('sLunchFrom').value = s.lunch.from; $('sLunchTo').value = s.lunch.to;
      $('setMsg').textContent = useDefaults ? 'แสดงค่าเริ่มต้นแล้ว กด “บันทึก” เพื่อใช้งาน' : '';
    } catch (e) { API.showAlert(alertEl, e.message, false); }
  }
  $('btnDefaultSet').onclick = () => renderSettings(true);
  $('btnSaveSet').onclick = async () => {
    const v = (id) => $(id).value;
    const paths = {};
    for (const k of ['P1', 'P2', 'P3', 'P4']) {
      paths[k] = { sla: v(`sp_${k}_sla`), yellow: v(`sp_${k}_yellow`), orange: v(`sp_${k}_orange`) };
      if (k === 'P4') paths[k].sla3 = v('sp_P4_sla3');
    }
    const stations = {};
    settingsInfo.segments.forEach((g) => { stations[g.key] = { target: v(`ss_${g.key}_target`), alert: v(`ss_${g.key}_alert`) }; });
    const settings = { paths, stations, l1Pct: v('sL1'), l2Pct: v('sL2'), target: v('sTarget'), staleMin: v('sStale'), refreshSec: v('sRefresh'),
      lunch: { on: $('sLunch').checked, from: v('sLunchFrom'), to: v('sLunchTo') } };
    try {
      settingsInfo = await API.busy($('btnSaveSet'), () => API.data('mon_settings_save', { settings }));
      $('setMsg').textContent = '✓ บันทึกแล้ว ใช้ร่วมกันทุกเครื่อง';
      load();
    } catch (e) { $('setMsg').textContent = '✗ ' + e.message; }
  };

  // ---------- About ----------
  $('btnAbout').onclick = async () => {
    if (!settingsInfo) { try { settingsInfo = await API.data('mon_settings_get', {}); } catch { /* ignore */ } }
    const s = (D && D.settings) || (settingsInfo && settingsInfo.settings);
    const P = s ? s.paths : null;
    $('aboutBody').innerHTML = `
      <p class="about-lead">มอนิเตอร์ระยะเวลารับบริการผู้ป่วยนอกแบบเรียลไทม์ (เป้าหมาย 2 ชั่วโมง) ดึงเวลาจาก HOSxP อัตโนมัติ ไม่ต้องคีย์เวลาซ้ำ · ดึงใหม่ทุก ${s ? s.refreshSec : 60} วินาที และตัวนับเวลาบนจอเดินเองระหว่างรอบ</p>
      <h4>1) เส้นทางการรับบริการ (Care Pathway) และเพดาน SLA</h4>
      <table class="about-table"><thead><tr><th>กลุ่ม</th><th>เงื่อนไขในระบบ</th><th>เพดาน</th><th>เขียว / เหลือง / ส้ม / แดง (นาที)</th></tr></thead><tbody>
        ${P ? `<tr><td>P1 Fast Track / รับยาซ้ำ</td><td>ใบนัดวันนี้เป็นนัดรับยาซ้ำ (<code>oapp.is_refill</code>) หรือเจาะเลือดล่วงหน้า (สั่ง Lab ก่อนเวลามาถึงและผลออกแล้ว) และไม่มี Lab / X-ray ใหม่วันนี้</td><td>${P.P1.sla}</td><td>0–${P.P1.yellow} / ถึง ${P.P1.orange - 1} / ${P.P1.orange}–${P.P1.sla - 1} / ≥ ${P.P1.sla}</td></tr>
        <tr><td>P2 OPD ทั่วไป</td><td>ไม่มี <code>lab_head</code> และ <code>xray_head</code> ใน visit</td><td>${P.P2.sla}</td><td>0–${P.P2.yellow} / ถึง ${P.P2.orange - 1} / ${P.P2.orange}–${P.P2.sla - 1} / ≥ ${P.P2.sla}</td></tr>
        <tr><td>P3 OPD + Lab / X-ray</td><td>มี <code>lab_head</code> หรือ <code>xray_head</code> ใน visit — <b>ปรับจาก P2 เป็น P3 ทันที</b>ที่แพทย์สั่งตรวจเพิ่ม</td><td>${P.P3.sla}</td><td>0–${P.P3.yellow} / ถึง ${P.P3.orange - 1} / ${P.P3.orange}–${P.P3.sla - 1} / ≥ ${P.P3.sla}</td></tr>
        <tr><td>P4 หลายคลินิก</td><td>พบแพทย์ (<code>ovst_service_time</code> OPD-DOCTOR) มากกว่า 1 แผนก</td><td>2 แผนก ${P.P4.sla} · 3+ แผนก ${P.P4.sla3}</td><td>สัดส่วน ${Math.round(P.P4.yellow / P.P4.sla * 100)}% / ${Math.round(P.P4.orange / P.P4.sla * 100)}% / 100%</td></tr>` : ''}
        <tr><td>P5 กรณีพิเศษ</td><td>จุดบริการหลักเป็น ไตเทียม / ฟอกไต / เคมีบำบัด / ผ่าตัด / ห้องคลอด (จากชื่อห้อง) · ผู้ป่วย ER แยกไปเมนู ER อยู่แล้ว</td><td colspan="2">ไม่ใช้เกณฑ์ 2 ชม. แยกแสดง ไม่นับใน KPI</td></tr>
      </tbody></table>
      <h4>2) เวลาเริ่ม – สิ้นสุด</h4>
      <ul>
        <li><b>เริ่ม</b> = <code>ovst.vsttime</code> (ลงทะเบียน / มาถึง) · <b>ผู้ป่วยนัดที่มาก่อนเวลานัด (<code>oapp.nexttime</code>) เกิน 30 นาที</b> เริ่มนับที่ (เวลานัด − 30 นาที) ป้าย “มาก่อนนัด”</li>
        <li><b>สิ้นสุด</b> = มียา: เวลาจ่ายยาให้ผู้ป่วย (<code>rx_dispenser_detail</code> ผู้จ่ายยา / <code>ovst_service_time</code> OPD-RX-DISPENSE) · ไม่มียาแต่มีค่าใช้จ่าย: เวลาออกใบเสร็จ (<code>rcpt_print.bill_date_time</code>) · ไม่มียาและไม่มีค่าใช้จ่าย: แพทย์ตรวจเสร็จ</li>
        <li>นับว่า <b>จบภารกิจ</b> เมื่อมีเวลาสิ้นสุดข้างต้น หรือถูกส่งไปจุด “กลับบ้าน” (${esc((D && D.homeDeps || []).join(', ') || 'ห้องที่ชื่อมีคำว่า กลับบ้าน')}) หรือสถานะ HOSxP เป็น รับยาแล้ว / Admit / ไม่รอ / ส่งต่อ ฯลฯ</li>
        <li><b>ยังไม่จบ</b> = เวลาปัจจุบัน − เวลาเริ่ม (เดินแบบเรียลไทม์) · อยู่ในระบบเกิน ${s ? s.staleMin : 300} นาที แยกไว้เป็น “ค้างผิดปกติ” ไม่แจ้งเตือน (มักเป็นผู้ป่วยที่กลับไปแล้วแต่ยังไม่ปิดสถานะ)</li>
        <li>พักเที่ยง: ${s && s.lunch.on ? `เปิดใช้ ${s.lunch.from}–${s.lunch.to} หยุดนาฬิกาเฉพาะเคสที่ยังไม่ได้เข้าพบแพทย์ก่อนพักเที่ยง` : 'ปิดอยู่ (เปิดได้ที่ตั้งค่า)'}</li>
        <li>ไม่นับผู้ป่วยที่ลงทะเบียน ER (<code>er_regist</code>) และห้องที่ตั้งว่า “ไม่นับเวลา” ในหน้า OPD</li>
      </ul>
      <h4>3) ตำแหน่งปัจจุบัน และเวลาค้างที่จุด</h4>
      <ul>
        <li>ตำแหน่ง = <code>ovst.cur_dep</code> ↔ <code>kskdepartment</code> จัดกลุ่มจากชื่อห้อง: ซักประวัติ/คัดกรอง · ห้องตรวจ/หลังพบแพทย์ · Lab/X-ray · ห้องยา · การเงิน · หัตถการ/อื่น ๆ</li>
        <li>ค้างที่จุดนี้ = ตอนนี้ − เวลาส่งคิวมาห้องนี้ (<code>opd_dep_queue.queue_datetime</code>) · ถ้ามี Lab / X-ray ที่ยังไม่ยืนยันผล (<code>lab_head.confirm_report</code>, <code>xray_report.confirm</code>) และอยู่ห้องตรวจ หรือสถานะ “รอผลตรวจ” = <b>รอผล Lab</b> นับจากเวลาสั่ง Lab</li>
      </ul>
      <h4>4) การแจ้งเตือน 3 ระดับ</h4>
      <ul>
        <li><span class="lv lv-1">ระดับ 1</span> เวลาสะสม ≥ ${s ? s.l1Pct : 75}% ของเพดาน หรือค้างที่จุดเกินเกณฑ์จุดนั้น → แถวกระพริบสีส้มบนจอคิวปฏิบัติการ + ป้าย 🚀 ดันคิว (Priority Boost)</li>
        <li><span class="lv lv-2">ระดับ 2</span> เวลาสะสม ≥ ${s ? s.l2Pct : 85}% ของเพดาน → Pop-up + เสียงบนจอที่เลือกดูจุดนั้น + แจ้งเตือน Windows (ถ้าอนุญาต) พร้อมสิ่งที่ควรทำตามจุดที่ค้าง</li>
        <li><span class="lv lv-3">ระดับ 3</span> ถึงเพดาน SLA → สีแดง แสดงในหน้าผู้บริหาร และเมื่อจบแล้วต้องระบุสาเหตุ 1 คลิก (ระบบชี้จุดที่ใช้เวลาเกินเป้าหมายมากที่สุดให้)</li>
        <li>แต่ละเคสเด้งเตือนครั้งเดียวต่อระดับต่อเครื่อง · เลือก “จุดบริการของฉัน” ในหน้าคิวปฏิบัติการ เพื่อรับเฉพาะเคสที่จุดของตน</li>
        <li>📣 ขอเร่งคิว: แสดงแถบเตือนบนจอของจุดที่ผู้ป่วยค้างอยู่ และคัดลอกข้อความไปวางในกลุ่ม LINE ได้ (ระบบไม่ได้ส่ง LINE เอง และไม่ได้แก้ลำดับคิวใน HOSxP)</li>
      </ul>
      <h4>5) อัตราจบภายใน SLA</h4>
      <p>= จบภายในเพดานของกลุ่มตัวเอง ÷ (จบแล้วทั้งหมด + ยังอยู่แต่เกินเพดานแล้ว) — เคสที่เกินแล้วนับเป็น “ไม่สำเร็จ” ทันทีโดยไม่ต้องรอปิด visit · “จบใน 2 ชม.” คิดแบบเดียวกันโดยใช้ 120 นาทีทุกกลุ่ม</p>
      <h4>6) ข้อควรระวัง</h4>
      <ul><li><b>อย่ากดปิด / จบ visit หลอกเวลา</b> — ระบบนับจนถึงขั้นตอนสุดท้ายที่ผู้ป่วยเสร็จจริง (จ่ายยา / ใบเสร็จ) ไม่ได้ดูแค่สถานะ</li>
        <li>จอสถานะผู้ป่วย (📺) แสดงเลขคิวและชื่อแบบปิดบัง (เช่น นาย ส*** ใ***) ไม่แสดง HN</li></ul>`;
    openModal('aboutModal');
  };

  // ---------- start ----------
  route();
  load().then(schedule);
})();
