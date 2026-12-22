(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const alertEl = $('alert');
  const LIMIT = 120;

  // ---------- auth guard ----------
  if (!API.S.session || !API.S.token) { location.href = '/'; return; }
  API.get('/api/auth/me').catch(() => { API.S.clear(); location.href = '/'; });
  const user = API.S.user || {};
  $('userName').textContent = user.name || '-';
  $('userKind').textContent = 'HOSxP User';
  $('avatar').textContent = (user.name || '?').trim().charAt(0);
  $('btnLogout').onclick = async () => {
    try { await API.post('/api/auth/logout'); } catch { /* ignore */ }
    API.S.clear();
   
    location.href = '/';
  };

  // ---------- formatting ----------
  const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function thDate(d) {
    if (!d) return '-';
    const [y, m, dd] = d.split('-').map(Number);
    return `${dd} ${TH_MONTH[m - 1]} ${y + 543}`;
  }
  // ค่าเฉลี่ยรวมเกิน 2 ชม. = ตัวเลขสีแดง + ⚠
  const overVal = (min) => (min > LIMIT ? `<span class="over-val">⚠ ${dur(min)}</span>` : dur(min));
  function dur(min) {
    if (min === null || min === undefined) return '-';
    const t = Math.round(min * 60); // วินาที
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    if (h) return `${h} ชม. ${m} น. ${s} วิ.`;
    if (m) return `${m} น. ${s} วิ.`;
    return `${s} วิ.`;
  }
  const num = (n) => Number(n || 0).toLocaleString('th-TH');
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // ---------- tooltip ----------
  const tip = $('tip');
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.style.display = 'none'; return; }
    tip.innerHTML = t.dataset.tip;
    tip.style.display = 'block';
    const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
    const y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });

  // ---------- searchable combobox (จุดบริการ / ห้องในเมนูคิว) ----------
  // items = [{ depcode, department, count }] · onPick เรียกเมื่อเลือก / ล้างค่า
  const makeCombo = (id, onPick, emptyText, allText) => ({
    el: $(id), input: $(id).querySelector('input'), list: $(id).querySelector('.combo-list'),
    items: [], value: '', hl: -1, filtered: [],
    set(items) {
      this.items = items;
      if (this.value && !items.some((i) => i.depcode === this.value)) this.select(null);
      else if (this.value) this.input.value = this.label(items.find((i) => i.depcode === this.value));
    },
    label: (i) => (i ? `${i.department} [${i.depcode}]` : ''),
    render(q) {
      q = (q || '').trim().toLowerCase();
      const all = [{ depcode: '', department: allText, count: this.items.reduce((a, b) => a + b.count, 0) }, ...this.items];
      this.filtered = q ? this.items.filter((i) => `${i.department} ${i.depcode}`.toLowerCase().includes(q)) : all;
      const hi = (s) => {
        s = esc(s);
        if (!q) return s;
        const idx = s.toLowerCase().indexOf(esc(q));
        return idx < 0 ? s : s.slice(0, idx) + '<mark>' + s.slice(idx, idx + esc(q).length) + '</mark>' + s.slice(idx + esc(q).length);
      };
      this.list.innerHTML = this.filtered.length
        ? this.filtered.map((i, n) => `<div class="combo-item${n === this.hl ? ' hl' : ''}${i.depcode === this.value ? ' sel' : ''}" data-i="${n}">
            <span>${hi(i.department)}${i.depcode ? ` <small>[${hi(i.depcode)}]</small>` : ''}</span><small>${num(i.count)} ราย</small></div>`).join('')
        : `<div class="combo-empty">${emptyText}</div>`;
    },
    open() { this.el.classList.add('open'); this.hl = -1; this.render(this.input.value === this.label(this.cur()) ? '' : this.input.value); },
    close() { this.el.classList.remove('open'); this.input.value = this.label(this.cur()); },
    cur() { return this.items.find((i) => i.depcode === this.value); },
    select(item) {
      this.value = item ? item.depcode : '';
      this.input.value = this.label(item && item.depcode ? item : null);
      this.el.classList.toggle('has-value', !!this.value);
      this.el.classList.remove('open');
    },
    init() {
      this.input.addEventListener('focus', () => { this.input.select(); this.open(); });
      this.input.addEventListener('input', () => { this.hl = 0; this.el.classList.add('open'); this.render(this.input.value); });
      this.input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { this.hl = Math.min(this.hl + 1, this.filtered.length - 1); this.render(this.input.value === this.label(this.cur()) ? '' : this.input.value); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { this.hl = Math.max(this.hl - 1, 0); this.render(this.input.value === this.label(this.cur()) ? '' : this.input.value); e.preventDefault(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (this.filtered[this.hl]) { this.select(this.filtered[this.hl]); onPick(); } }
        else if (e.key === 'Escape') { this.close(); this.input.blur(); }
      });
      this.list.addEventListener('mousedown', (e) => {
        const it = e.target.closest('.combo-item');
        if (!it) return;
        e.preventDefault();
        this.select(this.filtered[Number(it.dataset.i)]);
        onPick();
      });
      this.input.addEventListener('blur', () => setTimeout(() => this.close(), 120));
      this.el.querySelector('.clear').addEventListener('mousedown', (e) => { e.preventDefault(); this.select(null); onPick(); });
    },
  });
  const combo = makeCombo('depCombo', () => load(), 'ไม่พบจุดบริการ', 'ทั้งหมด');
  combo.init();

  // ---------- views ----------
  let view = 'dashboard';
  const STAGE_TITLES = { pre: 'ก่อนพบแพทย์', doctor: 'ห้องตรวจแพทย์', post: 'หลังพบแพทย์', rx: 'ห้องจ่ายยา', fin: 'การเงิน' };
  const isStage = (v) => Object.prototype.hasOwnProperty.call(STAGE_TITLES, v);
  const TITLES = { dashboard: 'แดชบอร์ดการมารับบริการ', visits: 'แดชบอร์ดข้อมูลผู้มารับบริการ OPD', er: 'ห้องฉุกเฉิน (ER)', appt: 'รายชื่อผู้ป่วยนัดหมาย', ...STAGE_TITLES };
  function setView(v) {
    view = TITLES[v] ? v : 'dashboard';
    document.querySelectorAll('.menu a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    $('view-dashboard').classList.toggle('hidden', view !== 'dashboard');
    $('view-visits').classList.toggle('hidden', view !== 'visits');
    $('view-er').classList.toggle('hidden', view !== 'er');
    $('view-stage').classList.toggle('hidden', !isStage(view));
    $('view-appt').classList.toggle('hidden', view !== 'appt');
    // เมนูคิวเรียลไทม์ / การนัดหมาย ไม่ใช้ตัวกรองวันที่ / ปุ่มของหน้าย้อนหลัง
    document.querySelectorAll('.hist-only').forEach((el) => el.classList.toggle('hidden', isStage(view) || view === 'appt'));
    document.querySelectorAll('.stage-only').forEach((el) => el.classList.toggle('hidden', !isStage(view)));
    // จุดบริการ / ผู้ป่วยนัด ใช้เฉพาะเมนู OPD
    document.querySelectorAll('.opd-only').forEach((el) => el.classList.toggle('hidden', view === 'er' || isStage(view)));
    $('pageTitle').textContent = TITLES[view];
    fitTables();
  }
  // ตารางยาว: ให้ความสูงพอดีจอ เพื่อให้แถบเลื่อนแนวนอนอยู่ในจอเสมอ ไม่ต้องเลื่อนหน้าลงจนสุดก่อน
  function fitTables() {
    requestAnimationFrame(() => document.querySelectorAll('#view-visits .table-wrap, #view-er .table-wrap').forEach((w) => {
      if (!w.offsetParent) return;
      const top = w.getBoundingClientRect().top + window.scrollY;
      w.style.maxHeight = Math.max(320, window.innerHeight - top - 28) + 'px';
    }));
  }
  window.addEventListener('resize', fitTables);
  // ซ่อน / แสดง การ์ดที่มี data-collapse · คลิกที่หัวข้อ · จำสถานะไว้ในเครื่อง
  document.querySelectorAll('.card[data-collapse]').forEach((card) => {
    const key = 'collapse.' + card.dataset.collapse, title = card.querySelector('.card-title');
    if (!title) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'collapse-btn';
    title.appendChild(btn);
    const set = (c) => { card.classList.toggle('collapsed', c); btn.textContent = c ? '▸ แสดง' : '▾ ซ่อน'; btn.title = c ? 'แสดงหัวข้อนี้' : 'ซ่อนหัวข้อนี้'; };
    set(localStorage.getItem(key) === '1');
    title.addEventListener('click', (e) => {
      if (e.target.closest('input, a, select') ) return;
      const c = !card.classList.contains('collapsed');
      set(c); localStorage.setItem(key, c ? '1' : '0'); fitTables();
    });
  });
  // /index (ไม่มี #) = เปิดหน้าข้อมูลผู้มารับบริการ (#visits)
  function route() {
    const h = location.hash.slice(1);
    if (!h || h === 'dashboard') { history.replaceState(null, '', '/index#visits'); return route(); } // กราฟแดชบอร์ดย้ายมาอยู่ท้ายหน้ารายชื่อแล้ว
    document.title = 'OPD 2 ชม. / ER · ' + (TITLES[h] || TITLES.dashboard);
    setView(h);
    if (isStage(view)) { $('stageSearch').value = ''; roomCombo.el.classList.remove('open'); loadStages(true); return; }
    if (view === 'appt') { loadAppt(true); return; }
    load();
  }
  window.addEventListener('hashchange', route);

  $('dStart').value = $('dEnd').value = today();
  let depKey = '';
  async function loadDeps() {
    const appt = $('onlyAppt').checked, noInv = $('noInv').checked;
    const key = [$('dStart').value, $('dEnd').value, appt, noInv].join('|');
    if (key === depKey) return;
    depKey = key;
    combo.set(await API.data('deps', { start: $('dStart').value, end: $('dEnd').value, appt, noInv }));
  }
  ['dStart', 'dEnd'].forEach((id) => $(id).addEventListener('change', () => {
    if ($('dEnd').value < $('dStart').value) $('dEnd').value = $('dStart').value;
    load();
  }));
  $('btnSearch').onclick = () => { depKey = ''; load(); };
  $('onlyAppt').addEventListener('change', load);
  $('fromScreen').addEventListener('change', load);
  $('noInv').addEventListener('change', load);
  // จำนวนที่ตัดออก (1 คนมีได้หลายอย่าง ยอดย่อยรวมกันจึงเกินยอดรวมได้)
  const invText = (c) => `ตัดคนที่มี investigation ออก ${num(c.total)} ราย (Lab ${num(c.lab)} · X-ray/CT/Ultrasound ${num(c.xray)} · หัตถการ ${num(c.proc)})`;
  const showCut = (d) => { if (d.invCut) $('pageSub').textContent += ' · ' + invText(d.invCut); };

  let seq = 0, exN = 0, lastParams = null;
  async function load() {
    const my = ++seq;
    const start = $('dStart').value, end = $('dEnd').value;
    if (!start || !end) return;
    alertEl.className = 'alert';
    const sec = $('view-' + view);
    sec.classList.add('loading');
    try {
      if (view === 'er') {
        const range = start === end ? thDate(start) : `${thDate(start)} – ${thDate(end)}`;
        $('pageSub').textContent = `${range} · ผู้ป่วยห้องฉุกเฉินทุกราย`;
        const d = await API.data('er', { start, end });
        if (my === seq) { lastSources = d.sources; lastUsage = d.drugUsage; renderEr(d); }
        return;
      }
      await loadDeps();
      const appt = $('onlyAppt').checked;
      const fromScreen = $('fromScreen').checked; // ไม่ใช้เวลาเปิด visit เริ่มนับที่ซักประวัติ
      const noInv = $('noInv').checked;
      const p = { start, end, dep: combo.value, appt, fromScreen, noInv };
      const range = start === end ? thDate(start) : `${thDate(start)} – ${thDate(end)}`;
      const depName = (combo.value ? combo.label(combo.cur()) : 'ทุกจุดบริการ') + (appt ? ' · เฉพาะผู้ป่วยนัด' : ' · ผู้ป่วยทั้งหมด') + (fromScreen ? ' · เริ่มนับจากซักประวัติ' : '') + (exN ? ` · ไม่นับ ${num(exN)} ห้อง` : '');
      $('pageSub').textContent = `${range} · ${depName}`;
      if (view === 'dashboard') {
        const d = await API.data('dashboard', p);
        if (my === seq) { lastSources = d.sources; lastUsage = d.drugUsage; renderDashboard(d); showCut(d); }
      } else {
        // รายชื่อ + กราฟท้ายหน้า (กราฟใช้ข้อมูลชุดเดียวกับแดชบอร์ดเดิม)
        lastParams = p;
        const sq = $('rowSearch').value.trim();
        const [d, g] = await Promise.all([API.data('visits', sq ? { ...p, q: sq } : p), API.data('dashboard', p)]);
        if (my === seq) {
          lastSources = d.sources; lastUsage = d.drugUsage;
          if (sq) { d.searchQ = sq; fullVisits = null; } else fullVisits = null;
          renderVisits(d); renderDashboard(g); showCut(d);
        }
      }
    } catch (e) {
      if (my === seq) API.showAlert(alertEl, e.message, false);
    } finally {
      if (my === seq) sec.classList.remove('loading');
    }
  }

  // ---------- คิวเรียลไทม์ตามขั้นตอน: 4 ช่องตามเวลาที่อยู่จุดนี้ ----------
  // เวลา = ตอนนี้ − เวลาที่จุดก่อนหน้าส่งคิวมา (ไม่ใช่เวลารวมตั้งแต่มาถึง) · หน้าเว็บนับต่อเองทุก 15 วินาที คนไข้จึงย้ายช่องได้ระหว่างรอบดึงข้อมูล
  const STAGE_REFRESH = 60; // วินาที: ดึงข้อมูลใหม่จากเซิร์ฟเวอร์
  const STAGE_TICK = 15;    // วินาที: นับเวลาต่อและย้ายช่องบนหน้าจอ
  let stageData = null, stageAt = 0, stageSeq = 0;
  const roomKey = 'stage.rooms.' + (user.login || user.name || '');
  let stageRooms = (() => { try { return JSON.parse(localStorage.getItem(roomKey)) || {}; } catch { return {}; } })();
  const roomOf = (v) => (stageRooms[v] && stageRooms[v].code) || '';
  API.data('stage_room_get', {}).then((r) => {
    stageRooms = r || {};
    localStorage.setItem(roomKey, JSON.stringify(stageRooms));
    if (stageData) { setStageBadges(); renderStage(); }
    if (typeof apptData !== 'undefined' && apptData) renderAppt();
  }).catch(() => {});
  const roomCombo = makeCombo('stageRoomCombo', () => {
    const it = roomCombo.cur();
    if (it && it.depcode) stageRooms[view] = { code: it.depcode, name: it.department }; else delete stageRooms[view];
    localStorage.setItem(roomKey, JSON.stringify(stageRooms));
    API.data('stage_room_save', { stage: view, code: it ? it.depcode : '', name: it ? it.department : '' })
      .catch((e) => API.showAlert(alertEl, 'บันทึกห้องที่เลือกไม่สำเร็จ: ' + e.message, false));
    if (stageData) setStageBadges();
    renderStage();
  }, 'ไม่พบห้อง', 'ทุกห้อง');
  roomCombo.init();
  const mins = (v) => (v === null || v === undefined ? '-' : `${Math.floor(v)} นาที`);
  const addNow = () => (Date.now() - stageAt) / 60000;
  const waitNow = (c) => (c.wait === null || c.wait === undefined ? null : c.wait + addNow());
  function laneNow(w) {
    if (w === null) return 'unknown';
    const l = stageData.lanes.find((x) => x.to !== null && w <= x.to);
    return l ? l.key : stageData.lanes[stageData.lanes.length - 1].key;
  }
  const stageItems = (g) => g.items.filter((c) => (!$('stageNoInv').checked || !c.hasInv) && (!$('stageOnlyAppt').checked || c.isAppt));
  // เฉพาะห้องที่เลือกไว้ของขั้นนั้น (ไม่ได้เลือก = ทุกห้อง)
  const inRoom = (c, key) => { const r = roomOf(key); return !r || (c.roomCode || c.room) === r; };
  const roomItems = (g) => stageItems(g).filter((c) => inRoom(c, g.key));
  function setStageBadges() {
    for (const g of stageData.stages) {
      const b = $('cnt-' + g.key);
      if (!b) continue;
      const items = roomItems(g);
      const red = items.filter((c) => laneNow(waitNow(c)) === 'red').length;
      b.textContent = num(items.length);
      b.title = (roomOf(g.key) ? `ห้องที่เลือก ${num(items.length)} ราย · ทุกห้อง ${num(stageItems(g).length)} ราย` : 'ทุกห้อง') + (red ? ` · นั่งรอเกิน 30 นาที ${red} ราย` : '');
      b.className = `badge ${red ? 'red' : 'gray'} m-nav-badge${items.length ? '' : ' hidden'}`;
    }
  }
  async function loadStages(first) {
    const my = ++stageSeq;
    if (first) { $('stageBoard').innerHTML = '<div class="card empty">กำลังโหลด...</div>'; $('stageUnknown').classList.add('hidden'); }
    if (isStage(view)) alertEl.className = 'alert';
    $('view-stage').classList.add('loading');
    try {
      const d = await API.data('mon_stages', {});
      if (my !== stageSeq) return;
      stageData = d; stageAt = Date.now();
      setStageBadges();
      renderStage();
    } catch (e) {
      if (my === stageSeq && isStage(view)) API.showAlert(alertEl, e.message, false);
    } finally {
      if (my === stageSeq) $('view-stage').classList.remove('loading');
    }
  }
  // About ของแต่ละเมนู: สั้น อ่านง่าย
  const STAGE_ABOUT = {
    pre: { who: 'คนที่ <b>ยังไม่ได้ซักประวัติ</b>',
      start: '<b>เปิด visit</b>', startNote: '',
      gone: 'เริ่มซักประวัติ',
      src: ['QN = <code>ovst.oqueue</code> · คิวจุดบริการ = <code>opd_qs_slot.queue_slot_number</code> (ล่าสุด)', 'เปิด visit = <code>ovst.vstdate + ovst.vsttime</code>', 'ซักประวัติ = <code>ovst_service_time</code> (OPD-SCREEN)'] },
    doctor: { who: 'คนที่ <b>ซักประวัติแล้ว แต่ยังไม่ได้ตรวจ</b> (อยู่ห้องไหนก็ได้ ยกเว้นห้องยา)',
      start: '<b>ซักประวัติเสร็จ</b>', startNote: 'ไม่มีเวลาเสร็จ ใช้เวลาเริ่มซักประวัติ',
      gone: 'แพทย์เริ่มตรวจ',
      src: ['QN = <code>ovst.oqueue</code> · คิวจุดบริการ = <code>opd_qs_slot.queue_slot_number</code> (ล่าสุด)', 'ซักประวัติ = <code>ovst_service_time</code> (OPD-SCREEN)', 'แพทย์ตรวจ = <code>ovst_service_time</code> (OPD-DOCTOR) หรือสถานะ ตรวจแล้ว / รอรับยา / รอชำระเงิน'] },
    post: { who: 'คนที่ <b>ตรวจเสร็จแล้ว แต่หลังพบแพทย์ยังไม่ได้บันทึก</b> (ไม่รวมคนที่อยู่การเงินแล้ว)',
      start: '<b>ตรวจเสร็จ</b>', startNote: 'ไม่มีเวลาเสร็จ ใช้เวลาเริ่มตรวจ · ไม่มีเวลาตรวจ ใช้เวลาทำหัตถการเสร็จ',
      gone: 'หลังพบแพทย์บันทึก (ทำนัด ให้คำแนะนำ ฯลฯ)',
      src: ['QN = <code>ovst.oqueue</code> · คิวจุดบริการ = <code>opd_qs_slot.queue_slot_number</code> (ล่าสุด)', 'ตรวจเสร็จ = <code>ovst_service_time</code> (OPD-DOCTOR)', 'ทำหัตถการเสร็จ = <code>doctor_operation.end_date_time</code> (ใช้เมื่อไม่มีเวลาตรวจ)', 'หลังพบแพทย์บันทึก = <code>ovst_service_time</code> (OPD-SCREEN) ที่ห้องชื่อ “หลังพบแพทย์”'] },
    rx: { who: 'คนที่ <b>มียา แต่ยังไม่ได้รับยา</b> — หลังพบแพทย์บันทึกแล้ว หรืออยู่ห้องยาแล้ว',
      start: '<b>ออกคิวยา</b>', startNote: 'ไม่มีคิว ใช้เวลาหลังพบแพทย์บันทึก · ไม่มีทั้งคู่ ใช้เวลาส่งคิวมาห้องยา',
      gone: 'ผู้จ่ายยาบันทึกจ่ายยา',
      src: ['QN = <code>ovst.oqueue</code> · คิวรับยา = <code>app_queue_opd.display</code>', 'ออกคิวยา = <code>app_queue_opd.issued_at</code> (sys_id 25 จ่ายยา OPD)', 'กลับมาจากการเงิน = การเงินเสร็จแล้ว (OPD-FINANCE / ใบเสร็จ) และอยู่ห้องยา → นับใหม่จากเวลาส่งกลับมาห้องยา (<code>opd_dep_queue.queue_datetime</code>)', 'จ่ายยา = <code>rx_dispenser_detail.rx_dispenser_datetime</code> (type 4 ผู้จ่ายยา)'] },
    fin: { who: 'คนที่ <b>ตรวจแล้ว และอยู่ห้องการเงินตอนนี้</b> — มียา: ห้องยาส่งมา · ไม่มียา: หลังพบแพทย์ส่งมา',
      start: '<b>ถูกส่งมาการเงิน</b>', startNote: 'เวลาส่งคิวเข้าห้องการเงิน · ไม่มี: มียา ใช้เวลาออกคิวยา / ไม่มียา ใช้เวลาหลังพบแพทย์บันทึก (ไม่มี ใช้ตรวจเสร็จ)',
      gone: 'การเงินส่งต่อไปจุดอื่น — มียา ส่งกลับห้องยา (ไปขึ้นเมนูห้องจ่ายยา ช่องแรก นับเวลาใหม่) · ไม่มียา ส่งออก / ส่งกลับบ้าน = จบ',
      src: ['อยู่การเงิน = ห้องปัจจุบัน <code>ovst.cur_dep</code> ชื่อมีคำว่า การเงิน / ชำระเงิน / เก็บเงิน', 'ส่งมาการเงิน = <code>opd_dep_queue.queue_datetime</code> ของห้องการเงิน', 'การเงินเสร็จ = <code>ovst_service_time</code> (OPD-FINANCE) หรือ <code>rcpt_print.bill_date_time</code>', 'มียา = มีรายการยาใน <code>opitemrece</code>'] },
  };
  function stageAboutHtml(v) {
    const a = STAGE_ABOUT[v];
    return `<h4>ใครแสดง</h4><p>${a.who}</p>
      <h4>เริ่มนับ</h4><p>${a.start} → ตอนนี้${a.startNote ? `<br><small class="muted">${a.startNote}</small>` : ''}</p>
      <h4>ชื่อหายเมื่อ</h4><p>${a.gone}</p>
      <h4>ข้อมูลจาก</h4><ul>${a.src.map((x) => `<li>${x}</li>`).join('')}<li>ห้อง = <code>ovst.cur_dep</code></li></ul>`;
  }
  const laneRange = (l) => (l.to === null ? '' : l.from ? `เกิน ${l.from} – ${l.to} นาที` : `ไม่เกิน ${l.to} นาที`);
  function stageCard(c, w) {
    const pre = view === 'pre', doc = view === 'doctor', post = view === 'post', rx = view === 'rx', fin = view === 'fin';
    return `<div class="sb-card">
      <div class="sb-top"><b>${esc(c.name || '-')}</b><span class="sb-wait">${mins(w)}</span></div>
      <div class="sb-kind">${c.isAppt ? `<span class="sb-tag appt" title="มีใบนัด (oapp) วันนี้">📅 ผู้ป่วยนัด${c.apptTime ? ` ${esc(c.apptTime)} น.` : ''}</span>` : '<span class="sb-tag walk" title="ไม่มีใบนัดวันนี้">🚶 Walk-in</span>'}</div>
      <div class="sb-qs">${c.q !== null && c.q !== undefined ? `<span class="sb-q" title="QN (ovst.oqueue)">QN ${esc(c.q)}</span>` : ''}${fin ? `<span class="sb-q ${c.hasDrug ? 'rxq' : 'slot'}" title="มียา / ไม่มียา (opitemrece)">${c.hasDrug ? '💊 มียา' : 'ไม่มียา'}</span>` : ''}${rx || (fin && c.hasDrug)
        ? (c.rxQueueNo ? `<span class="sb-q rxq" title="คิวรับยา (app_queue_opd.display)">คิวยา ${esc(c.rxQueueNo)}</span>` : '')
        : (c.slotQ ? `<span class="sb-q slot" title="คิวจุดบริการ (opd_qs_slot.queue_slot_number)">${esc(c.slotQ)}</span>` : '')}</div>
      <div class="sb-sub">HN ${esc(c.hn)}${c.age !== null && c.age !== undefined ? ` · ${c.age} ปี` : ''}</div>
      <div class="sb-sub">📍 ${esc(c.room)}${pre ? (c.arrive ? ` · เปิด visit ${esc(c.arrive)} น.` : '') : doc ? (c.screenDone ? ` · ซักประวัติเสร็จ ${esc(c.screenDone)} น.${c.screenNoEnd ? ' <small class="muted" title="ไม่มีเวลาซักประวัติเสร็จ ใช้เวลาเริ่มซักประวัติแทน">(เวลาเริ่ม)</small>' : ''}` : '') : post ? (c.examDone ? ` · ${c.examByProc ? 'ทำหัตถการเสร็จ' : 'ตรวจเสร็จ'} ${esc(c.examDone)} น.${c.examByProc ? ' <small class="muted" title="ไม่มีเวลาตรวจ ใช้เวลาทำหัตถการเสร็จแทน">(ไม่มีเวลาตรวจ)</small>' : ''}${c.examNoEnd ? ' <small class="muted" title="ไม่มีเวลาตรวจเสร็จ ใช้เวลาเริ่มตรวจแทน">(เวลาเริ่ม)</small>' : ''}` : '') : rx && c.finBack ? ` · กลับจากการเงิน${c.since ? ` ${esc(c.since)} น.` : c.finDone ? ` (การเงินเสร็จ ${esc(c.finDone)} น.)` : ''} <small class="muted" title="การเงินส่งกลับห้องยา นับเวลาใหม่">(นับใหม่)</small>`
        : fin ? ` · มาจาก${c.hasDrug ? 'ห้องยา' : 'หลังพบแพทย์'}${c.station !== 'finance' ? ' · <small class="muted" title="สถานะ visit = รอชำระเงิน แต่ห้องปัจจุบันยังไม่ใช่การเงิน">(สถานะรอชำระเงิน)</small>' : c.since ? ` · ส่งมา ${esc(c.since)} น.` : ''}${c.finDone ? ` · <b>ชำระแล้ว ${esc(c.finDone)} น.</b>` : ''}`
        : rx ? (c.rxQueueAt ? ` · ออกคิวยา ${esc(c.rxQueueAt)} น.` : c.postDone ? ` · หลังพบแพทย์บันทึก ${esc(c.postDone)} น.` : c.since ? ` · ส่งมาห้องยา ${esc(c.since)} น. <small class="muted" title="ไม่มีบันทึกหลังพบแพทย์ ใช้เวลาส่งคิวมาห้องยาแทน">(ไม่มีบันทึกหลังพบแพทย์)</small>` : '') : ''}</div>
      ${c.apptDoctor ? `<div class="sb-sub sb-doc" title="แพทย์ผู้นัด (oapp.doctor)">👨‍⚕️ แพทย์ผู้นัด: ${esc(c.apptDoctor)}</div>` : ''}
      <div class="sb-st">${esc(c.waitingFor)}${c.nudge ? ` <span class="badge red" title="${esc(c.nudge.note || '')}">📣 ขอเร่ง ${esc(c.nudge.at)}</span>` : ''}</div>
    </div>`;
  }
  function renderStage() {
    const d = stageData;
    if (!d || !isStage(view)) return;
    const g = d.stages.find((x) => x.key === view);
    if (!g) return;
    const all = stageItems(g);
    const noInv = $('stageNoInv').checked;
    const selRoom = roomOf(view);
    const inSel = selRoom ? all.filter((c) => inRoom(c, view)).length : all.length;
    $('pageSub').textContent = `วันนี้ ${thDate(d.today)} · ${g.desc} · ${selRoom ? `ห้องที่เลือก ${num(inSel)} ราย · ทุกห้อง ${num(all.length)} ราย` : `ผู้ป่วยในขั้นนี้ (ทุกห้อง) ${num(all.length)} ราย`}${noInv || $('stageOnlyAppt').checked ? ` (${[noInv ? 'เฉพาะคนที่ไม่มี Lab / X-ray' : '', $('stageOnlyAppt').checked ? 'เฉพาะผู้ป่วยนัด' : ''].filter(Boolean).join(' · ')} · ทั้งหมด ${num(g.count)} ราย)` : ''}`;
    $('stageUpdated').textContent = `รีเฟรชอัตโนมัติทุก ${STAGE_REFRESH / 60} นาที · ล่าสุด ${d.now} น.`;

    // ห้องที่มีผู้ป่วยในขั้นนี้ + ห้องที่เลือกไว้ (แม้ตอนนี้ไม่มีผู้ป่วย ก็ยังจำไว้)
    const rooms = new Map();
    for (const c of all) {
      const k = c.roomCode || c.room;
      const r = rooms.get(k) || { depcode: k, department: c.room, count: 0 };
      r.count++; rooms.set(k, r);
    }
    const saved = stageRooms[view];
    if (saved && saved.code && !rooms.has(saved.code)) rooms.set(saved.code, { depcode: saved.code, department: saved.name || saved.code, count: 0 });
    const stageRoom = roomOf(view);
    if (!roomCombo.el.classList.contains('open')) { // ไม่รบกวนตอนกำลังพิมพ์ค้นหา
      roomCombo.value = stageRoom;
      roomCombo.set([...rooms.values()].sort((x, y) => y.count - x.count || String(x.department).localeCompare(String(y.department), 'th')));
      roomCombo.select(roomCombo.cur() || null);
    }

    const q = $('stageSearch').value.trim().toLowerCase();
    const rows = all.filter((c) => (!stageRoom || (c.roomCode || c.room) === stageRoom)
      && (!q || [c.hn, String(c.q ?? ''), c.name, c.slotQ, c.rxQueueNo].some((x) => String(x || '').toLowerCase().includes(q))))
      .map((c) => ({ c, w: waitNow(c) }))
      .sort((a, b) => (b.w ?? -1) - (a.w ?? -1));
    const by = { unknown: [] };
    for (const l of d.lanes) by[l.key] = [];
    for (const r of rows) by[laneNow(r.w)].push(r);
    $('stageBoard').innerHTML = d.lanes.map((l) => `<div class="sb-col sb-${l.key}">
        <div class="sb-head"><div><b>${esc(l.label)}</b><small>${laneRange(l)}</small></div><span class="sb-n">${num(by[l.key].length)}</span></div>
        <div class="sb-list">${by[l.key].length ? by[l.key].map((r) => stageCard(r.c, r.w)).join('') : '<div class="sb-empty">ไม่มีผู้ป่วย</div>'}</div>
      </div>`).join('');
    const unk = by.unknown;
    $('stageUnknown').classList.toggle('hidden', !unk.length);
    $('stageUnknown').innerHTML = unk.length ? `<div class="card-title">${view === 'pre' ? 'ไม่มีเวลาเปิด visit' : view === 'doctor' ? 'ไม่มีเวลาซักประวัติ' : view === 'fin' ? 'ไม่มีเวลาส่งมาการเงิน' : view === 'rx' ? 'ไม่มีเวลาเริ่มรอที่ห้องยา' : 'ไม่มีเวลาตรวจ / หัตถการ'} ${num(unk.length)} ราย</div>
      <div class="card-sub">${view === 'pre' ? 'ไม่มีเวลาเปิด visit (ovst.vsttime)' : view === 'doctor' ? 'ไม่มีเวลาซักประวัติที่ใช้ได้' : 'ไม่มีเวลาตรวจและเวลาทำหัตถการที่ใช้ได้'} จึงจัดเข้าช่องไม่ได้</div>
      <div class="sb-unknown-list">${unk.map((r) => stageCard(r.c, null)).join('')}</div>` : '';
    $('stageNote').innerHTML = `นับเวลาจาก ${STAGE_ABOUT[view].start} → ตอนนี้ · กด ℹ About เมนูนี้ เพื่อดูรายละเอียด`;
  }
  $('stageSearch').addEventListener('input', renderStage);
  $('btnStageRefresh').onclick = () => loadStages(false);
  $('stageNoInv').checked = localStorage.getItem('stage.noInv') === '1';
  $('stageNoInv').addEventListener('change', (e) => {
    localStorage.setItem('stage.noInv', e.target.checked ? '1' : '0');
    if (stageData) { setStageBadges(); renderStage(); }
  });
  $('stageOnlyAppt').checked = localStorage.getItem('stage.onlyAppt') === '1';
  $('stageOnlyAppt').addEventListener('change', (e) => {
    localStorage.setItem('stage.onlyAppt', e.target.checked ? '1' : '0');
    if (stageData) { setStageBadges(); renderStage(); }
  });
  const stageAbout = $('stageAboutModal');
  $('btnStageAbout').onclick = () => {
    const a = STAGE_ABOUT[view];
    if (!a) return;
    $('stageAboutTitle').textContent = `ℹ About · ${STAGE_TITLES[view]}`;
    $('aboutStageNow').innerHTML = stageAboutHtml(view);
    stageAbout.classList.add('show');
    stageAbout.setAttribute('aria-hidden', 'false');
  };
  const closeStageAbout = () => { stageAbout.classList.remove('show'); stageAbout.setAttribute('aria-hidden', 'true'); };
  stageAbout.addEventListener('click', (e) => { if (e.target === stageAbout || e.target.closest('[data-close]')) closeStageAbout(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stageAbout.classList.contains('show')) closeStageAbout(); });
  // รีเฟรชทุก 1 นาทีเสมอ ไม่ว่าเปิดเมนูไหนอยู่ (ป้ายตัวเลขที่เมนูจึงอัปเดตด้วย) · หยุดชั่วคราวเมื่อซ่อนแท็บ
  setInterval(() => { if (!document.hidden) { loadStages(false); loadAppt(false); } }, STAGE_REFRESH * 1000);
  // นับเวลาต่อและย้ายช่องบนหน้าจอระหว่างรอบรีเฟรช
  setInterval(() => { if (stageData) { setStageBadges(); renderStage(); } }, STAGE_TICK * 1000);
  // กลับมาที่แท็บ: ถ้าข้อมูลเก่าเกิน 1 นาที ดึงใหม่ทันที
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - stageAt >= STAGE_REFRESH * 1000) loadStages(false);
  });
  // โหลดครั้งแรกเพื่อป้ายตัวเลข (ถ้าเปิดมาที่เมนูคิวเลย route() โหลดให้แล้ว)
  if (!isStage(location.hash.slice(1))) loadStages(false);

  // ---------- การนัดหมาย: รายชื่อผู้ป่วยนัด ----------
  // ห้องตรวจที่เลือกจำไว้ตาม user ที่ login (ใช้ที่เก็บเดียวกับห้องของเมนูคิว · key 'appt')
  let apptData = null, apptSeq = 0;
  $('apptDate').value = today();
  const apptRoom = () => roomOf('appt');
  const apptCombo = makeCombo('apptRoomCombo', () => {
    const it = apptCombo.cur();
    if (it && it.depcode) stageRooms.appt = { code: it.depcode, name: it.department }; else delete stageRooms.appt;
    localStorage.setItem(roomKey, JSON.stringify(stageRooms));
    API.data('stage_room_save', { stage: 'appt', code: it ? it.depcode : '', name: it ? it.department : '' })
      .catch((e) => API.showAlert(alertEl, 'บันทึกห้องที่เลือกไม่สำเร็จ: ' + e.message, false));
    renderAppt();
  }, 'ไม่พบห้องตรวจ', 'ทุกห้องตรวจ');
  apptCombo.init();
  function apptRooms() {
    const m = new Map();
    (apptData ? apptData.rows : []).forEach((r) => {
      const x = m.get(r.depcode) || { depcode: r.depcode, department: r.department, count: 0 };
      x.count++; m.set(r.depcode, x);
    });
    // ห้องที่จำไว้แต่วันนี้ไม่มีนัด: ยังคงเลือกไว้ (0 ราย) ไม่ล้างค่าที่จำ
    const saved = stageRooms.appt;
    if (saved && saved.code && !m.has(saved.code)) m.set(saved.code, { depcode: saved.code, department: saved.name || saved.code, count: 0 });
    return [...m.values()].filter((x) => x.depcode).sort((a, b) => b.count - a.count || String(a.department).localeCompare(String(b.department), 'th'));
  }
  async function loadAppt(show) {
    const my = ++apptSeq, sec = $('view-appt');
    if (show) sec.classList.add('loading');
    try {
      const d = await API.data('appt_list', { date: $('apptDate').value || today() });
      if (my !== apptSeq) return;
      apptData = d;
      renderAppt();
    } catch (e) {
      if (my === apptSeq) API.showAlert(alertEl, e.message, false);
    } finally {
      if (my === apptSeq) sec.classList.remove('loading');
    }
  }
  function renderAppt() {
    if (!apptData) return;
    if (!apptCombo.el.classList.contains('open')) {
      apptCombo.value = apptRoom();
      apptCombo.set(apptRooms());
      apptCombo.select(apptCombo.cur() || null);
    }
    const room = apptRoom();
    const q = $('apptSearch').value.trim().toLowerCase();
    const inRoomAll = apptData.rows.filter((r) => !room || r.depcode === room);
    const list = inRoomAll.filter((r) => !q || `${r.hn} ${r.ptname}`.toLowerCase().includes(q));
    // ทั้ง 2 กล่อง เรียงตามเวลานัด น้อยไปมาก (ไม่มีเวลานัดไว้ท้าย)
    const byTime = (a, b) => (a.nexttime || '99:99').localeCompare(b.nexttime || '99:99');
    const wait = list.filter((r) => !r.visited).sort(byTime);
    const done = list.filter((r) => r.visited).sort(byTime);
    const dash = '<span class="muted">-</span>';
    const qsCell = (r) => (r.qs_no ? `<b>${esc(r.qs_no)}</b>` : r.slot_name ? `<small>${esc(r.slot_name)}</small>` : dash);
    const base = (r) => `<td class="c">${esc(r.nexttime || '-')}</td><td>${esc(r.hn)}</td><td class="name">${esc(r.ptname)}</td><td>${r.doctor ? esc(r.doctor) : dash}</td><td>${r.cause ? esc(r.cause) : dash}</td>`;
    $('apptWaitBody').innerHTML = wait.length
      ? wait.map((r) => `<tr>${base(r)}</tr>`).join('')
      : `<tr><td colspan="5" class="empty">${q ? 'ไม่พบตามคำค้น' : 'ไม่มีผู้ป่วยนัดที่ยังไม่เปิด visit'}</td></tr>`;
    $('apptDoneBody').innerHTML = done.length
      ? done.map((r) => `<tr><td class="c">${qsCell(r)}</td>${base(r)}</tr>`).join('')
      : `<tr><td colspan="6" class="empty">${q ? 'ไม่พบตามคำค้น' : 'ยังไม่มีผู้ป่วยนัดที่เปิด visit'}</td></tr>`;
    const nWait = inRoomAll.filter((r) => !r.visited).length, nDone = inRoomAll.length - nWait;
    $('apptWaitCount').textContent = num(nWait);
    $('apptDoneCount').textContent = num(nDone);
    const b = $('cnt-appt'); b.textContent = num(nWait); b.classList.toggle('hidden', !inRoomAll.length);
    b.title = 'ผู้ป่วยนัดที่ยังไม่เปิด visit' + (room ? ' (ห้องที่เลือก)' : '');
    if (view === 'appt') {
      const roomName = room ? (stageRooms.appt && stageRooms.appt.name) || room : 'ทุกห้องตรวจ';
      $('pageSub').textContent = `${thDate(apptData.date)} · ${roomName} · นัดทั้งหมด ${num(inRoomAll.length)} ราย · ยังไม่เปิด visit ${num(nWait)} · เปิด visit แล้ว ${num(nDone)}`;
    }
  }
  $('apptDate').addEventListener('change', () => loadAppt(true));
  $('btnApptRefresh').onclick = () => loadAppt(true);
  $('apptSearch').addEventListener('input', renderAppt);
  if (location.hash.slice(1) !== 'appt') loadAppt(false); // โหลดครั้งแรกเพื่อป้ายตัวเลขที่เมนู

  // ---------- เมนู 1: แดชบอร์ด ----------
  const pctOf = (n, base) => (base ? (Math.round((n / base) * 1000) / 10).toFixed(1) + '%' : '-');
  // ติ๊ก "ใช้เวลาเริ่มซักประวัติ" = ไม่มีช่วงรอซักประวัติ บอกจำนวนที่ไม่มีจุดเริ่มแทน
  const avgNote = (d, o) => (d.fromScreen
    ? `นับจากเริ่มซักประวัติ · แพทย์ ${dur(o.avg_doctor)}${o.no_start ? ` · ไม่มีเวลาซักประวัติที่ใช้ได้ ${num(o.no_start)} ราย` : ''}`
    : `ซักประวัติ ${dur(o.avg_nurse)} · แพทย์ ${dur(o.avg_doctor)}`);
  function renderDashboard(d) {
    $('hourBasis').textContent = d.fromScreen ? 'เวลาเริ่มซักประวัติ' : 'เวลาเปิดบริการ';
    const deps = d.byDep;
    const focus = d.selected || d.overall;
    const sorted = [...deps].sort((a, b) => b.count - a.count);
    const okN = d.hourly.reduce((a, h) => a + h.ok, 0); // ไม่เกิน 2 ชม. (ตามจุดที่เลือก)
    const baseNote = `คิด % จาก${d.selected ? 'ผู้รับบริการจุดที่เลือก' : 'ผู้รับบริการทั้งหมด'} ${num(focus.count)} ราย`;
    const kpis = [
      { label: d.selected ? 'ผู้รับบริการ (จุดที่เลือก)' : 'ผู้รับบริการทั้งหมด', value: num(focus.count) + ' ราย', note: d.selected ? `จากทั้งหมด ${num(d.overall.count)} ราย` : `${deps.length} จุดบริการ`, accent: true },
      { label: 'ระยะเวลาเฉลี่ยรวมต่อคน', value: overVal(focus.avg_total), over: focus.avg_total > LIMIT, note: avgNote(d, focus) },
      { label: 'ไม่เกิน 2 ชั่วโมง', value: `<span style="color:#1e7b4a">✔ ${num(okN)}</span> ราย <span class="k-pct ok">${pctOf(okN, focus.count)}</span>`, ok: true, note: baseNote },
      { label: 'เกิน 2 ชั่วโมง', value: `<span style="color:var(--danger)">⚠ ${num(focus.over_count)}</span> ราย <span class="k-pct over">${pctOf(focus.over_count, focus.count)}</span>`, overBox: true, note: baseNote },
    ];
    $('kpis').innerHTML = kpis.map((k) => `<div class="kpi${k.accent ? ' accent' : ''}${k.over || k.overBox ? ' kpi-over' : ''}${k.ok ? ' kpi-ok' : ''}"><div class="k-label">${k.label}</div>
      <div class="k-value${k.sm ? ' sm' : ''}">${k.value}</div><div class="k-note">${k.note}</div></div>`).join('');

    if (!deps.length) {
      $('chartDep').innerHTML = $('chartAvg').innerHTML = '<div class="empty">ไม่มีข้อมูล</div>';
    } else {
      const maxC = Math.max(...deps.map((x) => x.count));
      $('chartDep').innerHTML = sorted.map((x, i) => `<div class="hbar${x.depcode === combo.value ? ' sel' : ''}"
          data-tip="<b>${esc(x.department)}</b>${num(x.count)} ราย · ${Math.round((x.count / d.overall.count) * 100)}%">
        <div class="lbl"><span class="rank">${i + 1}</span>${esc(x.department)}</div>
        <div class="track"><div class="fill" style="width:${(x.count / maxC) * 100}%"></div></div>
        <div class="val">${num(x.count)}</div></div>`).join('');

      const withAvg = sorted.filter((x) => x.avg_total !== null).sort((a, b) => b.avg_total - a.avg_total);
      const maxA = Math.max(LIMIT * 1.15, ...withAvg.map((x) => x.avg_total));
      $('chartAvg').innerHTML = withAvg.length ? withAvg.map((x, i) => `<div class="hbar${x.depcode === combo.value ? ' sel' : ''}${x.avg_total > LIMIT ? ' over' : ''}"
          data-tip="<b>${esc(x.department)}</b>เฉลี่ยรวม ${dur(x.avg_total)}<br>${d.fromScreen ? '' : `รอซักประวัติ ${dur(x.avg_nurse)} · `}รอแพทย์ ${dur(x.avg_doctor)}<br>เกิน 2 ชม. ${num(x.over_count)} ราย">
        <div class="lbl"><span class="rank">${i + 1}</span>${esc(x.department)}</div>
        <div class="track"><div class="fill" style="width:${(x.avg_total / maxA) * 100}%"></div>
          <div class="limit-line" style="left:${(LIMIT / maxA) * 100}%"></div></div>
        <div class="val${x.avg_total > LIMIT ? ' over' : ''}">${x.avg_total > LIMIT ? '⚠ ' : ''}${dur(x.avg_total)}</div></div>`).join('')
        : '<div class="empty">ยังไม่มีข้อมูลเวลาบริการ</div>';
    }

    // แท่งคู่ต่อชั่วโมง: เขียว = ไม่เกิน 2 ชม. · แดง = เกิน 2 ชม. (สเกลเดียวกัน)
    const maxH = Math.max(1, ...d.hourly.map((h) => Math.max(h.ok, h.over)));
    const hours = d.hourly.filter((h) => h.hour >= 6 && h.hour <= 22 || h.count > 0);
    const sum = (k) => d.hourly.reduce((a, h) => a + (h[k] || 0), 0);
    $('hourSub').textContent = d.selected ? d.selected.department : 'ทุกจุดบริการ';
    $('hourOkSum').textContent = num(sum('ok')) + ' ราย';
    $('hourOverSum').textContent = num(sum('over')) + ' ราย';
    const unknown = sum('unknown') + (d.fromScreen ? focus.no_start : 0);
    $('hourUnknown').textContent = unknown ? `ยังไม่มีระยะเวลารวม ${num(unknown)} ราย (ไม่แสดงในกราฟ)` : '';
    $('chartHour').innerHTML = hours.map((h) => {
      const hh = String(h.hour).padStart(2, '0');
      const pct = h.ok + h.over ? Math.round((h.over / (h.ok + h.over)) * 100) : 0;
      const tip = `<b>${hh}:00–${hh}:59</b>มาทั้งหมด ${num(h.count)} ราย<br><span style='color:#2e9d62'>■</span> ไม่เกิน 2 ชม. ${num(h.ok)} ราย<br><span style='color:#d9534f'>■</span> เกิน 2 ชม. ${num(h.over)} ราย (${pct}%)${h.unknown ? `<br>ยังไม่มีระยะเวลารวม ${num(h.unknown)} ราย` : ''}`;
      return `<div class="vgroup" data-tip="${tip}">
        <div class="vb ok" style="height:${(h.ok / maxH) * 100}%"></div>
        <div class="vb over" style="height:${(h.over / maxH) * 100}%"></div></div>`;
    }).join('');
    $('axisHour').innerHTML = hours.map((h) => `<span>${String(h.hour).padStart(2, '0')}</span>`).join('');
  }

  // ---------- เมนู 2: ตารางผู้รับบริการ ----------
  let lastVisits = null;
  // ตัวเลขเล็กใต้เวลา = ระยะเวลาของช่วงนั้น (from = นับจากจุดไหน) · overlap = เริ่มก่อนขั้นก่อนหน้าเสร็จ
  // จุดเริ่มนับปกติ (ไม่ต้องแสดง "จาก…") — แสดงเฉพาะเมื่อใช้จุดสำรอง
  const NORMAL_FROM = new Set(['มาถึง', 'ซักประวัติเสร็จ', 'แพทย์ตรวจเสร็จ', 'ออกคิวรับยา', 'เข้า ER', 'คัดแยก']);
  function waitLine(wait, from, overlap, normal) {
    if (overlap) return `<span class="badge overlap" title="เริ่มก่อน${esc(from || 'ขั้นก่อนหน้า')} จึงไม่นำมาคิดเฉลี่ย">เวลาทับซ้อน</span>`;
    if (wait === null || wait === undefined) return '';
    return `<span class="sub-wait" title="นับจาก${esc(from || '')}">+${dur(wait)}${from && (normal ? from !== normal : !NORMAL_FROM.has(from)) ? ` <i>จาก${esc(from)}</i>` : ''}</span>`;
  }
  // ช่องจ่ายยา: คนไข้ไม่มียา = เวลา 0
  // ช่องออกคิวรับยา: นับจากหลังพบแพทย์บันทึก → ออกคิว · ไม่มียา = -
  function queueCell(r) {
    if (r.no_drug) return '<span class="badge gray" title="ไม่มีรายการยาใน visit นี้">-</span>';
    return cellTime(r.queue_time, r.wait_queue, null, r.drug_time ? null : 'ยังไม่ออกคิว', r.queue_from, r.queue_overlap, 'หลังพบแพทย์บันทึก');
  }
  // ช่องห้องการเงิน: มียา = ห้องยาส่งไปการเงิน · ไม่มียา = หลังพบแพทย์ → การเงิน
  function finCell(r) {
    return cellTime(r.fin_time, r.wait_fin, r.fin_src, null, r.fin_from, r.fin_overlap, r.no_drug ? 'หลังพบแพทย์บันทึก' : (r.fin_from === 'ตรวจสอบยาเสร็จ' ? 'ตรวจสอบยาเสร็จ' : 'จ่ายยา'));
  }
  function drugCell(r) {
    if (r.no_drug) return '<span class="badge nodrug" title="ไม่มีรายการยาใน visit นี้">ไม่มียา</span><span class="sub-wait">+0 วิ.</span>';
    return cellTime(r.drug_time, r.wait_drug, r.drug_src, null, r.drug_from, r.drug_overlap);
  }
  function cellTime(t, wait, src, emptyText, from, overlap, normal) {
    if (!t) return `<span class="badge ${emptyText ? 'wait' : 'gray'}">${emptyText || '-'}</span>`;
    return `${t}${waitLine(wait, from, overlap, normal)}${src ? `<span class="src-tag">${esc(src)}</span>` : ''}`;
  }
  function renderVisits(d) {
    lastVisits = d;
    $('view-visits').classList.toggle('from-screen', !!d.fromScreen); // ซ่อนคอลัมน์เวลาเปิดบริการ
    $('legendNurse').textContent = d.fromScreen ? 'เริ่มนับที่เวลาเริ่มซักประวัติ' : 'ก่อนพบแพทย์ นับจากเปิด visit';
    updateCounts();
    drawRows();
    drawFoot();
    $('srcNote').textContent = 'วิธีคิดเวลาและที่มาของข้อมูล ดูได้ที่ปุ่ม “About” ด้านบน' + (d.truncated ? ' · แสดงสูงสุด 20,000 รายการ' : '');
  }

  // ค่าเฉลี่ยท้ายตาราง: ปกติใช้สรุปจากเซิร์ฟเวอร์ · ติ๊ก "เฉพาะเกิน 2 ชม." = เฉลี่ยเฉพาะกลุ่มนั้น
  function avgOf(arr) {
    const v = arr.filter((x) => x !== null && x !== undefined);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }
  // ตัวกรองจาก checkbox (ใช้ทั้งตารางและค่าเฉลี่ย)
  // ไม่เกิน 2 ชม. = มีระยะเวลารวม และไม่เกิน 120 นาที
  const isOk = (r) => r.total_min !== null && r.total_min !== undefined && !r.over;
  const passFilters = (r) => (!$('onlyOver').checked || r.over) && (!$('onlyOk').checked || isOk(r)) && (!$('onlyNoDrug').checked || r.no_drug) && (!$('onlyNoFin').checked || !r.fin_time);
  // 2 checkbox เลือกได้ทีละอัน (ติ๊กอันหนึ่ง อีกอันจะหลุด)
  function exclusive(a, b, after) {
    $(a).addEventListener('change', () => { if ($(a).checked) $(b).checked = false; after(); });
    $(b).addEventListener('change', () => { if ($(b).checked) $(a).checked = false; after(); });
  }
  function updateCounts() {
    const d = lastVisits;
    if (!d) return;
    $('overCount').textContent = num(d.rows.filter((r) => r.over).length);
    $('okCount').textContent = num(d.rows.filter(isOk).length);
    $('noDrugCount').textContent = num(d.rows.filter((r) => r.no_drug).length);
    $('noFinCount').textContent = num(d.rows.filter((r) => !r.fin_time).length);
    // แดชบอร์ด 3 กล่อง: ทั้งหมด / เกิน 2 ชม. / ไม่เกิน 2 ชม. (คลิกกล่องเพื่อกรองตาราง)
    const all = d.rows.length, ov = d.rows.filter((r) => r.over).length, ok = d.rows.filter(isOk).length;
    const pct = () => `คิด % จาก${combo.value ? 'ผู้รับบริการจุดที่เลือก' : 'ผู้รับบริการทั้งหมด'} ${num(all)} ราย`;
    const box = (cls, f, label, val, note) => `<div class="kpi kpi-click ${cls}" data-f="${f}" title="คลิกเพื่อกรองตาราง"><div class="k-label">${label}</div>
      <div class="k-value">${val}</div><div class="k-note">${note}</div></div>`;
    const rest = all - ov - ok;
    $('visitKpis').innerHTML =
      box('accent', 'all', 'คนไข้ทั้งหมด', num(all) + ' ราย', rest ? `ยังไม่ครบขั้นตอน (ไม่มีเวลารวม) ${num(rest)} ราย` : 'คลิกเพื่อแสดงทั้งหมด') +
      (() => {
        // ใช้ค่าเฉลี่ยเดียวกับแถวสรุปท้ายตาราง (ทั้งหมด หรือเฉพาะจุดที่เลือก)
        const o = (d.summary && d.summary.overall) || {};
        const avg = o.avg_total ?? avgOf(d.rows.map((r) => r.total_min));
        return `<div class="kpi${avg > LIMIT ? ' kpi-over' : ''}"><div class="k-label">ระยะเวลาเฉลี่ยรวมต่อคน</div>
          <div class="k-value">${overVal(avg)}</div><div class="k-note">${avgNote(d, o)}</div></div>`;
      })() +
      box('kpi-over', 'over', 'เกิน 2 ชั่วโมง', `<span style="color:var(--danger)">⚠ ${num(ov)}</span> ราย <span class="k-pct over">${pctOf(ov, all)}</span>`, pct()) +
      box('kpi-ok', 'ok', 'ไม่เกิน 2 ชั่วโมง', `<span style="color:#1e7b4a">✔ ${num(ok)}</span> ราย <span class="k-pct ok">${pctOf(ok, all)}</span>`, pct());
    markKpiFilter();
  }
  function markKpiFilter() {
    const f = $('onlyOver').checked ? 'over' : $('onlyOk').checked ? 'ok' : 'all';
    document.querySelectorAll('#visitKpis .kpi[data-f]').forEach((b) => b.classList.toggle('on', b.dataset.f === f));
  }
  $('visitKpis').addEventListener('click', (e) => {
    const b = e.target.closest('.kpi[data-f]');
    if (!b) return;
    $('onlyOver').checked = b.dataset.f === 'over';
    $('onlyOk').checked = b.dataset.f === 'ok';
    drawRows(); drawFoot(); markKpiFilter();
  });
  function drawFoot() {
    const d = lastVisits;
    if (!d) return;
    const onlyOver = $('onlyOver').checked, onlyOk = $('onlyOk').checked, noDrug = $('onlyNoDrug').checked, noFin = $('onlyNoFin').checked;
    let s = d.summary;
    if (onlyOver || onlyOk || noDrug || noFin) {
      const rows = d.rows.filter(passFilters);
      const o = { count: rows.length, over_count: rows.filter((r) => r.over).length,
        avg_nurse: avgOf(rows.map((r) => r.wait_nurse)), avg_doctor: avgOf(rows.map((r) => r.wait_doctor)), avg_post: avgOf(rows.map((r) => r.wait_post)), avg_queue: avgOf(rows.map((r) => r.wait_queue)), avg_fin: avgOf(rows.map((r) => r.wait_fin)),
        avg_drug: avgOf(rows.map((r) => (r.no_drug ? null : r.wait_drug))), avg_total: avgOf(rows.map((r) => r.total_min)) };
      s = { overall: o };
    }
    const avgCells = (x) => `<td class="c">${dur(x.avg_nurse)}</td><td class="c">${dur(x.avg_doctor)}</td><td class="c">${dur(x.avg_post)}</td><td class="c">${dur(x.avg_queue)}</td><td class="c">${dur(x.avg_drug)}</td><td class="c">${dur(x.avg_fin)}</td>
      <td class="num${x.avg_total > LIMIT ? ' td-over' : ''}">${dur(x.avg_total)}</td>`;
    // ไม่เลือกห้อง = สรุปรวมทั้งหมดแถวเดียว · เลือกห้อง = สรุปเฉพาะห้องที่เลือก
    let foot = '';
    const lbl = (combo.value ? `เฉลี่ย ${esc(combo.cur() ? combo.cur().department : '')}` : 'เฉลี่ยทั้งหมด') + (onlyOver ? ' เฉพาะที่เกิน 2 ชม.' : '') + (onlyOk ? ' เฉพาะที่ไม่เกิน 2 ชม.' : '') + (noDrug ? ' เฉพาะที่ไม่มียา' : '') + (noFin ? ' เฉพาะที่ไม่ต้องไปการเงิน' : '');
    const note = onlyOver || onlyOk ? `${num(s.overall.count)} ราย` : `${num(s.overall.count)} ราย · เกิน 2 ชม. ${num(s.overall.over_count)} ราย`;
    foot += `<tr class="grand"><td></td><td colspan="${d.fromScreen ? 4 : 5}">${lbl} (${note})</td>${avgCells(s.overall)}</tr>`;
    $('tfoot').innerHTML = s.overall.count ? foot : '';
  }
  // ---------- การเรียง: ค่าเริ่มต้น = วันที่ + เวลาเปิดบริการ น้อยไปมาก · คลิกหัวคอลัมน์เพื่อเปลี่ยน ----------
  const sort = { key: 'visit', dir: 1 };
  const sortVal = (r, k) => (k === 'visit' ? r.vstdate + ' ' + (r.start_time || '99') : r[k]);
  function sortRows(rows) {
    const k = sort.key, dir = sort.dir;
    return [...rows].sort((a, b) => {
      const x = sortVal(a, k), y = sortVal(b, k);
      const xn = x === null || x === undefined || x === '', yn = y === null || y === undefined || y === '';
      if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1; // ค่าว่างไว้ท้ายเสมอ
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'th');
      return c * dir || sortVal(a, 'visit').localeCompare(sortVal(b, 'visit'));
    });
  }
  function markSort() {
    document.querySelectorAll('th.sortable').forEach((th) => {
      th.classList.toggle('asc', th.dataset.sort === sort.key && sort.dir === 1);
      th.classList.toggle('desc', th.dataset.sort === sort.key && sort.dir === -1);
    });
  }
  document.querySelectorAll('th.sortable').forEach((th) => th.addEventListener('click', () => {
    // ลากเลือกข้อความเพื่อ copy = ไม่เรียง · คลิกเฉย ๆ = เรียง
    if (String(window.getSelection() || '').length) return;
    if (sort.key === th.dataset.sort) sort.dir = -sort.dir; else { sort.key = th.dataset.sort; sort.dir = 1; }
    markSort(); drawRows();
  }));
  markSort();

  function drawRows() {
    const d = lastVisits;
    if (!d) return;
    // ค้นหา: เซิร์ฟเวอร์กรองด้วย HN / ชื่อ / นามสกุลจริงมาให้แล้ว (lastVisits = ผลค้นหา)
    const rows = sortRows(d.rows.filter((r) => passFilters(r)));
    $('visitListCount').textContent = `(${num(rows.length)} ราย)${d.searchQ ? ` · ผลค้นหา “${d.searchQ}”` : ''}`;
    if (!rows.length) { $('tbody').innerHTML = '<tr><td colspan="13" class="empty">ไม่มีข้อมูล</td></tr>'; return; }
    $('tbody').innerHTML = rows.map((r, i) => `<tr class="${r.over ? 'over' : ''}">
      <td class="c">${i + 1}</td><td>${thDate(r.vstdate)}</td><td class="c">${r.vsttime || '-'}</td><td>${esc(r.hn)}</td>
      <td class="nm" title="${esc(r.ptname)}">${esc(r.ptname)}</td><td>${esc(r.department)}</td>
      <td class="c">${cellTime(r.nurse_time, r.wait_nurse, r.nurse_src, d.fromScreen ? 'ไม่มีเวลาซักประวัติที่ใช้ได้' : 'ยังไม่ได้ซักประวัติ', 'มาถึง')}</td><td class="c">${cellTime(r.doctor_time, r.wait_doctor, null, 'ยังไม่ได้พบแพทย์', r.doctor_from, r.doctor_overlap)}</td>
      <td class="c">${cellTime(r.post_time, r.wait_post, null, null, r.post_from, r.post_overlap)}</td><td class="c">${queueCell(r)}</td><td class="c">${drugCell(r)}</td><td class="c">${finCell(r)}</td>
      <td class="num total">${dur(r.total_min)}${r.over ? ' ⚠' : ''}${r.total_min !== null && !r.complete ? ' <span class="badge gray" title="ยังไม่มีเวลาจ่ายยา">ยังไม่ครบ</span>' : ''}</td></tr>`).join('');
  }
  // ค้นหา HN / ชื่อ / นามสกุล: ส่งคำค้นไปเซิร์ฟเวอร์ (ข้อมูลในหน้าเว็บปิดบังไว้ ค้นจากหน้าเว็บไม่ได้) · ล้างคำค้น = กลับไปรายชื่อทั้งหมด
  let fullVisits = null, searchT = 0, searchSeq = 0;
  async function runSearch() {
    const q = $('rowSearch').value.trim();
    const my = ++searchSeq;
    if (!q) { if (fullVisits) { const f = fullVisits; fullVisits = null; renderVisits(f); } return; }
    if (!lastParams) return;
    $('view-visits').classList.add('loading');
    try {
      const d = await API.data('visits', { ...lastParams, q });
      if (my !== searchSeq) return;
      if (!fullVisits) fullVisits = lastVisits;
      d.searchQ = q;
      renderVisits(d);
    } catch (e) {
      if (my === searchSeq) API.showAlert(alertEl, e.message, false);
    } finally {
      if (my === searchSeq) $('view-visits').classList.remove('loading');
    }
  }
  $('rowSearch').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 400); });
  $('rowSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(searchT); runSearch(); } });
  new MutationObserver(fitTables).observe(document.querySelector('.main'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  exclusive('onlyOver', 'onlyOk', () => { drawRows(); drawFoot(); markKpiFilter(); });
  // ไม่มียา: ใช้ร่วมกับ เกิน / ไม่เกิน 2 ชม. ได้
  $('onlyNoDrug').addEventListener('change', () => { drawRows(); drawFoot(); });
  $('onlyNoFin').addEventListener('change', () => { drawRows(); drawFoot(); });

  // ---------- เมนู 3: ห้องฉุกเฉิน (ER) ----------
  let lastEr = null;
  const erSort = { key: 'visit', dir: 1 };
  const erVal = (r, k) => (k === 'visit' ? r.vstdate + ' ' + (r.enter_time || '') : k === 'crit_sort' ? (r.crit.met === false ? 0 : r.crit.met ? 1 : 2) : r[k]);
  const levelBadge = (r) => (r.level_name ? `<span class="lv lv${r.level_id || 0}">${esc(r.level_name)}</span>` : '<span class="lv lv0">ยังไม่ระบุระดับ</span>');
  // เกณฑ์ ER ตามระดับคัดแยก (คำนวณที่เซิร์ฟเวอร์: r.crit)
  const critValue = (c) => (c.key === 'total' ? dur(c.value) : dur(c.value));
  function critBadge(r) {
    const c = r.crit;
    if (c.met === null) return `<span class="badge gray" title="ยังไม่มีเวลาสำหรับเกณฑ์ ${esc(c.label)}">ยังไม่มีข้อมูล</span><span class="crit-lbl">${esc(c.label)}</span>`;
    return `<span class="badge ${c.met ? 'okc' : 'red'}">${c.met ? '✔ ผ่าน' : '⚠ ไม่ผ่าน'}</span><span class="crit-lbl">${esc(c.label)}<br>ได้ ${critValue(c)}</span>`;
  }
  // เหตุผลที่ไม่ผ่าน / ยังไม่มีข้อมูล (ผ่าน = ไม่ต้องอธิบาย)
  function critReason(r) {
    const c = r.crit;
    if (c.met === true) return '<span class="muted">-</span>';
    const t = (x) => esc(x || '-');
    const lines = [];
    if (c.met === null) {
      if (c.key === 'triage') lines.push('ไม่มีเวลาคัดแยก จึงวัดเกณฑ์ไม่ได้');
      else if (c.key === 'doctor') lines.push(r.doctor_time ? 'เวลาแพทย์เริ่มรักษาไม่ถูกต้อง (ก่อนเข้า ER หรือเกิน 24 ชม.)' : 'ยังไม่มีเวลาแพทย์เริ่มรักษา จึงวัดเกณฑ์ไม่ได้');
      else lines.push('ยังไม่มีเวลาใดหลังเข้า ER จึงวัดเกณฑ์ไม่ได้');
      return `<div class="reason na">${lines.join('<br>')}</div>`;
    }
    const over = dur(c.value - c.target);
    if (c.key === 'triage') {
      lines.push(`<b>คัดแยกช้า</b> ใช้ ${dur(c.value)} เกินเกณฑ์ 4 นาที ไป ${over}`);
      lines.push(`เข้า ER ${t(r.enter_time)} → คัดแยก ${t(r.triage_time)}`);
    } else if (c.key === 'doctor') {
      lines.push(`<b>พบแพทย์ช้า</b> ใช้ ${dur(c.value)} เกินเกณฑ์ 10 นาที ไป ${over}`);
      lines.push(`เข้า ER ${t(r.enter_time)} → แพทย์ ${t(r.doctor_time)}`);
      if (r.wait_triage !== null && r.wait_doctor !== null) lines.push(`แยกเป็น รอคัดแยก ${dur(r.wait_triage)} + รอแพทย์หลังคัดแยก ${dur(r.wait_doctor)}`);
    } else {
      lines.push(`<b>อยู่ใน ER นาน</b> รวม ${dur(c.value)} เกินเกณฑ์ 2 ชม. ไป ${over}`);
      if (r.lab_after_out) lines.push(`ผล lab ออก ${t(r.lab_time)} หลังออกจาก ER ${t(r.out_time)} จึงนับถึงเวลาผล lab`);
      else if (!r.complete) lines.push('ยังไม่มีเวลาออกจาก ER นับถึงเวลาจุดสุดท้ายที่มีบันทึก');
      else lines.push(`เข้า ER ${t(r.enter_time)} → ออก ${t(r.out_time)}`);
      // ช่วงที่ใช้เวลานานที่สุด
      const seg = [['รอคัดแยก', r.wait_triage], ['รอแพทย์', r.wait_doctor], ['รอรับยา', r.no_drug ? null : r.wait_drug], ['รอผล lab (นับจากเข้า ER)', r.lab_min]]
        .filter((x) => x[1] !== null && x[1] !== undefined).sort((a, b) => b[1] - a[1]);
      if (seg.length) lines.push(`ช่วงที่นานที่สุด: ${seg[0][0]} ${dur(seg[0][1])}`);
    }
    return `<div class="reason">${lines.join('<br>')}</div>`;
  }
  function erSummary(rows) {
    return { count: rows.length, over_count: rows.filter((r) => r.over).length, ok_count: rows.filter((r) => r.ok).length,
      avg_triage: avgOf(rows.map((r) => r.wait_triage)), avg_doctor: avgOf(rows.map((r) => r.wait_doctor)),
      avg_drug: avgOf(rows.map((r) => (r.no_drug ? null : r.wait_drug))), avg_total: avgOf(rows.map((r) => r.total_min)) };
  }
  function renderEr(d) {
    lastEr = d;
    const o = d.summary.overall;
    const kpis = [
      { label: 'ผู้ป่วยห้องฉุกเฉิน', value: num(o.count) + ' ราย', note: `ออกจาก ER แล้ว ${num(d.rows.filter((r) => r.complete).length)} ราย`, accent: true },
      { label: 'เฉลี่ย เข้า ER → คัดแยก', value: dur(o.avg_triage), note: 'door-to-triage' },
      { label: 'เฉลี่ย เข้า ER → แพทย์เริ่มรักษา', value: dur(o.avg_door_doctor), note: 'door-to-doctor' },
      { label: 'เฉลี่ยรวม เข้า → ออกจาก ER (รวม lab)', value: overVal(o.avg_total), over: o.avg_total > LIMIT, note: 'length of stay' },
      { label: 'ผ่านเกณฑ์ตามระดับ', value: `<span style="color:#1e7b4a">✔ ${num(o.ok_count)}</span> ราย`, ok: true, note: o.count ? `${Math.round((o.ok_count / o.count) * 100)}% ของผู้ป่วย ER` : '' },
      { label: 'ไม่ผ่านเกณฑ์ตามระดับ', value: `<span style="color:var(--danger)">⚠ ${num(o.over_count)}</span> ราย`, note: o.count ? `${Math.round((o.over_count / o.count) * 100)}% ของผู้ป่วย ER` : '' },
    ];
    $('erKpis').innerHTML = kpis.map((k) => `<div class="kpi${k.accent ? ' accent' : ''}${k.over ? ' kpi-over' : ''}${k.ok ? ' kpi-ok' : ''}"><div class="k-label">${k.label}</div>
      <div class="k-value">${k.value}</div><div class="k-note">${k.note}</div></div>`).join('');
    $('erLevels').innerHTML = d.summary.byLevel.length ? d.summary.byLevel.map((l) => `<div class="level-card">
        <span class="lv lv${l.level_id || 0}">${esc(l.level_name)}</span>
        <b>${num(l.count)} ราย</b>
        <small class="crit-goal">เกณฑ์: ${esc(l.crit.label)}</small>
        <small>ผ่าน <span class="okc-t">${num(l.ok_count)}</span> · ไม่ผ่าน <span class="td-over">${num(l.over_count)}</span>${l.count - l.ok_count - l.over_count ? ` · ไม่มีข้อมูล ${num(l.count - l.ok_count - l.over_count)}` : ''}</small>
        <small>เฉลี่ย <span class="${l.avg_crit !== null && l.avg_crit > l.crit.target ? 'td-over' : 'okc-t'}">${dur(l.avg_crit)}</span></small></div>`).join('')
      : '<div class="empty">ไม่มีข้อมูล</div>';
    $('erOverCount').textContent = num(o.over_count);
    $('erOkCount').textContent = num(o.ok_count);
    drawEr();
  }
  function drawEr() {
    const d = lastEr;
    if (!d) return;
    const q = $('erSearch').value.trim().toLowerCase();
    const onlyOver = $('erOnlyOver').checked, onlyOk = $('erOnlyOk').checked;
    const erPass = (r) => (!onlyOver || r.over) && (!onlyOk || r.ok);
    const filtered = d.rows.filter((r) => erPass(r) && (!q || `${r.hn} ${r.ptname}`.toLowerCase().includes(q)));
    const k = erSort.key, dir = erSort.dir;
    const rows = [...filtered].sort((a, b) => {
      const x = erVal(a, k), y = erVal(b, k);
      const xn = x === null || x === undefined || x === '', yn = y === null || y === undefined || y === '';
      if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'th');
      return c * dir || erVal(a, 'visit').localeCompare(erVal(b, 'visit'));
    });
    $('erBody').innerHTML = rows.length ? rows.map((r, i) => `<tr class="${r.over ? 'over' : ''}">
      <td class="c">${i + 1}</td><td>${thDate(r.vstdate)}</td><td class="c">${esc(r.enter_time || '-')}</td><td>${esc(r.hn)}</td>
      <td class="nm" title="${esc(r.ptname)}">${esc(r.ptname)}</td><td>${levelBadge(r)}</td>
      <td class="c">${cellTime(r.triage_time, r.wait_triage, r.triage_src, null, 'เข้า ER')}</td>
      <td class="c">${cellTime(r.doctor_time, r.wait_doctor, null, 'ยังไม่ได้พบแพทย์', r.doctor_from, r.doctor_overlap)}</td>
      <td class="c">${drugCell(r)}</td>
      <td class="c">${r.lab_time ? `${r.lab_time}<span class="sub-wait" title="นับจากเข้า ER">+${dur(r.lab_min)}</span>${r.lab_after_out ? '<span class="src-tag">ผลออกหลังออกจาก ER</span>' : ''}` : r.lab_count ? '<span class="badge wait">รอผล lab</span>' : '<span class="badge gray">ไม่มี lab</span>'}</td>
      <td class="c">${cellTime(r.out_time, r.out_min, r.out_src, null, 'เข้า ER')}</td>
      <td class="total">${dur(r.total_min)}${r.total_min !== null && !r.complete ? ' <span class="badge gray" title="ยังไม่มีเวลาออกจาก ER">ยังไม่ออก</span>' : ''}</td>
      <td class="crit">${critBadge(r)}</td><td class="why">${critReason(r)}</td></tr>`).join('')
      : '<tr><td colspan="14" class="empty">ไม่มีข้อมูล</td></tr>';
    // ค่าเฉลี่ยท้ายตาราง ตามรายการที่แสดง (ติ๊กเกิน 2 ชม. = เฉลี่ยเฉพาะกลุ่มนั้น)
    const s = onlyOver || onlyOk ? erSummary(d.rows.filter(erPass)) : d.summary.overall;
    $('erFoot').innerHTML = s.count ? `<tr class="grand"><td></td><td colspan="5">เฉลี่ยห้องฉุกเฉิน${onlyOver ? ' เฉพาะที่ไม่ผ่านเกณฑ์' : ''}${onlyOk ? ' เฉพาะที่ผ่านเกณฑ์' : ''} (${num(s.count)} ราย${onlyOver || onlyOk ? '' : ` · ผ่าน ${num(s.ok_count)} · ไม่ผ่าน ${num(s.over_count)} ราย`})</td>
      <td class="c">${dur(s.avg_triage)}</td><td class="c">${dur(s.avg_doctor)}</td><td class="c">${dur(s.avg_drug)}</td><td></td><td></td>
      <td class="${s.avg_total > LIMIT ? 'td-over' : ''}">${dur(s.avg_total)}</td><td></td><td></td></tr>` : '';
  }
  function markErSort() {
    document.querySelectorAll('th.er-sortable').forEach((th) => {
      th.classList.toggle('asc', th.dataset.sort === erSort.key && erSort.dir === 1);
      th.classList.toggle('desc', th.dataset.sort === erSort.key && erSort.dir === -1);
    });
  }
  document.querySelectorAll('th.er-sortable').forEach((th) => th.addEventListener('click', () => {
    if (String(window.getSelection() || '').length) return;
    if (erSort.key === th.dataset.sort) erSort.dir = -erSort.dir; else { erSort.key = th.dataset.sort; erSort.dir = 1; }
    markErSort(); drawEr();
  }));
  markErSort();
  $('erSearch').addEventListener('input', drawEr);
  exclusive('erOnlyOver', 'erOnlyOk', drawEr);

  // ---------- ห้องที่ไม่นับเวลา ----------
  const exModal = $('exModal');
  let exAll = [], exSel = new Set();
  function setExCount(n) {
    exN = n;
    $('exCount').textContent = num(n);
    $('exCount').className = 'badge ' + (n ? 'red' : 'gray');
  }
  function drawExList() {
    const q = $('exSearch').value.trim().toLowerCase();
    const only = $('exOnlySel').checked;
    // ห้องที่เลือกไว้ขึ้นก่อน
    const list = exAll.filter((d) => (!only || exSel.has(d.depcode)) && (!q || `${d.department} ${d.depcode}`.toLowerCase().includes(q)))
      .sort((a, b) => (exSel.has(b.depcode) - exSel.has(a.depcode)) || String(a.department).localeCompare(String(b.department), 'th'));
    $('exList').innerHTML = list.length ? list.slice(0, 400).map((d) => `<label class="ex-item${exSel.has(d.depcode) ? ' on' : ''}">
        <input type="checkbox" data-dep="${esc(d.depcode)}"${exSel.has(d.depcode) ? ' checked' : ''}>
        <span>${esc(d.department)}</span><small>[${esc(d.depcode)}]</small></label>`).join('')
      : '<div class="empty">ไม่พบห้อง</div>';
    $('exSummary').textContent = `เลือกไว้ ${num(exSel.size)} ห้อง`;
  }
  async function openExclude() {
    exModal.classList.add('show');
    $('exList').innerHTML = '<div class="empty">กำลังโหลด...</div>';
    try {
      const r = await API.data('alldeps', {});
      exAll = r.departments; exSel = new Set(r.excluded);
      drawExList();
      $('exSearch').focus();
    } catch (e) { $('exList').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  $('btnExclude').onclick = openExclude;
  $('exSearch').addEventListener('input', drawExList);
  $('exOnlySel').addEventListener('change', drawExList);
  $('exList').addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-dep]');
    if (!cb) return;
    cb.checked ? exSel.add(cb.dataset.dep) : exSel.delete(cb.dataset.dep);
    cb.closest('.ex-item').classList.toggle('on', cb.checked);
    $('exSummary').textContent = `เลือกไว้ ${num(exSel.size)} ห้อง`;
  });
  $('exSave').onclick = async () => {
    try {
      const r = await API.busy($('exSave'), () => API.data('excluded_set', { deps: [...exSel] }));
      setExCount(r.excluded.length);
      exModal.classList.remove('show');
      depKey = ''; load();
    } catch (e) { API.showAlert(alertEl, e.message, false); }
  };
  exModal.addEventListener('click', (e) => { if (e.target === exModal || e.target.closest('[data-close]')) exModal.classList.remove('show'); });
  API.data('alldeps', {}).then((r) => setExCount(r.excluded.length)).catch(() => {});

  // ---------- About (ใช้ร่วมกันทุกเมนู) ----------
  let lastSources = null, lastUsage = null;
  const modal = $('aboutModal');
  function openAbout() {
    const s = lastSources;
    $('aboutSrc').textContent = s
      ? `ฐานข้อมูลที่เชื่อมต่ออยู่: ซักประวัติ = ${s.nurse || 'ไม่พบตาราง'} · แพทย์ = ${s.doctor || 'ไม่พบตาราง'}`
      : '';
    // ลำดับแหล่งเวลาจ่ายยา + จำนวนรายที่ใช้แต่ละแหล่ง (ตามช่วงวันที่/ห้องที่แสดงอยู่)
    const u = lastUsage || {};
    const total = Object.values(u).reduce((a, b) => a + b, 0);
    const isEr = view === 'er';
    modal.querySelector('.about-opd').classList.toggle('hidden', isEr);
    modal.querySelector('.about-er').classList.toggle('hidden', !isEr);
    $('aboutTitle').textContent = isEr ? 'ℹ About · ห้องฉุกเฉิน (ER) คิดจากอะไร' : 'ℹ About · OPD คิดจากอะไร';
    $(isEr ? 'aboutDrugEr' : 'aboutDrug').innerHTML = s && s.drug ? s.drug.map((d) => `<li class="${d.available ? '' : 'na'}">${esc(d.label)}
        ${d.available ? (u[d.short] ? `<span class="badge green">ใช้ ${num(u[d.short])} ราย</span>` : '<span class="badge gray">ไม่มีข้อมูลในช่วงนี้</span>')
          : '<span class="badge gray">ไม่มีตารางนี้</span>'}</li>`).join('')
      + `<li class="sum">รวมมีเวลาจ่ายยา ${num(total)} ราย (ตามวันที่${isEr ? '' : 'และจุดบริการ'}ที่แสดงอยู่)</li>` : '<li>กด “แสดงข้อมูล” ก่อน</li>';
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
  }
  function closeAbout() { modal.classList.remove('show'); modal.setAttribute('aria-hidden', 'true'); }
  $('btnAbout').onclick = openAbout;

  // ---------- พิมพ์สรุป (เฉพาะห้องที่นำมาคิด: ห้องที่ไม่นับเวลาถูกตัดออกที่เซิร์ฟเวอร์แล้ว) ----------
  async function printSummary() {
    const start = $('dStart').value, end = $('dEnd').value;
    if (!start || !end) return;
    const btn = $('btnPrint');
    const w = window.open('', '_blank');
    if (!w) return API.showAlert(alertEl, 'เบราว์เซอร์บล็อกหน้าต่างใหม่ กรุณาอนุญาต pop-up แล้วลองอีกครั้ง', false);
    w.document.write('<p style="font-family:sans-serif;padding:24px">กำลังเตรียมข้อมูล...</p>');
    try {
      btn.disabled = true;
      const appt = $('onlyAppt').checked, fromScreen = $('fromScreen').checked, noInv = $('noInv').checked;
      const [d, info] = await Promise.all([
        API.data('visits', { start, end, dep: combo.value, appt, fromScreen, noInv }),
        API.get('/api/info').catch(() => ({})),
      ]);
      const stat = (rows) => ({
        count: rows.length,
        over: rows.filter((r) => r.over).length,
        ok: rows.filter(isOk).length,
        avg: avgOf(rows.map((r) => r.total_min)),
        nurse: avgOf(rows.map((r) => r.wait_nurse)),
        doctor: avgOf(rows.map((r) => r.wait_doctor)),
        drug: avgOf(rows.map((r) => (r.no_drug ? null : r.wait_drug))),
      });
      const groups = new Map();
      d.rows.forEach((r) => {
        if (!groups.has(r.depcode)) groups.set(r.depcode, { name: r.department || '(ไม่ระบุ)', rows: [] });
        groups.get(r.depcode).rows.push(r);
      });
      const deps = [...groups.values()].map((g) => ({ name: g.name, ...stat(g.rows) })).sort((a, b) => b.count - a.count);
      const all = stat(d.rows);
      const pending = all.count - all.over - all.ok;
      const pctN = (n, t) => (t ? (n / t) * 100 : 0);
      const pct = (n, t) => (t ? pctN(n, t).toFixed(1) + '%' : '-');
      const range = start === end ? thDate(start) : `${thDate(start)} – ${thDate(end)}`;
      const scope = (combo.value ? combo.label(combo.cur()) : 'ทุกจุดบริการ') + (appt ? ' · เฉพาะผู้ป่วยนัด' : ' · ผู้ป่วยทั้งหมด') + (fromScreen ? ' · เริ่มนับจากซักประวัติ' : '') + (noInv ? ' · ไม่นับคนที่มี investigation' : '') + (exN ? ` · ไม่นับ ${num(exN)} ห้อง` : '');
      const now = new Date();
      const printed = `${thDate(today())} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} น.`;
      // แถบสัดส่วน เขียว = ไม่เกิน · แดง = เกิน · เทา = ยังไม่ครบขั้นตอน
      const bar = (x) => `<div class="bar"><i class="g" style="width:${pctN(x.ok, x.count)}%"></i><i class="r" style="width:${pctN(x.over, x.count)}%"></i></div>`;
      const avgCell = (m) => `<span class="pill ${m === null ? 'na' : m > LIMIT ? 'bad' : 'good'}">${m > LIMIT ? '⚠ ' : ''}${dur(m)}</span>`;
      const rowsHtml = deps.map((x, i) => `<tr><td class="c">${i + 1}</td><td class="name">${esc(x.name)}${bar(x)}</td>
        <td class="n strong">${num(x.count)}</td>
        <td class="n okc">${num(x.ok)}<small>${pct(x.ok, x.count)}</small></td>
        <td class="n overc">${num(x.over)}<small>${pct(x.over, x.count)}</small></td>
        <td class="n">${avgCell(x.avg)}</td></tr>`).join('');
      const okP = pctN(all.ok, all.count), overP = pctN(all.over, all.count);
      w.document.open();
      w.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><title>สรุประยะเวลาผู้รับบริการ OPD ${range}</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Sarabun','TH Sarabun New','Leelawadee UI',Tahoma,sans-serif; color:#1f2d26; font-size:17px; margin:0; background:#fff; }
  .page { max-width: 190mm; margin: 0 auto; }
  .head { background: linear-gradient(135deg,#2e9d62,#5cbf8a); color:#fff; border-radius:12px; padding:14px 18px; display:flex; justify-content:space-between; align-items:center; }
  .head h1 { font-size:25px; margin:0 0 3px; } .head p { margin:0; opacity:.95; font-size:16.5px; }
  .head .date { text-align:right; font-size:16.5px; } .head .date b { display:block; font-size:20px; }
  h2 { font-size:19px; margin:18px 0 9px; color:#1e6b44; display:flex; align-items:center; gap:8px; }
  h2 .no { background:#2e9d62; color:#fff; width:28px; height:28px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:16.5px; }
  .boxes { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; }
  .box { border-radius:10px; padding:11px 13px; border:1px solid; }
  .box small { display:block; font-size:15px; } .box b { display:block; font-size:30px; line-height:1.25; margin:2px 0; }
  .box.all { background:#e8f1fb; border-color:#9fc3e8; color:#1d4f80; }
  .box.ok { background:#e3f5ea; border-color:#8fd0aa; color:#1e7b4a; }
  .box.over { background:#fdeaea; border-color:#f0a8a8; color:#b03a2e; }
  .box.avg { background:#fff6e0; border-color:#f0cf7f; color:#8a5a00; } .box.avg.bad { background:#fdeaea; border-color:#f0a8a8; color:#b03a2e; }
  .box.avg b { font-size:22.5px; padding-top:4px; }
  .split { margin-top:10px; height:22px; border-radius:11px; overflow:hidden; display:flex; background:#e5e9e7; font-size:15px; color:#fff; font-weight:600; }
  .split span { display:flex; align-items:center; justify-content:center; white-space:nowrap; overflow:hidden; }
  .split .g { background:#34a96b; } .split .r { background:#e05a4f; }
  .legend { display:flex; gap:16px; font-size:15px; color:#555; margin-top:6px; }
  .legend i { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:5px; vertical-align:-1px; }
  table { width:100%; border-collapse:separate; border-spacing:0; border:1px solid #9fcbb2; border-radius:10px; overflow:hidden; }
  th, td { padding:7px 10px; border-bottom:1px solid #d3e7db; vertical-align:middle; }
  th { background:#2e9d62; color:#fff; font-weight:600; text-align:center; font-size:16.5px; }
  th.ok { background:#34a96b; } th.over { background:#d9534f; }
  tbody tr:nth-child(odd) td { background:#ffffff; }
  tbody tr:nth-child(even) td { background:#e9f6ee; }
  tbody tr:last-child td { border-bottom:0; }
  .c { text-align:center; } .n { text-align:right; white-space:nowrap; } .strong { font-weight:700; }
  td small { display:block; font-size:14px; color:#777; }
  .okc { color:#1e7b4a; font-weight:600; } .overc { color:#c0392b; font-weight:600; }
  .name { min-width:200px; }
  .bar { height:5px; border-radius:3px; background:#dfe5e2; margin-top:4px; display:flex; overflow:hidden; }
  .bar i { display:block; height:100%; } .bar .g { background:#34a96b; } .bar .r { background:#e05a4f; }
  .pill { display:inline-block; padding:2px 9px; border-radius:999px; font-size:15px; font-weight:600; }
  .pill.good { background:#dcf2e5; color:#1e7b4a; } .pill.bad { background:#fbdcdc; color:#b03a2e; } .pill.na { background:#eee; color:#888; }
  tfoot td { background:#cfeadb !important; font-weight:700; border-top:2px solid #2e9d62; border-bottom:0; }
  .avgbox { border-radius:12px; padding:14px 18px; display:grid; grid-template-columns:1.4fr 1fr 1fr 1fr; gap:10px; align-items:center;
    background:#e3f5ea; border:2px solid #34a96b; }
  .avgbox.bad { background:#fdeaea; border-color:#d9534f; }
  .avgbox .main small { display:block; color:#555; } .avgbox .main b { font-size:30px; color:#1e7b4a; }
  .avgbox.bad .main b { color:#b03a2e; }
  .avgbox .step { background:#fff; border-radius:8px; padding:7px 10px; text-align:center; font-size:15px; color:#555; }
  .avgbox .step b { display:block; font-size:17.5px; color:#1f2d26; }
  .note { color:#666; font-size:14.5px; margin-top:8px; line-height:1.5; }
  .foot { margin-top:14px; padding-top:8px; border-top:1px dashed #9fcbb2; color:#777; font-size:14.5px; display:flex; justify-content:space-between; }
  tr { page-break-inside:avoid; } h2 { page-break-after:avoid; }
  .noprint { margin:0 auto 12px; max-width:190mm; } .noprint button { font:inherit; padding:6px 16px; cursor:pointer; border-radius:6px; border:1px solid #9fcbb2; background:#e3f5ea; }
  @media screen { body { background:#eef4f0; padding:16px; } .page { background:#fff; padding:14mm 12mm; border-radius:6px; box-shadow:0 2px 12px rgba(0,0,0,.08); } }
  @media print { .noprint { display:none; } }
</style></head><body>
<div class="noprint"><button onclick="print()">🖨 พิมพ์</button> <button onclick="close()">ปิด</button></div>
<div class="page">
<div class="head">
  <div><h1>สรุประยะเวลาของผู้รับบริการ OPD</h1><p>${esc(info.hospname || 'งานผู้ป่วยนอก')}</p><p>${esc(scope)}</p></div>
  <div class="date">ช่วงวันที่<b>${range}</b></div>
</div>

<h2><span class="no">1</span>สรุปยอดรวม (เฉพาะห้องที่นำมาคิด)</h2>
<div class="boxes">
  <div class="box all"><small>ผู้รับบริการทั้งหมด</small><b>${num(all.count)}</b><small>ราย · ${num(deps.length)} จุดบริการ</small></div>
  <div class="box ok"><small>✔ ไม่เกิน 2 ชั่วโมง</small><b>${num(all.ok)}</b><small>ราย · ${pct(all.ok, all.count)}</small></div>
  <div class="box over"><small>⚠ เกิน 2 ชั่วโมง</small><b>${num(all.over)}</b><small>ราย · ${pct(all.over, all.count)}</small></div>
  <div class="box avg${all.avg > LIMIT ? ' bad' : ''}"><small>⏱ เฉลี่ยรวมต่อคน</small><b>${dur(all.avg)}</b><small>${all.avg > LIMIT ? 'เกินเกณฑ์ 2 ชั่วโมง' : 'อยู่ในเกณฑ์ 2 ชั่วโมง'}</small></div>
</div>
<div class="split">${okP ? `<span class="g" style="width:${okP}%">${okP >= 8 ? 'ไม่เกิน ' + okP.toFixed(1) + '%' : ''}</span>` : ''}${overP ? `<span class="r" style="width:${overP}%">${overP >= 8 ? 'เกิน ' + overP.toFixed(1) + '%' : ''}</span>` : ''}</div>
<div class="legend"><span><i style="background:#34a96b"></i>ไม่เกิน 2 ชม.</span><span><i style="background:#e05a4f"></i>เกิน 2 ชม.</span>${pending ? `<span><i style="background:#dfe5e2"></i>ยังไม่ครบขั้นตอน ${num(pending)} ราย</span>` : ''}</div>

<h2><span class="no">2</span>แยกรายห้องตรวจ</h2>
<table><thead><tr><th style="width:34px">#</th><th style="text-align:left">ห้องตรวจ / จุดบริการ</th><th>ทั้งหมด (ราย)</th><th class="ok">ไม่เกิน 2 ชม.</th><th class="over">เกิน 2 ชม.</th><th>เฉลี่ยต่อคน</th></tr></thead>
<tbody>${rowsHtml || '<tr><td colspan="6" class="c">ไม่มีข้อมูล</td></tr>'}</tbody>
<tfoot><tr><td></td><td>รวมทั้งหมด</td><td class="n">${num(all.count)}</td><td class="n okc">${num(all.ok)}<small>${pct(all.ok, all.count)}</small></td>
<td class="n overc">${num(all.over)}<small>${pct(all.over, all.count)}</small></td><td class="n">${avgCell(all.avg)}</td></tr></tfoot></table>

<h2><span class="no">3</span>ระยะเวลาเฉลี่ยต่อคน</h2>
<div class="avgbox${all.avg > LIMIT ? ' bad' : ''}">
  <div class="main"><small>เฉลี่ยรวมต่อคน (${fromScreen ? 'เริ่มซักประวัติ' : 'มาถึง'} → ได้รับยา)</small><b>${all.avg > LIMIT ? '⚠ ' : ''}${dur(all.avg)}</b><small>คิดจาก ${num(all.over + all.ok)} รายที่มีระยะเวลารวม</small></div>
  <div class="step">รอซักประวัติ<b>${fromScreen ? 'ไม่นับ' : dur(all.nurse)}</b></div>
  <div class="step">รอแพทย์ตรวจ<b>${dur(all.doctor)}</b></div>
  <div class="step">รอรับยา<b>${dur(all.drug)}</b></div>
</div>
<p class="note">${fromScreen ? 'เริ่มนับที่เวลาเริ่มซักประวัติของจุดบริการ ไม่ใช้เวลาเปิด visit · ' : ''}${d.invCut ? invText(d.invCut) + ' · ' : ''}ไม่นับผู้ป่วยห้องฉุกเฉิน และห้องที่ตั้งค่าเป็น “ห้องที่ไม่นับเวลา”${pending ? ` · ผู้ที่ขั้นตอนยังไม่ครบ ${num(pending)} ราย นับในยอดทั้งหมด แต่ไม่อยู่ในกลุ่มเกิน/ไม่เกิน 2 ชั่วโมง` : ''}${d.truncated ? ' · ข้อมูลเกิน 20,000 รายการ แสดงเฉพาะ 20,000 รายการแรก' : ''}</p>
<div class="foot"><span>ระบบแสดงระยะเวลาของผู้รับบริการ OPD</span><span>พิมพ์เมื่อ ${printed}</span></div>
</div>
<script>setTimeout(function(){ print(); }, 400);<\/script>
</body></html>`);
      w.document.close();
    } catch (e) {
      w.close();
      API.showAlert(alertEl, e.message, false);
    } finally {
      btn.disabled = false;
    }
  }
  $('btnPrint').onclick = printSummary;
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) closeAbout(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modal.classList.contains('show')) closeAbout();
    exModal.classList.remove('show');
  });

  route();
})();
