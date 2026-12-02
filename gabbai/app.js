/*
 * ניהול כספי בית הכנסת — אפליקציית גבאי
 * כל הנתונים נשמרים אך ורק במכשיר של המשתמש (localStorage).
 * אין שרת, אין ענן, אין שליחת נתונים לשום מקום.
 */
(function () {
  'use strict';

  const STORE_KEY = 'gabbai-data-v1';
  const SESSION_KEY = 'gabbai-unlocked';

  const TYPES = {
    pledge:   { label: 'חיוב / נדר',  short: 'חיוב',  hint: 'כסף שהמתפלל התחייב לשלם (נכנס לחוב)' },
    payment:  { label: 'תשלום חוב',   short: 'תשלום', hint: 'תשלום על חשבון חוב קיים (מקטין את החוב)' },
    donation: { label: 'תרומה',       short: 'תרומה', hint: 'תרומה ששולמה במקום, בלי חוב' },
    expense:  { label: 'הוצאה',       short: 'הוצאה', hint: 'הוצאה של בית הכנסת' },
  };

  const DEFAULT_DATA = () => ({
    version: 1,
    members: [],
    tx: [],
    settings: {
      synName: 'בית הכנסת',
      pinHash: null,
      lastBackup: null,
      pledgeCats: ['עלייה לתורה', 'נדר', 'דמי חבר', 'מקומות ישיבה', 'קידוש', 'יזכור', 'אחר'],
      expenseCats: ['חשמל ומים', 'ניקיון', 'תחזוקה ותיקונים', 'ספרים ותשמישי קדושה', 'קידוש וסעודות', 'אחר'],
      methods: ['מזומן', "צ'ק", 'העברה בנקאית', 'אשראי', 'ביט / פייבוקס'],
    },
  });

  // ---------- אחסון ----------
  let data = load();

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return DEFAULT_DATA();
      const parsed = JSON.parse(raw);
      const def = DEFAULT_DATA();
      return {
        ...def,
        ...parsed,
        settings: { ...def.settings, ...(parsed.settings || {}) },
        members: parsed.members || [],
        tx: parsed.tx || [],
      };
    } catch (e) {
      alert('שגיאה בטעינת הנתונים. אם יש לך גיבוי — שחזר אותו מההגדרות.');
      return DEFAULT_DATA();
    }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (e) {
      alert('לא הצלחתי לשמור! ייתכן שהזיכרון בדפדפן מלא. מומלץ לגבות מיד.');
    }
  }

  // בקשה מהדפדפן לא למחוק את הנתונים אוטומטית
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }

  // ---------- עזרים ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayISO = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };
  const nis = (n) => '₪' + Number(n || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 });
  const fmtDate = (iso) => {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };
  let hebFmt;
  try { hebFmt = new Intl.DateTimeFormat('he-IL-u-ca-hebrew', { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { hebFmt = null; }
  const hebDate = (iso) => {
    if (!hebFmt || !iso) return '';
    try { return hebFmt.format(new Date(iso + 'T12:00:00')); } catch (e) { return ''; }
  };

  const memberById = (id) => data.members.find((m) => m.id === id);
  const memberName = (id) => (memberById(id) || {}).name || '';

  function balanceOf(memberId) {
    let b = 0;
    for (const t of data.tx) {
      if (t.memberId !== memberId) continue;
      if (t.type === 'pledge') b += t.amount;
      else if (t.type === 'payment') b -= t.amount;
    }
    return Math.round(b * 100) / 100;
  }

  function totalsOf(memberId) {
    const r = { pledge: 0, payment: 0, donation: 0 };
    for (const t of data.tx) if (t.memberId === memberId && r[t.type] !== undefined) r[t.type] += t.amount;
    return r;
  }

  function sortTx(list) {
    return list.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 2200);
  }

  async function sha256(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gabbai:' + str));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ---------- חלון קופץ ----------
  function openModal(html, onMount) {
    $('#modal-body').innerHTML = html;
    $('#modal').classList.remove('hidden');
    if (onMount) onMount($('#modal-body'));
  }
  function closeModal() {
    $('#modal').classList.add('hidden');
    $('#modal-body').innerHTML = '';
  }
  $('#modal-x').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

  // ---------- ניווט ----------
  let state = { tab: 'dash', memberId: null, memberSearch: '', txFilter: { type: '', member: '', from: '', to: '', q: '' }, reportYear: String(new Date().getFullYear()) };

  $$('.tabs button').forEach((b) =>
    b.addEventListener('click', () => {
      state.tab = b.dataset.tab;
      state.memberId = null;
      render();
      window.scrollTo(0, 0);
    })
  );

  function render() {
    $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    $('#syn-name').textContent = data.settings.synName || 'בית הכנסת';
    document.title = (data.settings.synName || 'בית הכנסת') + ' — ניהול כספים';
    $('#today-heb').textContent = hebDate(todayISO());
    renderBackupWarning();
    const v = $('#view');
    if (state.tab === 'dash') v.innerHTML = viewDash();
    else if (state.tab === 'members') v.innerHTML = state.memberId ? viewMember(state.memberId) : viewMembers();
    else if (state.tab === 'tx') v.innerHTML = viewTx();
    else if (state.tab === 'reports') v.innerHTML = viewReports();
    else if (state.tab === 'settings') v.innerHTML = viewSettings();
    bindView();
  }

  function renderBackupWarning() {
    const el = $('#backup-warn');
    const last = data.settings.lastBackup;
    const days = last ? (Date.now() - last) / 86400000 : Infinity;
    if (data.tx.length + data.members.length > 0 && days > 14) {
      el.innerHTML = `<span>⚠️ ${last ? `הגיבוי האחרון היה לפני ${Math.floor(days)} ימים` : 'עדיין לא נעשה גיבוי'}. הנתונים שמורים רק במכשיר הזה!</span><button class="btn small gold" id="quick-backup">גבה עכשיו</button>`;
      el.classList.remove('hidden');
      $('#quick-backup').onclick = exportBackup;
    } else {
      el.classList.add('hidden');
    }
  }

  // ---------- מסך ראשי ----------
  function viewDash() {
    const year = String(new Date().getFullYear());
    let incomeYear = 0, expenseYear = 0, incomeAll = 0, expenseAll = 0;
    for (const t of data.tx) {
      const inYear = (t.date || '').startsWith(year);
      if (t.type === 'payment' || t.type === 'donation') { incomeAll += t.amount; if (inYear) incomeYear += t.amount; }
      if (t.type === 'expense') { expenseAll += t.amount; if (inYear) expenseYear += t.amount; }
    }
    const debtors = data.members.map((m) => ({ m, b: balanceOf(m.id) })).filter((x) => x.b > 0).sort((a, b) => b.b - a.b);
    const totalDebt = debtors.reduce((s, x) => s + x.b, 0);
    const recent = sortTx(data.tx).slice(0, 8);

    return `
      <div class="btn-row">
        <button class="btn primary" data-act="new-tx">➕ רישום חדש</button>
        <button class="btn" data-act="new-member">👤 מתפלל חדש</button>
      </div>
      <div class="stats">
        <div class="stat green"><div class="label">הכנסות ${year}</div><div class="value">${nis(incomeYear)}</div></div>
        <div class="stat red"><div class="label">חובות פתוחים</div><div class="value">${nis(totalDebt)}</div></div>
        <div class="stat"><div class="label">הוצאות ${year}</div><div class="value">${nis(expenseYear)}</div></div>
        <div class="stat"><div class="label">יתרה בקופה (מצטבר)</div><div class="value">${nis(incomeAll - expenseAll)}</div></div>
      </div>
      <div class="card">
        <h3>חייבים (${debtors.length})</h3>
        ${debtors.length ? `<ul class="list">${debtors.slice(0, 10).map(({ m, b }) => `
          <li data-member="${m.id}"><div><div class="name">${esc(m.name)}</div><div class="sub">${esc(m.phone || '')}</div></div><span class="amt debt">${nis(b)}</span></li>`).join('')}</ul>
          ${debtors.length > 10 ? `<p class="muted">ועוד ${debtors.length - 10}... (ראה בדוחות)</p>` : ''}` : '<div class="empty">אין חובות פתוחים 🎉</div>'}
      </div>
      <div class="card">
        <h3>תנועות אחרונות</h3>
        ${recent.length ? txList(recent) : '<div class="empty">עדיין אין רישומים. לחץ על "רישום חדש" כדי להתחיל.</div>'}
      </div>`;
  }

  function txList(list, showMember = true) {
    return `<ul class="list">${list.map((t) => `
      <li data-tx="${t.id}">
        <div>
          <div class="name"><span class="pill ${t.type}">${TYPES[t.type].short}</span> ${showMember && t.memberId ? esc(memberName(t.memberId)) : ''} ${t.category ? `<span class="muted">· ${esc(t.category)}</span>` : ''}</div>
          <div class="sub">${fmtDate(t.date)}${t.method ? ' · ' + esc(t.method) : ''}${t.note ? ' · ' + esc(t.note) : ''}</div>
        </div>
        <span class="amt ${t.type === 'pledge' ? 'debt' : t.type === 'expense' ? '' : 'ok'}">${t.type === 'expense' ? '-' : ''}${nis(t.amount)}</span>
      </li>`).join('')}</ul>`;
  }

  // ---------- מתפללים ----------
  function viewMembers() {
    const q = state.memberSearch.trim();
    let list = data.members.map((m) => ({ m, b: balanceOf(m.id) }));
    if (q) list = list.filter(({ m }) => (m.name + ' ' + (m.phone || '')).includes(q));
    list.sort((a, b) => a.m.name.localeCompare(b.m.name, 'he'));
    return `
      <div class="btn-row"><button class="btn primary" data-act="new-member">👤 הוסף מתפלל</button></div>
      <input class="search" id="member-search" placeholder="🔍 חיפוש לפי שם או טלפון" value="${esc(state.memberSearch)}">
      <div class="card">
        ${list.length ? `<ul class="list">${list.map(({ m, b }) => `
          <li data-member="${m.id}"><div><div class="name">${esc(m.name)}</div><div class="sub">${esc(m.phone || '')}</div></div>
          <span class="amt ${b > 0 ? 'debt' : 'ok'}">${b > 0 ? 'חוב ' + nis(b) : b < 0 ? 'זכות ' + nis(-b) : '✓'}</span></li>`).join('')}</ul>`
          : `<div class="empty">${q ? 'לא נמצאו תוצאות' : 'עדיין אין מתפללים ברשימה'}</div>`}
      </div>
      <p class="muted">סה"כ ${data.members.length} מתפללים</p>`;
  }

  function viewMember(id) {
    const m = memberById(id);
    if (!m) { state.memberId = null; return viewMembers(); }
    const b = balanceOf(id);
    const tt = totalsOf(id);
    const list = sortTx(data.tx.filter((t) => t.memberId === id));
    return `
      <button class="btn small" data-act="back">→ חזרה לרשימה</button>
      <div class="card" style="margin-top:12px">
        <div class="member-head">
          <div>
            <h2 style="margin:0">${esc(m.name)}</h2>
            ${m.phone ? `<div class="muted">📞 <a href="tel:${esc(m.phone)}">${esc(m.phone)}</a></div>` : ''}
            ${m.notes ? `<div class="muted">${esc(m.notes)}</div>` : ''}
          </div>
          <div class="balance">
            <div class="muted">${b > 0 ? 'יתרת חוב' : b < 0 ? 'יתרת זכות' : 'יתרה'}</div>
            <div class="amt ${b > 0 ? 'debt' : 'ok'}" style="font-size:1.5rem">${nis(Math.abs(b))}</div>
          </div>
        </div>
        <div class="muted" style="margin-top:8px">חיובים: ${nis(tt.pledge)} · שולם: ${nis(tt.payment)} · תרומות: ${nis(tt.donation)}</div>
        <div class="btn-row">
          <button class="btn red" data-act="new-tx" data-type="pledge" data-mid="${id}">➕ חיוב</button>
          <button class="btn green" data-act="new-tx" data-type="payment" data-mid="${id}">💵 תשלום</button>
          <button class="btn gold" data-act="new-tx" data-type="donation" data-mid="${id}">🎁 תרומה</button>
        </div>
        <div class="btn-row">
          ${b > 0 && m.phone ? `<button class="btn" data-act="whatsapp" data-mid="${id}">💬 תזכורת בוואטסאפ</button>` : ''}
          <button class="btn" data-act="print-member" data-mid="${id}">🖨️ הדפס כרטסת</button>
          <button class="btn" data-act="edit-member" data-mid="${id}">✏️ ערוך פרטים</button>
        </div>
      </div>
      <div class="card">
        <h3>היסטוריה (${list.length})</h3>
        ${list.length ? txList(list, false) : '<div class="empty">אין רישומים</div>'}
      </div>`;
  }

  function memberForm(m) {
    const isNew = !m;
    m = m || { name: '', phone: '', notes: '' };
    openModal(`
      <h2>${isNew ? 'מתפלל חדש' : 'עריכת מתפלל'}</h2>
      <label>שם מלא *</label><input id="f-name" value="${esc(m.name)}" autocomplete="off">
      <label>טלפון</label><input id="f-phone" type="tel" value="${esc(m.phone)}" dir="ltr" style="text-align:right">
      <label>הערות</label><textarea id="f-notes">${esc(m.notes)}</textarea>
      <div class="btn-row">
        <button class="btn primary" id="f-save">שמור</button>
        ${!isNew ? '<button class="btn red" id="f-del">מחק מתפלל</button>' : ''}
      </div>`, (el) => {
      $('#f-name', el).focus();
      $('#f-save', el).onclick = () => {
        const name = $('#f-name', el).value.trim();
        if (!name) return alert('יש להזין שם');
        const phone = $('#f-phone', el).value.trim();
        const notes = $('#f-notes', el).value.trim();
        if (isNew) {
          if (data.members.some((x) => x.name === name) && !confirm('כבר קיים מתפלל בשם הזה. להוסיף בכל זאת?')) return;
          const nm = { id: uid(), name, phone, notes, createdAt: Date.now() };
          data.members.push(nm);
          state.tab = 'members';
          state.memberId = nm.id;
        } else {
          Object.assign(m, { name, phone, notes });
        }
        save(); closeModal(); render(); toast('נשמר ✓');
      };
      const del = $('#f-del', el);
      if (del) del.onclick = () => {
        const count = data.tx.filter((t) => t.memberId === m.id).length;
        if (!confirm(`למחוק את ${m.name}?${count ? `\nיימחקו גם ${count} רישומים שלו!` : ''}`)) return;
        data.members = data.members.filter((x) => x.id !== m.id);
        data.tx = data.tx.filter((t) => t.memberId !== m.id);
        state.memberId = null;
        save(); closeModal(); render(); toast('נמחק');
      };
    });
  }

  // ---------- טופס רישום ----------
  function txForm(opts = {}) {
    const existing = opts.tx || null;
    let type = existing ? existing.type : (opts.type || 'pledge');
    const t = existing || { memberId: opts.memberId || '', category: '', amount: '', date: todayISO(), method: data.settings.methods[0] || '', note: '' };
    const membersSorted = data.members.slice().sort((a, b) => a.name.localeCompare(b.name, 'he'));

    openModal(`
      <h2>${existing ? 'עריכת רישום' : 'רישום חדש'}</h2>
      <div class="type-pick" style="grid-template-columns:repeat(4,1fr)">
        ${Object.entries(TYPES).map(([k, v]) => `<button data-type="${k}">${v.short}</button>`).join('')}
      </div>
      <p class="muted" id="type-hint"></p>
      <div id="wrap-member">
        <label id="lbl-member">מתפלל *</label>
        <select id="f-member">
          <option value="">— בחר מתפלל —</option>
          ${membersSorted.map((m) => `<option value="${m.id}" ${m.id === t.memberId ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          <option value="__new">➕ מתפלל חדש...</option>
        </select>
        <div class="muted" id="member-bal"></div>
      </div>
      <div class="row2">
        <div><label>סכום (₪) *</label><input id="f-amount" type="number" inputmode="decimal" min="0" step="any" value="${esc(t.amount)}"></div>
        <div><label>תאריך</label><input id="f-date" type="date" value="${esc(t.date)}"></div>
      </div>
      <div id="wrap-cat"><label>סוג / קטגוריה</label><select id="f-cat"></select></div>
      <div id="wrap-method"><label>אמצעי תשלום</label>
        <select id="f-method">${data.settings.methods.map((x) => `<option ${x === t.method ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
      </div>
      <label>הערה</label><input id="f-note" value="${esc(t.note)}" placeholder="לדוגמה: פרשת נח, מס' צ'ק...">
      <div class="btn-row">
        <button class="btn primary" id="f-save">שמור</button>
        ${existing && (existing.type === 'payment' || existing.type === 'donation') ? '<button class="btn" id="f-receipt">🖨️ אישור תשלום</button>' : ''}
        ${existing ? '<button class="btn red" id="f-del">מחק</button>' : ''}
      </div>`, (el) => {
      const sel = $('#f-member', el);
      const catSel = $('#f-cat', el);

      function fillCats() {
        let cats = [];
        if (type === 'pledge' || type === 'donation') cats = data.settings.pledgeCats;
        else if (type === 'expense') cats = data.settings.expenseCats;
        const cur = t.category;
        const all = cur && !cats.includes(cur) ? [cur, ...cats] : cats;
        catSel.innerHTML = '<option value="">—</option>' + all.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
      }
      function showBal() {
        const id = sel.value;
        const b = id && id !== '__new' ? balanceOf(id) : null;
        $('#member-bal', el).textContent = b === null ? '' : b > 0 ? `יתרת חוב נוכחית: ${nis(b)}` : b < 0 ? `יתרת זכות: ${nis(-b)}` : 'אין חוב פתוח';
        if (type === 'payment' && b > 0 && !$('#f-amount', el).value && !existing) $('#f-amount', el).value = String(b);
      }
      function applyType() {
        $$('.type-pick button', el).forEach((b) => b.classList.toggle('sel', b.dataset.type === type));
        $('#type-hint', el).textContent = TYPES[type].hint;
        $('#wrap-member', el).classList.toggle('hidden', type === 'expense');
        $('#lbl-member', el).textContent = type === 'donation' ? 'תורם (לא חובה)' : 'מתפלל *';
        $('#wrap-method', el).classList.toggle('hidden', type === 'pledge');
        $('#wrap-cat', el).classList.toggle('hidden', type === 'payment');
        fillCats();
        showBal();
      }
      $$('.type-pick button', el).forEach((b) => (b.onclick = () => { type = b.dataset.type; applyType(); }));
      sel.onchange = () => {
        if (sel.value === '__new') {
          const name = (prompt('שם המתפלל החדש:') || '').trim();
          if (name) {
            const nm = { id: uid(), name, phone: '', notes: '', createdAt: Date.now() };
            data.members.push(nm); save();
            const o = document.createElement('option'); o.value = nm.id; o.textContent = name;
            sel.insertBefore(o, sel.lastElementChild); sel.value = nm.id;
          } else sel.value = '';
        }
        showBal();
      };
      applyType();

      $('#f-save', el).onclick = () => {
        const amount = Math.round(parseFloat($('#f-amount', el).value) * 100) / 100;
        if (!(amount > 0)) return alert('יש להזין סכום תקין');
        const memberId = type === 'expense' ? '' : sel.value;
        if ((type === 'pledge' || type === 'payment') && !memberId) return alert('יש לבחור מתפלל');
        const rec = {
          type,
          memberId: memberId || '',
          amount,
          date: $('#f-date', el).value || todayISO(),
          category: type === 'payment' ? '' : catSel.value,
          method: type === 'pledge' ? '' : $('#f-method', el).value,
          note: $('#f-note', el).value.trim(),
        };
        if (existing) Object.assign(existing, rec);
        else data.tx.push({ id: uid(), createdAt: Date.now(), ...rec });
        save(); closeModal(); render(); toast('נשמר ✓');
      };
      const del = $('#f-del', el);
      if (del) del.onclick = () => {
        if (!confirm('למחוק את הרישום?')) return;
        data.tx = data.tx.filter((x) => x.id !== existing.id);
        save(); closeModal(); render(); toast('נמחק');
      };
      const rc = $('#f-receipt', el);
      if (rc) rc.onclick = () => printReceipt(existing);
    });
  }

  // ---------- תנועות ----------
  function filteredTx() {
    const f = state.txFilter;
    return sortTx(data.tx.filter((t) => {
      if (f.type && t.type !== f.type) return false;
      if (f.member && t.memberId !== f.member) return false;
      if (f.from && t.date < f.from) return false;
      if (f.to && t.date > f.to) return false;
      if (f.q) {
        const hay = [memberName(t.memberId), t.category, t.note, t.method].join(' ');
        if (!hay.includes(f.q)) return false;
      }
      return true;
    }));
  }

  function viewTx() {
    const f = state.txFilter;
    const list = filteredTx();
    const sums = { pledge: 0, payment: 0, donation: 0, expense: 0 };
    list.forEach((t) => (sums[t.type] += t.amount));
    const ms = data.members.slice().sort((a, b) => a.name.localeCompare(b.name, 'he'));
    return `
      <div class="btn-row"><button class="btn primary" data-act="new-tx">➕ רישום חדש</button></div>
      <div class="card">
        <div class="filters">
          <select id="ft-type"><option value="">כל הסוגים</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select>
          <select id="ft-member"><option value="">כל המתפללים</option>${ms.map((m) => `<option value="${m.id}" ${f.member === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
          <input type="date" id="ft-from" value="${esc(f.from)}" title="מתאריך">
          <input type="date" id="ft-to" value="${esc(f.to)}" title="עד תאריך">
          <input id="ft-q" placeholder="🔍 חיפוש חופשי" value="${esc(f.q)}">
        </div>
        <div class="muted">${list.length} רישומים · חיובים ${nis(sums.pledge)} · תשלומים ${nis(sums.payment)} · תרומות ${nis(sums.donation)} · הוצאות ${nis(sums.expense)}</div>
        <div class="btn-row"><button class="btn small" data-act="clear-filter">נקה סינון</button><button class="btn small" data-act="export-tx">📥 ייצוא לאקסל</button></div>
      </div>
      <div class="card">${list.length ? txList(list) : '<div class="empty">אין רישומים</div>'}</div>`;
  }

  // ---------- דוחות ----------
  function viewReports() {
    const years = new Set([String(new Date().getFullYear())]);
    data.tx.forEach((t) => t.date && years.add(t.date.slice(0, 4)));
    const ys = Array.from(years).sort().reverse();
    const y = state.reportYear;
    const inY = (t) => y === 'all' || (t.date || '').startsWith(y);
    const txs = data.tx.filter(inY);

    const byType = { pledge: 0, payment: 0, donation: 0, expense: 0 };
    const byCat = {};
    const byMonth = {};
    for (const t of txs) {
      byType[t.type] += t.amount;
      const ck = TYPES[t.type].short + ' · ' + (t.category || 'ללא קטגוריה');
      if (t.type !== 'payment') byCat[ck] = (byCat[ck] || 0) + t.amount;
      const mk = (t.date || '').slice(0, 7);
      byMonth[mk] = byMonth[mk] || { in: 0, out: 0, pledge: 0 };
      if (t.type === 'payment' || t.type === 'donation') byMonth[mk].in += t.amount;
      else if (t.type === 'expense') byMonth[mk].out += t.amount;
      else byMonth[mk].pledge += t.amount;
    }
    const income = byType.payment + byType.donation;
    const debtors = data.members.map((m) => ({ m, b: balanceOf(m.id) })).filter((x) => x.b > 0).sort((a, b) => b.b - a.b);
    const donors = data.members.map((m) => {
      const s = txs.filter((t) => t.memberId === m.id && (t.type === 'payment' || t.type === 'donation')).reduce((a, t) => a + t.amount, 0);
      return { m, s };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);

    return `
      <div class="card">
        <label style="margin-top:0">שנה</label>
        <select id="rep-year"><option value="all" ${y === 'all' ? 'selected' : ''}>כל השנים</option>${ys.map((x) => `<option ${x === y ? 'selected' : ''}>${x}</option>`).join('')}</select>
      </div>
      <div class="stats">
        <div class="stat green"><div class="label">סה"כ הכנסות</div><div class="value">${nis(income)}</div></div>
        <div class="stat red"><div class="label">סה"כ הוצאות</div><div class="value">${nis(byType.expense)}</div></div>
        <div class="stat"><div class="label">מאזן</div><div class="value">${nis(income - byType.expense)}</div></div>
        <div class="stat"><div class="label">חיובים שנרשמו</div><div class="value">${nis(byType.pledge)}</div></div>
      </div>
      <div class="card">
        <h3>לפי חודש</h3>
        <div class="table-wrap"><table>
          <tr><th>חודש</th><th>הכנסות</th><th>הוצאות</th><th>חיובים חדשים</th></tr>
          ${Object.keys(byMonth).sort().reverse().map((k) => `<tr><td>${k.split('-').reverse().join('/')}</td><td>${nis(byMonth[k].in)}</td><td>${nis(byMonth[k].out)}</td><td>${nis(byMonth[k].pledge)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">אין נתונים</td></tr>'}
        </table></div>
      </div>
      <div class="card">
        <h3>לפי קטגוריה</h3>
        <div class="table-wrap"><table>
          <tr><th>קטגוריה</th><th>סכום</th></tr>
          ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${nis(v)}</td></tr>`).join('') || '<tr><td colspan="2" class="empty">אין נתונים</td></tr>'}
        </table></div>
      </div>
      <div class="card">
        <h3>רשימת חייבים — סה"כ ${nis(debtors.reduce((s, x) => s + x.b, 0))}</h3>
        <div class="btn-row"><button class="btn small" data-act="export-debtors">📥 ייצוא לאקסל</button><button class="btn small" data-act="print-debtors">🖨️ הדפס</button></div>
        ${debtors.length ? `<ul class="list">${debtors.map(({ m, b }) => `<li data-member="${m.id}"><div><div class="name">${esc(m.name)}</div><div class="sub">${esc(m.phone || '')}</div></div><span class="amt debt">${nis(b)}</span></li>`).join('')}</ul>` : '<div class="empty">אין חובות פתוחים</div>'}
      </div>
      <div class="card">
        <h3>תורמים / משלמים ${y === 'all' ? '' : 'בשנת ' + y}</h3>
        ${donors.length ? `<ul class="list">${donors.map(({ m, s }) => `<li data-member="${m.id}"><div class="name">${esc(m.name)}</div><span class="amt ok">${nis(s)}</span></li>`).join('')}</ul>` : '<div class="empty">אין נתונים</div>'}
      </div>`;
  }

  // ---------- הגדרות ----------
  function viewSettings() {
    const s = data.settings;
    const last = s.lastBackup ? new Date(s.lastBackup).toLocaleString('he-IL') : 'אף פעם';
    return `
      <div class="card">
        <h3>💾 גיבוי ושחזור</h3>
        <p class="muted">הנתונים נשמרים <b>רק במכשיר הזה</b>. אם הדפדפן יימחק או המכשיר יאבד — הנתונים יאבדו. לכן חשוב לגבות באופן קבוע ולשמור את הקובץ במקום בטוח (מייל לעצמך, גוגל דרייב, דיסק און קי).</p>
        <p class="muted">גיבוי אחרון: <b>${last}</b></p>
        <div class="btn-row">
          <button class="btn primary" data-act="backup">📤 גבה עכשיו (שמור קובץ)</button>
          <button class="btn" data-act="restore">📥 שחזר מגיבוי</button>
        </div>
        <input type="file" id="restore-file" accept=".json,application/json" class="hidden">
      </div>
      <div class="card">
        <h3>🏛️ פרטי בית הכנסת</h3>
        <label>שם בית הכנסת</label><input id="s-name" value="${esc(s.synName)}">
        <div class="btn-row"><button class="btn primary" data-act="save-name">שמור</button></div>
      </div>
      <div class="card">
        <h3>🔒 קוד כניסה</h3>
        <p class="muted">${s.pinHash ? 'מוגדר קוד כניסה. האפליקציה תבקש אותו בכל פתיחה.' : 'לא מוגדר קוד. מומלץ להגדיר כדי שאחרים שמשתמשים במכשיר לא יראו את הנתונים.'}</p>
        <div class="btn-row">
          <button class="btn" data-act="set-pin">${s.pinHash ? 'שנה קוד' : 'הגדר קוד'}</button>
          ${s.pinHash ? '<button class="btn" data-act="remove-pin">הסר קוד</button><button class="btn" data-act="lock-now">נעל עכשיו</button>' : ''}
        </div>
      </div>
      <div class="card">
        <h3>📋 רשימות</h3>
        <p class="muted">הפרד בין פריטים בפסיק.</p>
        <label>סוגי חיובים ותרומות</label><textarea id="s-pcats">${esc(s.pledgeCats.join(', '))}</textarea>
        <label>סוגי הוצאות</label><textarea id="s-ecats">${esc(s.expenseCats.join(', '))}</textarea>
        <label>אמצעי תשלום</label><textarea id="s-methods">${esc(s.methods.join(', '))}</textarea>
        <div class="btn-row"><button class="btn primary" data-act="save-lists">שמור רשימות</button></div>
      </div>
      <div class="card">
        <h3>ℹ️ פרטיות</h3>
        <p class="muted">האפליקציה לא שולחת שום מידע לשום מקום. אין שרת ואין ענן — הכל נשמר בדפדפן של המכשיר הזה בלבד. גם מי שבנה ומתחזק את האפליקציה לא יכול לראות את הנתונים.</p>
        <p class="muted">${data.members.length} מתפללים · ${data.tx.length} רישומים</p>
      </div>
      <div class="card">
        <h3 style="color:var(--red)">⚠️ מחיקת כל הנתונים</h3>
        <div class="btn-row"><button class="btn red" data-act="wipe">מחק הכל</button></div>
      </div>`;
  }

  // ---------- גיבוי ----------
  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function exportBackup() {
    const json = JSON.stringify({ ...data, exportedAt: new Date().toISOString() }, null, 2);
    const filename = `גיבוי-גבאי-${todayISO()}.json`;
    // במובייל — ניסיון לפתוח תפריט שיתוף (וואטסאפ/מייל/דרייב)
    try {
      const file = new File([json], filename, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ files: [file], title: 'גיבוי נתוני בית הכנסת' });
      } else {
        download(filename, json, 'application/json');
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      download(filename, json, 'application/json');
    }
    data.settings.lastBackup = Date.now();
    save(); render(); toast('הגיבוי נשמר ✓');
  }

  function importBackup(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const obj = JSON.parse(reader.result);
        if (!obj || !Array.isArray(obj.members) || !Array.isArray(obj.tx)) throw new Error('bad');
        if (!confirm(`לשחזר גיבוי עם ${obj.members.length} מתפללים ו-${obj.tx.length} רישומים?\nהנתונים הנוכחיים יוחלפו!`)) return;
        const def = DEFAULT_DATA();
        data = { ...def, ...obj, settings: { ...def.settings, ...(obj.settings || {}) } };
        delete data.exportedAt;
        data.settings.lastBackup = Date.now();
        save(); render(); toast('השחזור הושלם ✓');
      } catch (e) {
        alert('הקובץ אינו קובץ גיבוי תקין');
      }
    };
    reader.readAsText(file);
  }

  // ---------- ייצוא CSV (נפתח באקסל) ----------
  function toCSV(rows) {
    const q = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
  }
  function exportTxCSV() {
    const rows = [['תאריך', 'תאריך עברי', 'סוג', 'מתפלל', 'קטגוריה', 'סכום', 'אמצעי תשלום', 'הערה']];
    filteredTx().forEach((t) => rows.push([fmtDate(t.date), hebDate(t.date), TYPES[t.type].label, memberName(t.memberId), t.category, t.type === 'expense' ? -t.amount : t.amount, t.method, t.note]));
    download(`תנועות-${todayISO()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
  }
  function exportDebtorsCSV() {
    const rows = [['שם', 'טלפון', 'יתרת חוב']];
    data.members.map((m) => ({ m, b: balanceOf(m.id) })).filter((x) => x.b > 0).sort((a, b) => b.b - a.b)
      .forEach(({ m, b }) => rows.push([m.name, m.phone, b]));
    download(`חייבים-${todayISO()}.csv`, toCSV(rows), 'text/csv;charset=utf-8');
  }

  // ---------- הדפסה ----------
  function doPrint(html) {
    $('#print-area').innerHTML = `<div dir="rtl">${html}</div>`;
    closeModal();
    setTimeout(() => window.print(), 50);
  }
  function printMember(id) {
    const m = memberById(id);
    const list = data.tx.filter((t) => t.memberId === id && t.type !== 'donation').sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.createdAt - b.createdAt);
    let run = 0;
    const rows = list.map((t) => {
      run += t.type === 'pledge' ? t.amount : -t.amount;
      return `<tr><td>${fmtDate(t.date)}</td><td>${TYPES[t.type].short}</td><td>${esc(t.category || t.method || '')}</td><td>${esc(t.note || '')}</td><td>${t.type === 'pledge' ? nis(t.amount) : ''}</td><td>${t.type === 'payment' ? nis(t.amount) : ''}</td><td>${nis(run)}</td></tr>`;
    }).join('');
    const don = data.tx.filter((t) => t.memberId === id && t.type === 'donation');
    doPrint(`
      <h1>${esc(data.settings.synName)}</h1>
      <h2>כרטסת: ${esc(m.name)}</h2>
      <p>תאריך הפקה: ${fmtDate(todayISO())} · ${hebDate(todayISO())}</p>
      <table><tr><th>תאריך</th><th>סוג</th><th>פירוט</th><th>הערה</th><th>חיוב</th><th>תשלום</th><th>יתרה</th></tr>${rows}</table>
      <h3>יתרת חוב: ${nis(balanceOf(id))}</h3>
      ${don.length ? `<p>תרומות נוספות: ${nis(don.reduce((s, t) => s + t.amount, 0))}</p>` : ''}`);
  }
  function printReceipt(t) {
    doPrint(`
      <h1>${esc(data.settings.synName)}</h1>
      <h2>אישור תשלום</h2>
      <p>תאריך: ${fmtDate(t.date)} · ${hebDate(t.date)}</p>
      <p>התקבל מאת: <b>${esc(memberName(t.memberId) || '—')}</b></p>
      <p>סכום: <b>${nis(t.amount)}</b></p>
      <p>עבור: ${esc(t.type === 'payment' ? 'תשלום על חשבון חוב' : 'תרומה' + (t.category ? ' — ' + t.category : ''))}</p>
      <p>אמצעי תשלום: ${esc(t.method || '')}</p>
      ${t.note ? `<p>הערה: ${esc(t.note)}</p>` : ''}
      <br><p>תודה רבה! תזכו למצוות.</p><br><p>חתימת הגבאי: ________________</p>
      <p style="font-size:11px">* מסמך זה אינו קבלה לצורכי מס.</p>`);
  }
  function printDebtors() {
    const debtors = data.members.map((m) => ({ m, b: balanceOf(m.id) })).filter((x) => x.b > 0).sort((a, b) => b.b - a.b);
    doPrint(`
      <h1>${esc(data.settings.synName)} — רשימת חייבים</h1>
      <p>${fmtDate(todayISO())} · ${hebDate(todayISO())}</p>
      <table><tr><th>שם</th><th>טלפון</th><th>חוב</th></tr>
      ${debtors.map(({ m, b }) => `<tr><td>${esc(m.name)}</td><td>${esc(m.phone || '')}</td><td>${nis(b)}</td></tr>`).join('')}</table>
      <h3>סה"כ: ${nis(debtors.reduce((s, x) => s + x.b, 0))}</h3>`);
  }

  function whatsapp(id) {
    const m = memberById(id);
    let p = (m.phone || '').replace(/\D/g, '');
    if (p.startsWith('0')) p = '972' + p.slice(1);
    const msg = `שלום ${m.name},\nתזכורת ידידותית מ${data.settings.synName}: יתרת החוב שלך עומדת על ${nis(balanceOf(id))}.\nתודה רבה ותזכו למצוות!`;
    window.open(`https://wa.me/${p}?text=${encodeURIComponent(msg)}`, '_blank');
  }

  // ---------- קוד כניסה ----------
  function setPin() {
    openModal(`
      <h2>הגדרת קוד כניסה</h2>
      <label>קוד חדש (לפחות 4 ספרות)</label><input id="p1" type="password" inputmode="numeric">
      <label>אימות קוד</label><input id="p2" type="password" inputmode="numeric">
      <p class="muted">שים לב: אם תשכח את הקוד, ניתן יהיה לפתוח רק ע"י מחיקת הנתונים ושחזור מגיבוי.</p>
      <div class="btn-row"><button class="btn primary" id="p-save">שמור</button></div>`, (el) => {
      $('#p-save', el).onclick = async () => {
        const a = $('#p1', el).value, b = $('#p2', el).value;
        if (a.length < 4) return alert('הקוד חייב להכיל לפחות 4 תווים');
        if (a !== b) return alert('הקודים אינם תואמים');
        data.settings.pinHash = await sha256(a);
        sessionStorage.setItem(SESSION_KEY, '1');
        save(); closeModal(); render(); toast('הקוד נשמר ✓');
      };
    });
  }

  function showLock() {
    $('#lock').classList.remove('hidden');
    $('#lock-pin').value = '';
    $('#lock-err').textContent = '';
    setTimeout(() => $('#lock-pin').focus(), 50);
  }
  async function tryUnlock() {
    const h = await sha256($('#lock-pin').value);
    if (h === data.settings.pinHash) {
      sessionStorage.setItem(SESSION_KEY, '1');
      $('#lock').classList.add('hidden');
      render();
    } else {
      $('#lock-err').textContent = 'קוד שגוי';
      $('#lock-pin').value = '';
    }
  }
  $('#lock-btn').onclick = tryUnlock;
  $('#lock-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') tryUnlock(); });

  // ---------- חיבור אירועים ----------
  function bindView() {
    const v = $('#view');
    $$('[data-member]', v).forEach((li) => (li.onclick = () => { state.tab = 'members'; state.memberId = li.dataset.member; render(); window.scrollTo(0, 0); }));
    $$('[data-tx]', v).forEach((li) => (li.onclick = () => txForm({ tx: data.tx.find((t) => t.id === li.dataset.tx) })));

    $$('[data-act]', v).forEach((b) => (b.onclick = () => {
      const a = b.dataset.act;
      if (a === 'new-tx') txForm({ type: b.dataset.type, memberId: b.dataset.mid });
      else if (a === 'new-member') memberForm();
      else if (a === 'edit-member') memberForm(memberById(b.dataset.mid));
      else if (a === 'back') { state.memberId = null; render(); }
      else if (a === 'whatsapp') whatsapp(b.dataset.mid);
      else if (a === 'print-member') printMember(b.dataset.mid);
      else if (a === 'print-debtors') printDebtors();
      else if (a === 'export-tx') exportTxCSV();
      else if (a === 'export-debtors') exportDebtorsCSV();
      else if (a === 'clear-filter') { state.txFilter = { type: '', member: '', from: '', to: '', q: '' }; render(); }
      else if (a === 'backup') exportBackup();
      else if (a === 'restore') $('#restore-file').click();
      else if (a === 'save-name') { data.settings.synName = $('#s-name').value.trim() || 'בית הכנסת'; save(); render(); toast('נשמר ✓'); }
      else if (a === 'save-lists') {
        const split = (s) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
        data.settings.pledgeCats = split($('#s-pcats').value);
        data.settings.expenseCats = split($('#s-ecats').value);
        data.settings.methods = split($('#s-methods').value);
        save(); render(); toast('נשמר ✓');
      }
      else if (a === 'set-pin') setPin();
      else if (a === 'remove-pin') { if (confirm('להסיר את קוד הכניסה?')) { data.settings.pinHash = null; save(); render(); } }
      else if (a === 'lock-now') { sessionStorage.removeItem(SESSION_KEY); $('#view').innerHTML = ''; showLock(); }
      else if (a === 'wipe') {
        if (!confirm('למחוק את כל הנתונים? פעולה זו אינה הפיכה!')) return;
        if (prompt('כדי לאשר, הקלד: מחק') !== 'מחק') return;
        data = DEFAULT_DATA(); save(); render(); toast('כל הנתונים נמחקו');
      }
    }));

    const ms = $('#member-search', v);
    if (ms) ms.oninput = () => {
      state.memberSearch = ms.value;
      const pos = ms.selectionStart;
      render();
      const n = $('#member-search'); n.focus(); n.setSelectionRange(pos, pos);
    };

    const ry = $('#rep-year', v);
    if (ry) ry.onchange = () => { state.reportYear = ry.value; render(); };

    const rf = $('#restore-file', v);
    if (rf) rf.onchange = () => { if (rf.files[0]) importBackup(rf.files[0]); rf.value = ''; };

    const ft = {
      type: $('#ft-type', v), member: $('#ft-member', v), from: $('#ft-from', v), to: $('#ft-to', v), q: $('#ft-q', v),
    };
    if (ft.type) {
      ['type', 'member', 'from', 'to'].forEach((k) => (ft[k].onchange = () => { state.txFilter[k] = ft[k].value; render(); }));
      ft.q.oninput = () => {
        state.txFilter.q = ft.q.value;
        const pos = ft.q.selectionStart;
        render();
        const n = $('#ft-q'); n.focus(); n.setSelectionRange(pos, pos);
      };
    }
  }

  // ---------- סנכרון בין לשוניות פתוחות ----------
  window.addEventListener('storage', (e) => { if (e.key === STORE_KEY) { data = load(); render(); } });

  // ---------- התחלה ----------
  if (data.settings.pinHash && !sessionStorage.getItem(SESSION_KEY)) showLock();
  else render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
