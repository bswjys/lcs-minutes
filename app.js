/* LCS LAB 회의록
 * 두 디렉터가 함께 쓰는 회의록 — 기기에 먼저 저장하고, 방 코드로 실시간 공유.
 */
(() => {
  'use strict';

  const STORE_KEY = 'lcs-minutes.v1';
  const SHARE_KEY = 'lcs-minutes.share.v1';
  const DIRTY_KEY = 'lcs-minutes.dirty.v1';
  const NOTE_DIRTY_KEY = 'lcs-minutes.notedirty.v1';
  const LAST_CAT_KEY = 'lcs-minutes.lastcat.v1';
  const PAD_AUTHOR_KEY = 'lcs-minutes.padauthor.v1';
  const ME_KEY = 'lcs-minutes.me.v1';
  const READ_DIRTY_KEY = 'lcs-minutes.readdirty.v1';
  const READ_REFRESH_MS = 5 * 60 * 1000; // 다시 열어 봐도 5분 안이면 읽은 시각은 그대로 둬요

  // 수유 앱·하트노트와 같은 Firebase Realtime Database. 회의록은 /lcs_minutes_rooms/{방} 에만 저장해요.
  const DEFAULT_FIREBASE_URL = 'https://baby-feeding-9f820-default-rtdb.asia-southeast1.firebasedatabase.app';
  const ROOM_ROOT = 'lcs_minutes_rooms';
  const APP_URL = 'https://bswjys.github.io/lcs-minutes/';
  const REQ_TIMEOUT = 8000;
  const POLL_MS = 5000;
  const STREAM_IDLE_MS = 75000;
  const TOMB_KEEP_MS = 180 * 24 * 3600 * 1000;

  const CATS = [
    { key: 'goods', label: '굿즈', emoji: '🎁' },
    { key: 'book', label: '책/집필', emoji: '📖' },
    { key: 'lecture', label: '강의/사역', emoji: '🎤' },
    { key: 'blog', label: '블로그/홍보', emoji: '✍️' },
    { key: 'ops', label: '운영/기타', emoji: '🗂' },
  ];
  const CAT = CATS.reduce((o, c) => { o[c.key] = c; return o; }, {});
  const PEOPLE = [
    { key: 'seungu', label: '백승우', short: '승우' },
    { key: 'yunseon', label: '정윤선', short: '윤선' },
  ];
  const AUTHORS = PEOPLE.concat([{ key: 'both', label: '함께', short: '함께' }]);
  const PERSON = AUTHORS.reduce((o, p) => { o[p.key] = p; return o; }, {});
  const WD = ['일', '월', '화', '수', '목', '금', '토'];

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  /* ───────── 날짜 ───────── */
  function dateKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function parseKey(k) {
    if (!isDateKey(k)) return new Date();
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function isDateKey(k) {
    return typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(parseKeyRaw(k).getTime());
  }
  function parseKeyRaw(k) {
    const [y, m, d] = k.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function todayKey() { return dateKey(new Date()); }
  function fmtMD(k) {
    const d = parseKey(k);
    return `${d.getMonth() + 1}.${d.getDate()}`;
  }
  function fmtShort(k) {
    const d = parseKey(k);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }
  function fmtLong(k) {
    const d = parseKey(k);
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[d.getDay()]}요일`;
  }
  function fmtCardDate(k) {
    const d = parseKey(k);
    const now = new Date();
    const thisYear = now.getFullYear() !== d.getFullYear();
    return `${thisYear ? `${d.getFullYear()}.` : ''}${d.getMonth() + 1}.${d.getDate()} (${WD[d.getDay()]})`;
  }
  function dayDiff(k) {
    const a = new Date(); a.setHours(0, 0, 0, 0);
    const b = parseKey(k); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 86400000);
  }
  function dueText(k) {
    if (!isDateKey(k)) return '';
    const n = dayDiff(k);
    if (n === 0) return '오늘까지';
    if (n === 1) return '내일까지';
    if (n < 0) return `${-n}일 지남`;
    return `${fmtShort(k)}까지`;
  }
  function dueClass(k) {
    if (!isDateKey(k)) return '';
    const n = dayDiff(k);
    return n < 0 ? ' soon' : '';
  }

  /* ───────── 상태 ───────── */
  let state = { meetings: [], notes: [], tomb: {}, me: '' };
  const ui = {
    filter: 'all', q: '', meetingId: null, taskWho: 'all', doneOpen: false,
    padTab: 'open', padAuthor: 'both', padSelected: new Set(), padEditId: null, moveIds: [],
  };

  function isCat(k) { return !!CAT[k]; }
  function isPerson(k) { return !!PERSON[k]; }
  function isAuthor(k) { return k === 'both' || isPerson(k); }
  // ‘함께(both)’를 뺀 진짜 두 사람 — 읽음 표시는 이 둘로만 기록해요.
  function isDirector(k) { return PEOPLE.some((p) => p.key === k); }

  /* ───────── 읽음 표시(readBy) ───────── */
  function normReadBy(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    PEOPLE.forEach((p) => {
      const t = Number(raw[p.key]);
      if (Number.isFinite(t) && t > 0) out[p.key] = t;
    });
    return out;
  }
  function unionReadBy(a, b) {
    const out = Object.assign({}, normReadBy(a));
    const src = normReadBy(b);
    Object.keys(src).forEach((k) => { if (src[k] > (out[k] || 0)) out[k] = src[k]; });
    return out;
  }
  function readersOf(m) {
    const rb = (m && m.readBy) || {};
    return PEOPLE.filter((p) => rb[p.key]);
  }
  function fmtStamp(ts) {
    const d = new Date(Number(ts) || Date.now());
    return `${d.getMonth() + 1}.${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function normTask(t) {
    if (!t || typeof t !== 'object') return null;
    return {
      id: typeof t.id === 'string' && t.id ? t.id.slice(0, 40) : newId('t'),
      text: typeof t.text === 'string' ? t.text.slice(0, 300) : '',
      who: isPerson(t.who) ? t.who : 'both',
      due: isDateKey(t.due) ? t.due : '',
      done: t.done === true,
    };
  }

  function normMeeting(m) {
    if (!m || typeof m !== 'object') return null;
    if (!isDateKey(m.date)) return null;
    const people = Array.isArray(m.people)
      ? m.people.filter((p) => p === 'seungu' || p === 'yunseon')
      : ['seungu', 'yunseon'];
    return {
      id: typeof m.id === 'string' && m.id ? m.id.slice(0, 40) : newId('m'),
      date: m.date,
      title: typeof m.title === 'string' ? m.title.slice(0, 160) : '',
      category: isCat(m.category) ? m.category : 'ops',
      author: isPerson(m.author) ? m.author : 'both',
      people: people.length ? Array.from(new Set(people)) : ['seungu', 'yunseon'],
      memo: typeof m.memo === 'string' ? m.memo.slice(0, 12000) : '',
      decisions: typeof m.decisions === 'string' ? m.decisions.slice(0, 6000) : '',
      tasks: Array.isArray(m.tasks) ? m.tasks.map(normTask).filter(Boolean) : [],
      readBy: normReadBy(m.readBy),
      createdAt: Number(m.createdAt) || Date.now(),
      updatedAt: Number(m.updatedAt) || Date.now(),
    };
  }

  function normNote(n) {
    if (!n || typeof n !== 'object') return null;
    const text = typeof n.text === 'string' ? n.text.slice(0, 2000) : '';
    if (!text.trim()) return null;
    const mv = n.movedTo && typeof n.movedTo === 'object' && typeof n.movedTo.meetingId === 'string'
      ? {
        meetingId: n.movedTo.meetingId.slice(0, 40),
        meetingTitle: typeof n.movedTo.meetingTitle === 'string' ? n.movedTo.meetingTitle.slice(0, 160) : '',
        at: Number(n.movedTo.at) || Date.now(),
      }
      : null;
    return {
      id: typeof n.id === 'string' && n.id ? n.id.slice(0, 40) : newId('n'),
      text,
      author: isAuthor(n.author) ? n.author : 'both',
      createdAt: Number(n.createdAt) || Date.now(),
      updatedAt: Number(n.updatedAt) || Date.now(),
      movedTo: mv,
    };
  }

  function load() {
    try {
      const me = localStorage.getItem(ME_KEY);
      if (isDirector(me)) state.me = me;
    } catch (e) { /* 무시 */ }
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (Array.isArray(d.meetings)) {
        state.meetings = d.meetings.map(normMeeting).filter(Boolean);
      }
      if (Array.isArray(d.notes)) {
        state.notes = d.notes.map(normNote).filter(Boolean);
      }
      if (d.tomb && typeof d.tomb === 'object') {
        Object.keys(d.tomb).forEach((k) => {
          const v = Number(d.tomb[k]);
          if (v > 0) state.tomb[k] = v;
        });
      }
    } catch (e) { /* 무시 */ }
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ meetings: state.meetings, notes: state.notes, tomb: state.tomb }));
    } catch (e) { /* 저장 공간이 부족해도 앱은 계속 */ }
  }

  function sortMeetings() {
    state.meetings.sort((a, b) => (a.date === b.date ? (b.updatedAt || 0) - (a.updatedAt || 0) : a.date < b.date ? 1 : -1));
  }

  function currentMeeting() {
    return state.meetings.find((m) => m.id === ui.meetingId) || null;
  }

  function lastCat() {
    try {
      const c = localStorage.getItem(LAST_CAT_KEY);
      if (isCat(c)) return c;
    } catch (e) { /* 무시 */ }
    return 'ops';
  }

  /* ───────── 이 기기에서 ‘나’ 고르기 ───────── */
  function meSet(k) {
    const next = isDirector(k) ? k : '';
    const changed = next !== state.me;
    state.me = next;
    try {
      if (next) localStorage.setItem(ME_KEY, next);
      else localStorage.removeItem(ME_KEY);
    } catch (e) { /* 무시 */ }
    renderMe();
    if (next && changed) toast(`이 기기는 나: ${whoShort(next)} · 회의록을 열면 읽음이 표시돼요`);
    if (next && ui.meetingId) markReadNow(ui.meetingId, true);
  }

  function renderMe() {
    const on = isDirector(state.me);
    const mini = $('meMini');
    if (mini) {
      mini.classList.toggle('unset', !on);
      mini.dataset.me = state.me || '';
      mini.setAttribute('aria-label', on
        ? `이 기기에서 나는 ${whoShort(state.me)} · 눌러서 바꾸기`
        : '이 기기에서 나는 누구인지 고르기');
    }
    if ($('meMiniText')) $('meMiniText').textContent = on ? `나: ${whoShort(state.me)}` : '나 정하기';
    if ($('meBanner')) $('meBanner').hidden = on;
    renderMePick();
  }

  function renderMePick() {
    const box = $('mePick');
    if (!box) return;
    box.innerHTML = PEOPLE.map((p) => {
      const on = state.me === p.key;
      return `<button type="button" class="me-option${on ? ' on' : ''}" data-me="${p.key}" aria-pressed="${on}">
        <span class="me-option-badge who who-${p.key}">${esc(p.short)}</span>
        <span class="me-option-body"><b>${esc(p.label)}</b><small>이 기기에서 회의록을 보는 사람</small></span>
        <span class="me-option-check" aria-hidden="true">${on ? '✓' : ''}</span>
      </button>`;
    }).join('');
  }

  /* ───────── 토스트 · 시트 ───────── */
  let toastTimer = null;
  function toast(msg, ms) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { el.hidden = true; }, 220);
    }, ms || 2400);
  }

  let scrollY = 0;
  function openSheet(el) {
    if (!el || !el.hidden) return;
    if (!document.querySelector('.sheet-backdrop:not([hidden])')) {
      scrollY = window.scrollY || window.pageYOffset || 0;
      document.body.style.top = `-${scrollY}px`;
      document.body.classList.add('modal-open');
    }
    el.hidden = false;
    el.scrollTop = 0;
    const sheet = el.querySelector('.sheet');
    if (sheet) sheet.scrollTop = 0;
  }
  function closeSheet(el) {
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!document.querySelector('.sheet-backdrop:not([hidden])')) {
      document.body.classList.remove('modal-open');
      document.body.style.top = '';
      window.scrollTo(0, scrollY);
    }
  }
  function anySheetOpen() { return !!document.querySelector('.sheet-backdrop:not([hidden])'); }

  /* ───────── 홈 렌더 ───────── */
  let homeTimer = null;
  function scheduleHome() {
    clearTimeout(homeTimer);
    homeTimer = setTimeout(renderHome, 180);
  }

  function openTasksAll() {
    const out = [];
    state.meetings.forEach((m) => (m.tasks || []).forEach((t) => { if (!t.done) out.push({ m, t }); }));
    return out;
  }

  function renderHome() {
    sortMeetings();
    renderStats();
    renderPadEntry();
    renderTodoStrip();
    renderCatChips();
    renderList();
  }

  function renderStats() {
    $('statOpen').textContent = openTasksAll().length;
    $('statMeetings').textContent = state.meetings.length;
    const now = new Date();
    const ym = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const month = state.meetings.filter((m) => m.date.slice(0, 7) === ym).length;
    $('statMonth').textContent = month ? `이번 달 ${month}편` : '이번 달 아직';
  }

  function taskRowHtml(m, t, withMeeting) {
    const meta = [];
    meta.push(`<span class="cat cat-${m.category}">${esc(CAT[m.category].label)}</span>`);
    meta.push(`<span class="who who-${t.who}">${esc(whoShort(t.who))}</span>`);
    if (t.due) meta.push(`<span class="dday${dueClass(t.due)}">${esc(dueText(t.due))}</span>`);
    if (withMeeting) {
      const ttl = m.title && m.title.length > 16 ? `${m.title.slice(0, 16)}…` : (m.title || '제목 없는 회의록');
      meta.push(`<button type="button" class="ot-link" data-open="${esc(m.id)}">${esc(fmtCardDate(m.date))} · ${esc(ttl)}</button>`);
    }
    return `<div class="ot-row${t.done ? ' is-done' : ''}" data-meet="${esc(m.id)}" data-task="${esc(t.id)}">
      <button type="button" class="check" data-act="toggle" aria-pressed="${t.done}" aria-label="완료 체크">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.4 4.4L19 7.3"/></svg>
      </button>
      <div class="ot-main">
        <div class="ot-text">${esc(t.text || '할 일 내용을 적어 주세요')}</div>
        <div class="ot-meta">${meta.join('')}</div>
      </div>
    </div>`;
  }

  function renderTodoStrip() {
    const strip = $('todoStrip');
    const list = $('tsList');
    const open = openTasksAll().sort((a, b) => {
      const ad = a.t.due ? a.t.due : '9999-12-31';
      const bd = b.t.due ? b.t.due : '9999-12-31';
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.m.date < b.m.date ? 1 : -1;
    });
    if (!open.length) {
      strip.hidden = true;
      list.innerHTML = '';
      return;
    }
    strip.hidden = false;
    const shown = open.slice(0, 3);
    list.innerHTML = shown.map((x) => taskRowHtml(x.m, x.t, false)).join('')
      + (open.length > shown.length
        ? `<button type="button" class="ts-more" id="tsMore">외 ${open.length - shown.length}개 더 있어요 ›</button>`
        : '');
  }

  function renderCatChips() {
    const counts = {};
    CATS.forEach((c) => { counts[c.key] = 0; });
    state.meetings.forEach((m) => { counts[m.category] = (counts[m.category] || 0) + 1; });
    const chips = [`<button type="button" class="chip" data-cat="all" aria-pressed="${ui.filter === 'all'}">전체 <span class="n">${state.meetings.length}</span></button>`]
      .concat(CATS.map((c) => `<button type="button" class="chip" data-cat="${c.key}" aria-pressed="${ui.filter === c.key}">${c.emoji} ${esc(c.label)} <span class="n">${counts[c.key]}</span></button>`));
    $('catChips').innerHTML = chips.join('');
  }

  function matches(m, q) {
    if (!q) return true;
    const hay = [
      m.title, m.memo, m.decisions, CAT[m.category].label,
      (m.tasks || []).map((t) => `${t.text} ${whoShort(t.who)}`).join(' '),
    ].join('\n').toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }

  function renderList() {
    const wrap = $('listWrap');
    const q = ui.q.trim();
    const items = state.meetings.filter((m) => (ui.filter === 'all' || m.category === ui.filter) && matches(m, q));

    if (!state.meetings.length) {
      wrap.innerHTML = `<div class="empty">
        <div class="empty-emoji">📝</div>
        <h3>첫 회의록을 남겨 보세요</h3>
        <p>안건 · 나눈 이야기 · 확정된 결정 · 할 일까지<br>한 장에 정리되고, 두 분 폰에 함께 쌓여요.</p>
        <button type="button" id="emptyNew">회의록 쓰기</button>
      </div>`;
      $('listFoot').textContent = '';
      return;
    }

    if (!items.length) {
      wrap.innerHTML = `<div class="empty">
        <div class="empty-emoji">🔍</div>
        <h3>찾는 회의록이 없어요</h3>
        <p>${q ? `‘${esc(q)}’ 에 맞는 기록이 없어요.` : '이 카테고리에는 아직 기록이 없어요.'}</p>
      </div>`;
      $('listFoot').textContent = '';
      return;
    }

    wrap.innerHTML = items.map((m) => {
      const tasks = m.tasks || [];
      const done = tasks.filter((t) => t.done).length;
      const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
      const dec = (m.decisions || '').trim().split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
      const audit = m.author !== 'both' ? `<span class="who who-${m.author}">${esc(whoShort(m.author))}</span>` : '';
      const people = m.people.length === 2 ? '승우·윤선' : m.people.map(whoShort).join('·');
      const near = tasks.filter((t) => !t.done && t.due).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
      const readers = readersOf(m);
      const readState = readers.length === 2 ? 'both' : readers.length ? 'one' : 'none';
      const readChip = `<span class="reads reads-${readState}">${readers.length ? `✓ ${esc(readers.map((p) => p.short).join('·'))}` : '읽음 전'}</span>`;
      return `<button type="button" class="meet" data-open="${esc(m.id)}">
        <div class="meet-top">
          <span class="cat cat-${m.category}">${CAT[m.category].emoji} ${esc(CAT[m.category].label)}</span>
          <span class="meet-right">${readChip}<span class="meet-date">${esc(fmtCardDate(m.date))}</span></span>
        </div>
        <div class="meet-title${m.title ? '' : ' untitled'}">${esc(m.title || '제목 없는 회의록')}</div>
        ${dec ? `<div class="meet-dec"><span class="k">결정</span> ${esc(dec)}</div>` : (m.memo.trim() ? `<div class="meet-dec">${esc(m.memo.trim().slice(0, 90))}</div>` : '')}
        <div class="meet-foot">
          ${audit}
          <span class="people">👥 ${esc(people)}</span>
          ${near ? `<span class="dday${dueClass(near.due)}">${esc(dueText(near.due))}</span>` : ''}
          ${tasks.length ? `<span class="taskbar${done === tasks.length ? ' done' : ''}"><i style="width:${pct}%"></i></span>
          <span class="tasknum${done === tasks.length ? ' all-done' : ''}">${done}/${tasks.length}</span>` : ''}
        </div>
      </button>`;
    }).join('');

    $('listFoot').textContent = q || ui.filter !== 'all'
      ? `${items.length}편 찾았어요`
      : `최근 회의록 ${state.meetings.length}편 · 오래된 순으로도 쌓여요`;
  }

  /* ───────── 📝 메모장 ───────── */
  function openNotes() {
    return state.notes.filter((n) => !n.movedTo).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function movedNotes() {
    return state.notes
      .filter((n) => n.movedTo)
      .sort((a, b) => ((b.movedTo && b.movedTo.at) || 0) - ((a.movedTo && a.movedTo.at) || 0));
  }

  function renderPadEntry() {
    const badge = $('padBadge');
    if (!badge) return;
    const n = openNotes().length;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = n === 0;
    $('padEntrySub').textContent = n
      ? `아직 올리지 않은 메모 ${n}개`
      : '떠오른 생각을 적어 두고 회의록으로 옮겨요';
  }

  function padWhen(ts) {
    const d = new Date(ts || Date.now());
    return `${fmtCardDate(dateKey(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function noteTargetTitle(n) {
    if (!n || !n.movedTo) return '';
    const m = state.meetings.find((x) => x.id === n.movedTo.meetingId);
    return (m ? m.title : n.movedTo.meetingTitle) || '제목 없는 회의록';
  }

  function selectedNotes() {
    const out = [];
    ui.padSelected.forEach((id) => {
      const n = state.notes.find((x) => x.id === id);
      if (n && !n.movedTo) out.push(n);
    });
    return out.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  function noteCardHtml(n, isMoved) {
    const editing = ui.padEditId === n.id;
    const picked = ui.padSelected.has(n.id);
    const cls = ['note', picked ? 'picked' : '', isMoved ? 'moved' : ''].filter(Boolean).join(' ');
    const author = n.author === 'both' ? '함께' : whoShort(n.author);
    return `<article class="${cls}" data-note="${esc(n.id)}">
      ${isMoved ? '' : `<button type="button" class="note-pick" data-pick="${esc(n.id)}" aria-pressed="${picked ? 'true' : 'false'}" aria-label="메모 선택">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.4 4.4L19 7.3"/></svg>
      </button>`}
      <div class="note-main">
        <div class="note-meta">
          <span class="who who-${n.author}">${esc(author)}</span>
          <span class="note-date">${esc(padWhen(n.createdAt))}</span>
          ${isMoved ? `<span class="note-moved-badge">반영됨 · ${esc(noteTargetTitle(n))}</span>` : ''}
        </div>
        ${editing
          ? `<textarea class="note-edit" data-edit-text="${esc(n.id)}" rows="3" maxlength="2000" aria-label="메모 수정">${esc(n.text)}</textarea>
             <div class="note-actions">
               <button type="button" class="note-act save" data-edit-save="${esc(n.id)}">저장</button>
               <button type="button" class="note-act" data-edit-cancel="1">취소</button>
             </div>`
          : `<p class="note-text">${esc(n.text)}</p>
             <div class="note-actions">
               ${isMoved
                 ? `<button type="button" class="note-act" data-note-restore="${esc(n.id)}">되돌리기</button>
                    <button type="button" class="note-act move" data-note-del="${esc(n.id)}">비우기</button>`
                 : `<button type="button" class="note-act" data-note-edit="${esc(n.id)}">수정</button>
                    <button type="button" class="note-act" data-note-del="${esc(n.id)}">삭제</button>
                    <button type="button" class="note-act move" data-note-move="${esc(n.id)}">📤 올리기</button>`}
             </div>`}
      </div>
    </article>`;
  }

  function renderPad() {
    if (!$('padSheet')) return;
    const open = openNotes();
    const moved = movedNotes();
    const tab = ui.padTab === 'moved' ? 'moved' : 'open';
    ui.padTab = tab;

    $('padTabs').innerHTML = [
      `<button type="button" class="chip" data-padtab="open" aria-pressed="${tab === 'open'}">남은 메모 <span class="n">${open.length}</span></button>`,
      `<button type="button" class="chip" data-padtab="moved" aria-pressed="${tab === 'moved'}">반영됨 <span class="n">${moved.length}</span></button>`,
    ].join('');
    $('padAuthorChips').innerHTML = AUTHORS.map((p) => (`<button type="button" class="chip" data-padauthor="${p.key}" aria-pressed="${ui.padAuthor === p.key}">${esc(p.short)}</button>`)).join('');

    const rows = tab === 'moved' ? moved : open;
    $('padList').innerHTML = rows.length
      ? rows.map((n) => noteCardHtml(n, tab === 'moved')).join('')
      : (tab === 'moved'
        ? '<div class="note-empty"><b>아직 옮긴 메모가 없어요</b><br>회의록으로 올리면 여기에 모여요.</div>'
        : '<div class="note-empty"><b>메모장이 비어 있어요</b><br>위에 편하게 적어 두세요. 회의록으로 옮길 때까지 여기 남아 있어요.</div>');

    $('padFoot').textContent = tab === 'moved'
      ? '반영된 메모를 지워도 이미 올린 회의록은 그대로예요.'
      : '메모를 골라 ‘올리기’를 누르면 회의록의 나눈 이야기로 이어 붙여요.';

    $('padActions').hidden = tab === 'moved';
    const sel = selectedNotes().length;
    const btn = $('padMoveSelected');
    btn.textContent = `선택한 ${sel}개 올리기`;
    btn.disabled = sel === 0;

    if (ui.padEditId) {
      const ta = $('padList').querySelector(`[data-edit-text="${ui.padEditId}"]`);
      if (ta) setTimeout(() => { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* 무시 */ } }, 60);
    }
  }

  function loadPadAuthor() {
    try {
      const k = localStorage.getItem(PAD_AUTHOR_KEY);
      if (isAuthor(k)) ui.padAuthor = k;
    } catch (e) { /* 무시 */ }
  }

  function openPad() {
    ui.padTab = 'open';
    ui.padEditId = null;
    ui.padSelected.clear();
    renderPad();
    openSheet($('padSheet'));
    setTimeout(() => autoSize($('padInput'), 76), 80);
  }

  function addNote() {
    const el = $('padInput');
    if (!el) return null;
    const text = String(el.value || '').trim();
    if (!text) {
      toast('메모할 내용을 적어 주세요');
      try { el.focus(); } catch (e) { /* 무시 */ }
      return null;
    }
    const n = normNote({ id: newId('n'), text, author: ui.padAuthor, createdAt: Date.now(), updatedAt: Date.now(), movedTo: null });
    if (!n) return null;
    state.notes.push(n);
    el.value = '';
    autoSize(el, 76);
    save();
    markNoteDirty(n.id);
    ui.padTab = 'open';
    ui.padEditId = null;
    renderPad();
    renderPadEntry();
    toast('메모장에 담아 뒀어요 📝');
    return n;
  }

  function saveNoteEdit(id) {
    const n = state.notes.find((x) => x.id === id);
    const ta = $('padList').querySelector(`[data-edit-text="${id}"]`);
    if (!n || !ta) return;
    const text = String(ta.value || '').trim();
    if (!text) {
      toast('내용을 적어 주세요');
      try { ta.focus(); } catch (e) { /* 무시 */ }
      return;
    }
    n.text = text.slice(0, 2000);
    n.updatedAt = Date.now();
    ui.padEditId = null;
    save();
    markNoteDirty(n.id);
    renderPad();
    renderPadEntry();
    toast('메모를 고쳤어요');
  }

  function deleteNote(id) {
    const n = state.notes.find((x) => x.id === id);
    if (!n) return;
    const msg = n.movedTo
      ? '이 메모를 메모장에서 지울까요?\n이미 올린 회의록은 그대로 남아요.'
      : '이 메모를 지울까요?';
    if (!window.confirm(msg)) return;
    state.tomb[id] = Date.now();
    state.notes = state.notes.filter((x) => x.id !== id);
    ui.padSelected.delete(id);
    if (ui.padEditId === id) ui.padEditId = null;
    save();
    markNoteDirty(id);
    renderPad();
    renderPadEntry();
    toast(n.movedTo ? '메모장에서 비웠어요' : '메모를 지웠어요');
  }

  function restoreNote(id) {
    const n = state.notes.find((x) => x.id === id);
    if (!n) return;
    n.movedTo = null;
    n.updatedAt = Date.now();
    save();
    markNoteDirty(n.id);
    ui.padTab = 'open';
    renderPad();
    renderPadEntry();
    toast('다시 남은 메모로 옮겼어요');
  }

  function noteBlock(n) {
    const d = new Date(n.createdAt || Date.now());
    return `[메모 반영 · ${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${whoShort(n.author)}]\n${String(n.text || '').trim()}`;
  }

  function appendNotesToMeeting(m, notes) {
    const blocks = notes.map(noteBlock).join('\n\n');
    const base = String(m.memo || '').replace(/\s+$/, '');
    m.memo = ((base ? `${base}\n\n` : '') + blocks).slice(0, 12000);
    touch(m);
  }

  function archiveNotes(notes, m) {
    const at = Date.now();
    notes.forEach((n) => {
      n.movedTo = { meetingId: m.id, meetingTitle: m.title || '제목 없는 회의록', at };
      n.updatedAt = at;
      markNoteDirty(n.id);
    });
    save();
    renderPadEntry();
  }

  function memoLineCount(s) {
    const t = String(s || '').trim();
    return t ? t.split(/\r?\n/).filter((x) => x.trim()).length : 0;
  }

  function renderMoveSheet() {
    const n = ui.moveIds.length;
    $('moveDesc').textContent = `메모 ${n}개를 고른 회의록의 ‘나눈 이야기’ 끝에 붙여 넣어요.`;
    const rows = state.meetings.slice();
    $('moveList').innerHTML = rows.length ? rows.map((m) => {
      const lines = memoLineCount(m.memo);
      return `<button type="button" class="move-row" data-move-to="${esc(m.id)}">
        <span class="cat cat-${m.category}">${CAT[m.category].emoji} ${esc(CAT[m.category].label)}</span>
        <span class="move-row-main">
          <b>${esc(m.title || '제목 없는 회의록')}</b>
          <small>${esc(fmtCardDate(m.date))} · ${lines ? `나눈 이야기 ${lines}줄` : '나눈 이야기 비어 있음'}</small>
        </span>
        <span class="move-row-arrow" aria-hidden="true">›</span>
      </button>`;
    }).join('') : '<p class="move-empty">아직 회의록이 없어요.<br>위의 <b>새 회의록으로 만들기</b>로 바로 시작하면 돼요.</p>';
  }

  function openMoveSheet(ids) {
    const want = Array.isArray(ids) ? ids.filter((id) => state.notes.some((n) => n.id === id && !n.movedTo)) : null;
    if (want) {
      ui.padSelected.clear();
      want.forEach((id) => ui.padSelected.add(id));
      renderPad();
    }
    ui.moveIds = selectedNotes().map((n) => n.id);
    if (!ui.moveIds.length) { toast('먼저 올릴 메모를 골라 주세요'); return; }
    renderMoveSheet();
    openSheet($('moveSheet'));
  }

  function moveNotesTo(meetingId) {
    const m = state.meetings.find((x) => x.id === meetingId);
    const notes = ui.moveIds.map((id) => state.notes.find((n) => n.id === id)).filter((n) => n && !n.movedTo);
    if (!m) return;
    if (!notes.length) { toast('올릴 메모가 없어요'); return; }
    appendNotesToMeeting(m, notes);
    archiveNotes(notes, m);
    closeSheet($('moveSheet'));
    ui.moveIds = [];
    ui.padSelected.clear();
    if (!$('padSheet').hidden) { ui.padTab = 'open'; renderPad(); }
    toast(`메모 ${notes.length}개를 ‘${m.title || '제목 없는 회의록'}’에 올렸어요`);
  }

  function moveToNewMeeting() {
    const notes = ui.moveIds.map((id) => state.notes.find((n) => n.id === id)).filter((n) => n && !n.movedTo);
    if (!notes.length) { toast('올릴 메모가 없어요'); return; }
    const authors = Array.from(new Set(notes.map((n) => n.author)));
    const author = authors.length === 1 ? authors[0] : 'both';
    const memo = notes.map(noteBlock).join('\n\n');
    closeSheet($('moveSheet'));
    if (!$('padSheet').hidden) closeSheet($('padSheet'));
    ui.moveIds = [];
    ui.padSelected.clear();
    ui.padTab = 'open';
    const m = createMeeting({ memo, author });
    archiveNotes(notes, m);
    renderPadEntry();
    toast(`새 회의록에 메모 ${notes.length}개를 옮겼어요`);
  }

  /* ───────── 회의록 상세 ───────── */
  function whoShort(k) { return (PERSON[k] || { short: '함께' }).short; }
  function nextWho(k) { return k === 'seungu' ? 'yunseon' : k === 'yunseon' ? 'both' : 'seungu'; }

  function openMeeting(id) {
    const m = state.meetings.find((x) => x.id === id);
    if (!m) return;
    ui.meetingId = id;
    fillMeetingForm(true);
    openSheet($('meetSheet'));
    setTimeout(() => { autoSize($('mMemo'), 118); autoSize($('mDecisions'), 74); }, 80);
    markReadNow(id);
  }

  function closeMeetSheet() {
    ui.meetingId = null;
    closeSheet($('meetSheet'));
  }

  function autoSize(ta, min) {
    if (!ta) return;
    ta.style.height = '0px';
    const h = ta.scrollHeight + 2;
    ta.style.height = `${Math.min(Math.max(h, min || 96), 460)}px`;
  }

  function fillMeetingForm(full) {
    const m = currentMeeting();
    if (!m) return;
    const active = document.activeElement;
    const t = $('mTitle');
    if (full || active !== t) { t.value = m.title; }
    t.classList.toggle('untitled', !m.title);
    if (full || active !== $('mDate')) $('mDate').value = m.date;
    $('mDateText').textContent = fmtCardDate(m.date);
    $('mDateLabel').textContent = fmtLong(m.date);
    if (full || active !== $('mMemo')) $('mMemo').value = m.memo;
    if (full || active !== $('mDecisions')) $('mDecisions').value = m.decisions;
    renderMemoLinks();
    renderPickerChips();
    renderReadBar();
    renderTasks(full);
    updateTaskCount();
    autoSize($('mMemo'), 118);
    autoSize($('mDecisions'), 74);
  }

  function renderReadBar() {
    const box = $('mReadBar');
    if (!box) return;
    const m = currentMeeting();
    if (!m) { box.hidden = true; box.innerHTML = ''; return; }
    const rb = m.readBy || {};
    const hits = PEOPLE.filter((p) => rb[p.key]);
    box.hidden = false;
    box.dataset.state = hits.length === 2 ? 'both' : hits.length ? 'one' : 'none';
    if (!hits.length) {
      box.innerHTML = '<span class="rb-label" aria-hidden="true">👀</span><span class="rb-body">아직 두 분 모두 열어 보지 않았어요</span>';
      return;
    }
    const parts = PEOPLE.map((p) => (rb[p.key]
      ? `<span class="rb-one"><b>${esc(p.short)}</b> ${esc(fmtStamp(rb[p.key]))}</span>`
      : `<span class="rb-one rb-wait"><b>${esc(p.short)}</b> 아직</span>`));
    box.innerHTML = `<span class="rb-label">👀 읽음</span><span class="rb-body">${parts.join('<span class="rb-sep">·</span>')}</span>`;
  }

  function renderMemoLinks() {
    const box = $('memoLinks');
    if (!box) return;
    const lines = String(($('mMemo') && $('mMemo').value) || '').split(/\r?\n/);
    const items = [];
    const seen = new Set();
    lines.forEach((line) => {
      const hit = line.match(/https?:\/\/[^\s<>"')\]}]+/);
      if (!hit) return;
      const url = hit[0].replace(/[.,;:!?]+$/, '');
      if (!url || seen.has(url)) return;
      seen.add(url);
      let label = line.slice(0, hit.index).replace(/^[\s·•*\-–—>]+/, '').replace(/[\s:：·\-–—]+$/, '').trim();
      if (!label) {
        try { label = decodeURIComponent(url.split('/').filter(Boolean).pop() || url); } catch (e) { label = url; }
      }
      if (label.length > 34) label = `${label.slice(0, 33)}…`;
      items.push({ url, label, pdf: /\.pdf(?:$|[?#])/i.test(url) });
    });
    if (!items.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = '<span class="memo-links-label">바로 열기</span>' + items.map((it) => (
      `<a class="memo-link" href="${esc(it.url)}" target="_blank" rel="noopener">${it.pdf ? '📄' : '🔗'}<span>${esc(it.label)}</span></a>`
    )).join('');
  }

  function renderPickerChips() {
    const m = currentMeeting();
    if (!m) return;
    $('mCatChips').innerHTML = CATS.map((c) => `<button type="button" class="chip" data-mcat="${c.key}" aria-pressed="${m.category === c.key}">${c.emoji} ${esc(c.label)}</button>`).join('');
    $('mAuthorChips').innerHTML = AUTHORS.map((p) => `<button type="button" class="chip" data-author="${p.key}" aria-pressed="${m.author === p.key}">${esc(p.label)}</button>`).join('');
    $('mPeopleChips').innerHTML = PEOPLE.map((p) => `<button type="button" class="chip" data-people="${p.key}" aria-pressed="${m.people.includes(p.key)}">${esc(p.label)}</button>`).join('');
  }

  function renderTasks(force) {
    const m = currentMeeting();
    if (!m) return;
    const box = $('mTasks');
    if (!force && box.contains(document.activeElement)) return;
    box.innerHTML = (m.tasks || []).map((t) => `<div class="task${t.done ? ' is-done' : ''}" data-id="${esc(t.id)}">
      <button type="button" class="check" data-act="toggle" aria-pressed="${t.done}" aria-label="완료 체크">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.4 4.4L19 7.3"/></svg>
      </button>
      <div class="task-main">
        <input class="task-text" type="text" data-act="text" value="${esc(t.text)}" placeholder="할 일을 적어 주세요" autocomplete="off" aria-label="할 일">
        <div class="task-meta">
          <button type="button" class="task-who who-${t.who}" data-act="who" aria-label="담당자 바꾸기">${esc(whoShort(t.who))}</button>
          <span class="due-chip${t.due ? ' set' : ''}">
            <span class="due-text">${t.due ? esc(fmtShort(t.due)) : '기한'}</span>
            <input type="date" class="task-due" data-act="due" value="${t.due || ''}" aria-label="기한">
          </span>
          <button type="button" class="task-del" data-act="del" aria-label="할 일 지우기">✕</button>
        </div>
      </div>
    </div>`).join('');
  }

  function updateTaskCount() {
    const m = currentMeeting();
    if (!m) return;
    const done = m.tasks.filter((t) => t.done).length;
    $('taskCount').textContent = m.tasks.length ? `${done}/${m.tasks.length} 완료` : '아직 없어요';
  }

  function touch(m) {
    m.updatedAt = Date.now();
    save();
    markDirty(m.id);
    scheduleHome();
    flashSave();
  }

  // 지금 이 기기의 ‘나’가 회의록을 열어 봤다고 표시해요.
  function markReadNow(id, force) {
    const m = state.meetings.find((x) => x.id === id);
    if (!m || !isDirector(state.me)) return false;
    const now = Date.now();
    const prev = Number(m.readBy[state.me]) || 0;
    if (!force && prev && now - prev < READ_REFRESH_MS) return false;
    m.readBy[state.me] = now;
    save();
    markReadDirty(id);
    scheduleHome();
    renderReadBar();
    return true;
  }

  let saveHintTimer = null;
  function flashSave() {
    const el = $('saveHint');
    if (!el) return;
    el.textContent = '저장 중…';
    el.classList.add('saving');
    clearTimeout(saveHintTimer);
    saveHintTimer = setTimeout(() => {
      el.classList.remove('saving');
      el.textContent = (net.mode === 'live' || net.mode === 'polling') ? '함께 저장됨' : '이 기기에 저장됨';
    }, 700);
  }

  function createMeeting(opts) {
    const o = opts || {};
    const m = normMeeting({
      id: newId('m'), date: todayKey(), title: typeof o.title === 'string' ? o.title : '',
      category: isCat(o.category) ? o.category : lastCat(),
      author: isAuthor(o.author) ? o.author : 'both', people: ['seungu', 'yunseon'],
      memo: typeof o.memo === 'string' ? o.memo.slice(0, 12000) : '',
      decisions: '', tasks: [],
      createdAt: Date.now(), updatedAt: Date.now(),
    });
    // 새로 쓴 사람(과 이 기기의 ‘나’)은 이미 읽은 것으로 표시해요.
    const stampers = [];
    if (isDirector(m.author)) stampers.push(m.author);
    if (isDirector(state.me)) stampers.push(state.me);
    const now = Date.now();
    stampers.forEach((k) => { m.readBy[k] = now; });
    state.meetings.push(m);
    save();
    sortMeetings();
    renderHome();
    ui.meetingId = m.id;
    fillMeetingForm(true);
    openSheet($('meetSheet'));
    setTimeout(() => {
      autoSize($('mMemo'), 118);
      autoSize($('mDecisions'), 74);
      try { $('mTitle').focus(); } catch (e) { /* 무시 */ }
    }, 260);
    if (stampers.length) markReadDirty(m.id);
    return m;
  }

  function deleteMeeting() {
    const m = currentMeeting();
    if (!m) return;
    const label = m.title ? `‘${m.title}’` : '이 회의록';
    if (!window.confirm(`${label}을(를) 지울까요?\n두 사람 모두에게서 사라져요.`)) return;
    state.tomb[m.id] = Date.now();
    state.meetings = state.meetings.filter((x) => x.id !== m.id);
    save();
    markDirty(m.id);
    ui.meetingId = null;
    closeSheet($('meetSheet'));
    renderHome();
    toast('회의록을 지웠어요');
  }

  /* ───────── 요약 복사 ───────── */
  function summaryText(m) {
    const lines = [];
    lines.push(`[LCS LAB 회의록] ${fmtLong(m.date)} · ${CAT[m.category].label}`);
    lines.push(m.title || '(제목 없음)');
    const dec = (m.decisions || '').split('\n').map((s) => s.trim()).filter(Boolean);
    if (dec.length) {
      lines.push('');
      lines.push('▪ 확정된 결정');
      dec.forEach((d) => lines.push(d.startsWith('-') || d.startsWith('•') ? d.replace(/^[•]/, '-') : `- ${d}`));
    }
    const tasks = m.tasks || [];
    if (tasks.length) {
      lines.push('');
      lines.push(`▪ 할 일 (${tasks.filter((t) => !t.done).length}개 남음)`);
      tasks.forEach((t) => {
        lines.push(`- ${t.done ? '[x]' : '[ ]'} ${whoShort(t.who)} · ${t.text || '(내용 없음)'}${t.due ? ` (~${fmtShort(t.due)})` : ''}`);
      });
    }
    const memo = (m.memo || '').trim();
    if (memo) {
      lines.push('');
      lines.push('▪ 나눈 이야기');
      lines.push(memo.length > 700 ? `${memo.slice(0, 700)}…` : memo);
    }
    if (roomReady()) lines.push('', `${APP_URL}?room=${encodeURIComponent(share.room)}`);
    return lines.join('\n').trim();
  }

  async function copySummary() {
    const m = currentMeeting();
    if (!m) return;
    const text = summaryText(m);
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, text.length);
        ok = document.execCommand('copy');
        ta.remove();
      } catch (e) { ok = false; }
    }
    if (ok) {
      toast('카톡에 붙여넣으면 끝이에요 💬');
    } else {
      $('copyArea').value = text;
      openSheet($('copySheet'));
    }
  }

  /* ───────── 할 일 모아보기 ───────── */
  function openTasksSheet() {
    renderTasksSheet();
    openSheet($('tasksSheet'));
  }

  function renderTasksSheet() {
    const chips = [`<button type="button" class="chip" data-twho="all" aria-pressed="${ui.taskWho === 'all'}">전체</button>`]
      .concat(AUTHORS.map((p) => `<button type="button" class="chip" data-twho="${p.key}" aria-pressed="${ui.taskWho === p.key}">${esc(p.short)}</button>`));
    $('taskWhoChips').innerHTML = chips.join('');

    const open = [];
    const done = [];
    state.meetings.forEach((m) => (m.tasks || []).forEach((t) => {
      if (ui.taskWho !== 'all' && t.who !== ui.taskWho) return;
      (t.done ? done : open).push({ m, t });
    }));
    open.sort((a, b) => {
      const ad = a.t.due || '9999-12-31';
      const bd = b.t.due || '9999-12-31';
      if (ad !== bd) return ad < bd ? -1 : 1;
      return a.m.date < b.m.date ? 1 : -1;
    });
    done.sort((a, b) => (a.m.date < b.m.date ? 1 : -1));

    $('openTaskList').innerHTML = open.length
      ? open.map((x) => taskRowHtml(x.m, x.t, true)).join('')
      : `<div class="empty" style="box-shadow:none;padding:26px 10px;"><div class="empty-emoji">🌿</div><h3>미완료 할 일이 없어요</h3><p>오늘은 마음 놓고 쉬어도 좋아요.</p></div>`;

    $('doneToggle').textContent = done.length ? `완료한 할 일 ${done.length}개 ${ui.doneOpen ? '접기' : '보기'}` : '완료한 할 일 없음';
    $('doneToggle').hidden = !done.length;
    $('doneToggle').setAttribute('aria-expanded', ui.doneOpen ? 'true' : 'false');
    $('doneTaskList').hidden = !ui.doneOpen;
    $('doneTaskList').innerHTML = done.map((x) => taskRowHtml(x.m, x.t, true)).join('');
  }

  function toggleTask(meetingId, taskId) {
    const m = state.meetings.find((x) => x.id === meetingId);
    if (!m) return null;
    const t = (m.tasks || []).find((x) => x.id === taskId);
    if (!t) return null;
    t.done = !t.done;
    touch(m);
    return { m, t };
  }

  /* ───────── 함께 공유 (Firebase RTDB REST + SSE) ───────── */
  const share = { url: '', room: '', linked: false };
  const net = {
    mode: 'local', es: null, pollTimer: null, watchTimer: null, lastEvent: 0,
    restarts: 0, fails: 0, mirror: null, dirty: new Set(), flushing: false, joined: false,
    noteDirty: new Set(), noteFlushing: false,
    readDirty: new Set(), readFlushing: false,
  };
  let flushTimer = null;
  let noteFlushTimer = null;
  let readFlushTimer = null;

  function normDb(u) {
    let s = String(u || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    return s.replace(/\/+$/, '');
  }
  function normRoom(u) {
    return String(u || '')
      .replace(/\s+/g, '')
      .replace(/[^0-9A-Za-z\uAC00-\uD7A3_-]/g, '')
      .replace(/[a-z]/g, (c) => c.toUpperCase())
      .slice(0, 12);
  }
  function roomValid(code) { return typeof code === 'string' && code.length >= 2 && code.length <= 12; }
  const roomReady = () => roomValid(share.room);
  const shared = () => !!(share.url && roomReady());

  function roomBase() { return `${share.url}/${ROOM_ROOT}/${encodeURIComponent(share.room)}`; }
  function roomUrl() { return `${roomBase()}.json`; }
  function recordUrl(id) { return `${roomBase()}/records/${encodeURIComponent(id)}.json`; }
  function readUrl(id) { return `${roomBase()}/records/${encodeURIComponent(id)}/readBy.json`; }
  function noteUrl(id) { return `${roomBase()}/scratchpad/${encodeURIComponent(id)}.json`; }
  function inviteLink() { return `${APP_URL}?room=${encodeURIComponent(share.room)}`; }
  function randomRoom() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function loadShare() {
    try {
      const raw = localStorage.getItem(SHARE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (typeof d.url === 'string') share.url = normDb(d.url);
        if (typeof d.room === 'string') share.room = normRoom(d.room);
      }
    } catch (e) { /* 무시 */ }
    if (!share.url) share.url = normDb(DEFAULT_FIREBASE_URL);

    let linked = '';
    try {
      linked = normRoom(new URLSearchParams(location.search).get('room') || '');
    } catch (e) { /* 무시 */ }
    if (roomValid(linked)) {
      share.room = linked;
      share.linked = true;
      persistShare();
    }
    if (!roomReady(share.room)) share.room = '';

    try {
      const arr = JSON.parse(localStorage.getItem(DIRTY_KEY) || '[]');
      if (Array.isArray(arr)) arr.forEach((k) => { if (typeof k === 'string') net.dirty.add(k); });
    } catch (e) { /* 무시 */ }
    try {
      const arr = JSON.parse(localStorage.getItem(NOTE_DIRTY_KEY) || '[]');
      if (Array.isArray(arr)) arr.forEach((k) => { if (typeof k === 'string') net.noteDirty.add(k); });
    } catch (e) { /* 무시 */ }
    try {
      const arr = JSON.parse(localStorage.getItem(READ_DIRTY_KEY) || '[]');
      if (Array.isArray(arr)) arr.forEach((k) => { if (typeof k === 'string') net.readDirty.add(k); });
    } catch (e) { /* 무시 */ }
  }

  function persistShare() {
    try {
      localStorage.setItem(SHARE_KEY, JSON.stringify({ url: share.url, room: share.room }));
    } catch (e) { /* 무시 */ }
  }
  function saveDirty() {
    try { localStorage.setItem(DIRTY_KEY, JSON.stringify(Array.from(net.dirty))); } catch (e) { /* 무시 */ }
  }
  function saveNoteDirty() {
    try { localStorage.setItem(NOTE_DIRTY_KEY, JSON.stringify(Array.from(net.noteDirty))); } catch (e) { /* 무시 */ }
  }
  function saveReadDirty() {
    try { localStorage.setItem(READ_DIRTY_KEY, JSON.stringify(Array.from(net.readDirty))); } catch (e) { /* 무시 */ }
  }

  function setMode(mode) {
    if (net.mode === mode) { renderShare(); return; }
    net.mode = mode;
    renderShare();
  }

  function renderShare() {
    const m = net.mode;
    const pill = $('sharePill');
    if (!pill) return;
    pill.dataset.mode = m;
    $('shareDot').className = `dot dot-${m}`;
    const label = m === 'connecting' ? '연결 중'
      : (m === 'live' || m === 'polling') ? '함께 쓰는 중'
        : m === 'offline' ? '오프라인'
          : m === 'error' ? '연결 확인' : '혼자 쓰는 중';
    $('shareLabel').textContent = label;

    const box = $('shareStatus');
    box.dataset.mode = m;
    $('shareStatusDot').className = `dot dot-${m}`;
    const st = $('shareStatusText');
    if (m === 'live') st.textContent = `함께 쓰는 중 (방 ${share.room}) · 1~2초 안에 서로 나타나요`;
    else if (m === 'polling') st.textContent = `함께 쓰는 중 (방 ${share.room}) · 5초마다 확인`;
    else if (m === 'connecting') st.textContent = `연결 중… (방 ${share.room || '—'})`;
    else if (m === 'offline') st.textContent = '오프라인 · 이 기기에 먼저 저장하고 있어요';
    else if (m === 'error') st.textContent = '연결하지 못했어요 · 방 코드와 인터넷을 확인해 주세요';
    else st.textContent = '지금은 이 기기에만 저장하고 있어요';

    const hasRoom = roomReady() && m !== 'local';
    $('roomBox').hidden = !hasRoom;
    $('roomNew').hidden = hasRoom;
    $('joinWrap').hidden = hasRoom;
    $('changeRoom').hidden = !hasRoom;
    if (hasRoom) $('roomCode').textContent = share.room;
    if (!hasRoom) $('roomInput').value = roomReady() ? share.room : '';
    $('shareBanner').hidden = m !== 'local';
    $('settingsShareSub').textContent = (m === 'live' || m === 'polling')
      ? `방 ${share.room} · 함께 쓰는 중`
      : roomReady() ? `방 ${share.room} · 연결 확인 중` : '이 기기에만 저장 중';
    $('sharePill').setAttribute('aria-label', `함께 공유 설정 열기 · ${label}`);
  }

  /* ── 네트워크 ── */
  function fbRequest(method, url, body) {
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), REQ_TIMEOUT) : null;
    const opts = { method, cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then((res) => {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    }, (err) => {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }
  function fbGet(url) {
    return fbRequest('GET', url).then((txt) => {
      try { return txt ? JSON.parse(txt) : null; } catch (e) { return null; }
    });
  }

  function connectShare(opts) {
    const announce = !!(opts && opts.announce);
    closeStream();
    stopPolling();
    net.mirror = null;
    net.restarts = 0;
    net.fails = 0;
    net.joined = false;
    if (!shared()) { setMode('local'); return; }
    if (navigator.onLine === false) { setMode('offline'); return; }
    setMode('connecting');
    openStream();
    if (announce) toast(`함께 방 ${share.room} 에 연결하고 있어요`);
  }

  function openStream() {
    closeStream();
    if (!shared()) { setMode('local'); return; }
    if (typeof EventSource !== 'function') { startPolling(); return; }
    let es;
    try {
      es = new EventSource(roomUrl());
    } catch (e) {
      startPolling();
      return;
    }
    net.es = es;
    net.lastEvent = Date.now();

    es.addEventListener('open', () => {
      if (net.es !== es) return;
      net.lastEvent = Date.now();
      net.restarts = 0;
      net.fails = 0;
      if (net.mode !== 'live') setMode('live');
      startWatchdog();
    });
    const onData = (kind) => (ev) => {
      if (net.es !== es) return;
      net.lastEvent = Date.now();
      onStream(kind, ev.data);
    };
    es.addEventListener('put', onData('put'));
    es.addEventListener('patch', onData('patch'));
    es.addEventListener('keep-alive', () => { if (net.es === es) net.lastEvent = Date.now(); });

    es.onerror = () => {
      if (net.es !== es) return;
      net.lastEvent = 0;
      if (es.readyState === 2) {
        es.close();
        net.es = null;
        net.restarts += 1;
        if (net.restarts >= 2) { startPolling(); return; }
        setMode('connecting');
        setTimeout(() => { if (shared() && navigator.onLine !== false) openStream(); }, 1500);
      } else {
        setMode('connecting');
      }
    };
  }

  function closeStream() {
    if (net.es) {
      try { net.es.close(); } catch (e) { /* 무시 */ }
      net.es = null;
    }
    if (net.watchTimer) { clearInterval(net.watchTimer); net.watchTimer = null; }
  }

  function startWatchdog() {
    if (net.watchTimer) clearInterval(net.watchTimer);
    net.watchTimer = setInterval(() => {
      if (net.mode !== 'live') return;
      if (navigator.onLine === false) { setMode('offline'); return; }
      if (!net.lastEvent) return;
      if (Date.now() - net.lastEvent > STREAM_IDLE_MS) {
        net.lastEvent = Date.now();
        openStream();
      }
    }, 15000);
  }

  function startPolling() {
    closeStream();
    if (!shared()) { setMode('local'); return; }
    if (net.pollTimer) return;
    setMode('polling');
    const tick = () => {
      fbGet(roomUrl()).then((data) => {
        net.fails = 0;
        applyMirror(data);
        if (net.mode !== 'polling') setMode('polling');
      }).catch(() => {
        net.fails += 1;
        if (navigator.onLine === false) setMode('offline');
        else if (net.fails >= 3) setMode('error');
      });
    };
    tick();
    net.pollTimer = setInterval(tick, POLL_MS);
  }
  function stopPolling() {
    if (net.pollTimer) { clearInterval(net.pollTimer); net.pollTimer = null; }
  }

  function applyMirror(data) {
    net.mirror = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
    reconcile();
  }

  function onStream(kind, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    if (!msg || typeof msg.path !== 'string') return;
    const segs = msg.path.split('/').filter(Boolean);
    if (!segs.length) {
      net.mirror = (kind === 'put' && msg.data && typeof msg.data === 'object' && !Array.isArray(msg.data)) ? msg.data : {};
    } else {
      if (!net.mirror || typeof net.mirror !== 'object') net.mirror = {};
      let node = net.mirror;
      for (let i = 0; i < segs.length - 1; i += 1) {
        if (!node[segs[i]] || typeof node[segs[i]] !== 'object') node[segs[i]] = {};
        node = node[segs[i]];
      }
      const last = segs[segs.length - 1];
      if (kind === 'patch' && msg.data && typeof msg.data === 'object' && node[last] && typeof node[last] === 'object') {
        const merged = Object.assign({}, node[last], msg.data);
        Object.keys(merged).forEach((k) => { if (merged[k] === null) delete merged[k]; });
        node[last] = merged;
      } else if (msg.data === null || msg.data === undefined) {
        delete node[last];
      } else {
        node[last] = msg.data;
      }
    }
    if (net.mode !== 'live') setMode('live');
    reconcile();
  }

  /* ── 병합 ── */
  function serverReadBy(id) {
    const rec = net.mirror && net.mirror.records ? net.mirror.records[id] : null;
    return rec && typeof rec === 'object' ? normReadBy(rec.readBy) : {};
  }

  function meetingOut(m) {
    return {
      date: m.date, title: m.title, category: m.category, author: m.author,
      people: m.people, memo: m.memo, decisions: m.decisions,
      tasks: (m.tasks || []).map((t) => ({ id: t.id, text: t.text, who: t.who, due: t.due || '', done: !!t.done })),
      // 통째로 덮어쓰므로 읽음 표시는 ‘아는 만큼의 합집합’을 함께 실어 보낸다.
      readBy: unionReadBy(m.readBy, serverReadBy(m.id)),
      createdAt: m.createdAt, updatedAt: m.updatedAt,
    };
  }

  function mergeReadBy(id, raw) {
    const m = state.meetings.find((x) => x.id === id);
    if (!m) return false;
    const src = normReadBy(raw);
    let changed = false;
    Object.keys(src).forEach((k) => {
      if (src[k] > (m.readBy[k] || 0)) { m.readBy[k] = src[k]; changed = true; }
    });
    return changed;
  }

  function localMap() {
    const map = new Map();
    state.meetings.forEach((m) => map.set(m.id, { stamp: Number(m.updatedAt) || 0, value: m }));
    Object.keys(state.tomb).forEach((id) => {
      if (id.charAt(0) === 'n') return; // 메모장 메모는 scratchpad 에 따로 저장해요
      map.set(id, { stamp: Number(state.tomb[id]) || 0, value: { deleted: true } });
    });
    return map;
  }

  function remoteMap(obj) {
    const map = new Map();
    if (!obj || typeof obj !== 'object') return map;
    Object.keys(obj).forEach((id) => {
      const v = obj[id];
      if (!v || typeof v !== 'object') return;
      if (v.deleted) { map.set(id, { stamp: Number(v.updatedAt) || 0, value: { deleted: true } }); return; }
      const m = normMeeting(Object.assign({ id }, v));
      if (!m) return;
      map.set(id, { stamp: Number(v.updatedAt) || m.updatedAt || 0, value: m });
    });
    return map;
  }

  function applyRemote(id, v) {
    const i = state.meetings.findIndex((m) => m.id === id);
    if (v.deleted) {
      if (i >= 0) state.meetings.splice(i, 1);
      state.tomb[id] = Math.max(state.tomb[id] || 0, Number(v.updatedAt) || 0);
      if (ui.meetingId === id) closeMeetSheet();
      return;
    }
    const m = normMeeting(Object.assign({}, v, { id }));
    if (!m) return;
    // 읽음 표시는 줄어들지 않는 값 — 받은 내용에 적게 들어 있어도 기존에 알던 것을 지우지 않는다.
    if (i >= 0) m.readBy = unionReadBy(m.readBy, state.meetings[i].readBy);
    if (i >= 0) state.meetings[i] = m; else state.meetings.push(m);
    if (state.tomb[id]) delete state.tomb[id];
    if (ui.meetingId === id) fillMeetingForm(false);
  }

  function reconcile() {
    if (!net.mirror || typeof net.mirror !== 'object') return;
    const rem = remoteMap(net.mirror.records);
    const loc = localMap();
    const push = [];
    let changed = false;
    let received = 0;

    rem.forEach((r, id) => {
      const l = loc.get(id);
      if (!l || r.stamp > l.stamp) {
        applyRemote(id, r.value);
        changed = true;
        received += 1;
      } else if (l.stamp > r.stamp) {
        push.push(id);
      }
      // 읽음 표시는 내용과 다른 축 — 서버에 찍힌 읽은 시각도 항상 합쳐 둡니다.
      if (!r.value.deleted && mergeReadBy(id, r.value.readBy)) changed = true;
    });
    loc.forEach((l, id) => { if (!rem.has(id)) push.push(id); });

    // 다른 기기 저장에 내 읽음 기록이 덮였으면 다시 올려 스스로 되돌립니다.
    rem.forEach((r, id) => {
      if (r.value.deleted) return;
      const l = loc.get(id);
      if (!l || l.value.deleted) return;
      const rr = r.value.readBy || {};
      const lr = l.value.readBy || {};
      if (Object.keys(lr).some((k) => (lr[k] || 0) > (rr[k] || 0))) net.readDirty.add(id);
    });
    if (net.readDirty.size) saveReadDirty();

    if (changed) {
      sortMeetings();
      save();
      renderHome();
      if (ui.meetingId) renderReadBar();
    }
    if (push.length) {
      push.forEach((id) => net.dirty.add(id));
      saveDirty();
      flush();
    }

    if (!net.joined) {
      net.joined = true;
      if (rem.size === 0 && push.length) toast(`내 회의록 ${push.length}편을 함께 방에 올렸어요`);
      else if (push.length) toast(`함께 방 기록과 합쳐서 ${state.meetings.length}편이 됐어요`);
      else if (received) toast(`함께 방 회의록 ${received}편을 받았어요`);
    } else if (received && !anySheetOpen()) {
      // 다른 사람이 새로 적은 게 있으면 조용히 목록만 갱신
    }
    flush();
    flushReads();
    reconcileNotes();
  }

  /* ── 메모장 병합 ── */
  function noteOut(n) {
    return {
      text: n.text, author: n.author, createdAt: n.createdAt, updatedAt: n.updatedAt,
      movedTo: n.movedTo
        ? { meetingId: n.movedTo.meetingId, meetingTitle: n.movedTo.meetingTitle, at: n.movedTo.at }
        : null,
    };
  }

  function applyRemoteNote(id, v) {
    const i = state.notes.findIndex((n) => n.id === id);
    if (v.deleted) {
      if (i >= 0) state.notes.splice(i, 1);
      state.tomb[id] = Math.max(state.tomb[id] || 0, Number(v.updatedAt) || 0);
      ui.padSelected.delete(id);
      if (ui.padEditId === id) ui.padEditId = null;
      return;
    }
    const n = normNote(Object.assign({}, v, { id }));
    if (!n) return;
    if (i >= 0) {
      if (ui.padEditId === n.id) return;
      state.notes[i] = n;
    } else {
      state.notes.push(n);
    }
    if (state.tomb[id]) delete state.tomb[id];
  }

  function reconcileNotes() {
    if (!net.mirror || typeof net.mirror !== 'object') return;
    const obj = net.mirror.scratchpad;
    const rem = new Map();
    if (obj && typeof obj === 'object') {
      Object.keys(obj).forEach((id) => {
        const v = obj[id];
        if (!v || typeof v !== 'object') return;
        if (v.deleted) { rem.set(id, { stamp: Number(v.updatedAt) || 0, value: { deleted: true } }); return; }
        const n = normNote(Object.assign({ id }, v));
        if (!n) return;
        rem.set(id, { stamp: Number(v.updatedAt) || n.updatedAt || 0, value: n });
      });
    }

    const loc = new Map();
    state.notes.forEach((n) => loc.set(n.id, { stamp: Number(n.updatedAt) || 0, value: n }));
    Object.keys(state.tomb).forEach((id) => {
      if (id.charAt(0) !== 'n') return;
      loc.set(id, { stamp: Number(state.tomb[id]) || 0, value: { deleted: true } });
    });

    const push = [];
    let changed = false;
    rem.forEach((r, id) => {
      const l = loc.get(id);
      if (!l || r.stamp > l.stamp) {
        applyRemoteNote(id, r.value);
        changed = true;
      } else if (l.stamp > r.stamp) {
        push.push(id);
      }
    });
    loc.forEach((l, id) => { if (!rem.has(id)) push.push(id); });

    if (changed) {
      save();
      renderPadEntry();
      if (!$('padSheet').hidden) renderPad();
    }
    if (push.length) {
      push.forEach((id) => net.noteDirty.add(id));
      saveNoteDirty();
      flushNotes();
    }
  }

  function markNoteDirty(id) {
    if (!roomReady()) return;
    net.noteDirty.add(id);
    saveNoteDirty();
    clearTimeout(noteFlushTimer);
    noteFlushTimer = setTimeout(flushNotes, 400);
  }

  function flushNotes() {
    if (net.noteFlushing) return;
    if (!shared() || !net.joined) return;
    if (navigator.onLine === false) { setMode('offline'); return; }
    if (net.noteDirty.size === 0) return;

    net.noteFlushing = true;
    const ids = Array.from(net.noteDirty);
    const step = (k) => {
      if (k >= ids.length) {
        net.noteFlushing = false;
        if (net.noteDirty.size) setTimeout(flushNotes, 700);
        return;
      }
      const id = ids[k];
      let body = null;
      const n = state.notes.find((x) => x.id === id);
      if (n) body = noteOut(n);
      else if (state.tomb[id]) body = { deleted: true, updatedAt: state.tomb[id] };
      else { net.noteDirty.delete(id); saveNoteDirty(); step(k + 1); return; }

      fbRequest('PUT', noteUrl(id), body).then(() => {
        net.noteDirty.delete(id);
        saveNoteDirty();
        step(k + 1);
      }).catch(() => {
        net.noteFlushing = false;
        if (navigator.onLine === false) setMode('offline');
      });
    };
    step(0);
  }

  function markDirty(id) {
    if (!roomReady()) return;
    net.dirty.add(id);
    saveDirty();
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 400);
  }

  function flush() {
    if (net.flushing) return;
    if (!shared() || !net.joined) return;
    if (navigator.onLine === false) { setMode('offline'); return; }
    if (net.dirty.size === 0) return;

    net.flushing = true;
    const ids = Array.from(net.dirty);
    const step = (k) => {
      if (k >= ids.length) {
        net.flushing = false;
        if (net.dirty.size) setTimeout(flush, 700);
        return;
      }
      const id = ids[k];
      let body = null;
      const m = state.meetings.find((x) => x.id === id);
      if (m) body = meetingOut(m);
      else if (state.tomb[id]) body = { deleted: true, updatedAt: state.tomb[id] };
      else { net.dirty.delete(id); saveDirty(); step(k + 1); return; }

      fbRequest('PUT', recordUrl(id), body).then(() => {
        net.dirty.delete(id);
        saveDirty();
        step(k + 1);
      }).catch(() => {
        net.flushing = false;
        if (navigator.onLine === false) setMode('offline');
      });
    };
    step(0);
  }

  /* ── 읽음 표시만 따로 올리기 (records/{id}/readBy) ── */
  function markReadDirty(id) {
    if (!roomReady()) return;
    net.readDirty.add(id);
    saveReadDirty();
    clearTimeout(readFlushTimer);
    readFlushTimer = setTimeout(flushReads, 320);
  }

  function flushReads() {
    if (net.readFlushing) return;
    if (!shared() || !net.joined) return;
    if (navigator.onLine === false) { setMode('offline'); return; }
    if (net.readDirty.size === 0) return;

    net.readFlushing = true;
    const ids = Array.from(net.readDirty);
    const step = (k) => {
      if (k >= ids.length) {
        net.readFlushing = false;
        if (net.readDirty.size) setTimeout(flushReads, 700);
        return;
      }
      const id = ids[k];
      const m = state.meetings.find((x) => x.id === id);
      if (!m || !Object.keys(normReadBy(m.readBy)).length) {
        net.readDirty.delete(id);
        saveReadDirty();
        step(k + 1);
        return;
      }
      const body = unionReadBy(m.readBy, serverReadBy(id));
      fbRequest('PUT', readUrl(id), body).then(() => {
        net.readDirty.delete(id);
        saveReadDirty();
        step(k + 1);
      }).catch(() => {
        net.readFlushing = false;
        if (navigator.onLine === false) setMode('offline');
      });
    };
    step(0);
  }

  function pruneTombstones() {
    if (!shared()) return;
    const now = Date.now();
    Object.keys(state.tomb).forEach((id) => {
      if (now - state.tomb[id] < TOMB_KEEP_MS) return;
      delete state.tomb[id];
      const isNote = id.charAt(0) === 'n';
      if (net.mirror && net.mirror.records) delete net.mirror.records[id];
      if (isNote && net.mirror && net.mirror.scratchpad) delete net.mirror.scratchpad[id];
      fbRequest('DELETE', isNote ? noteUrl(id) : recordUrl(id)).catch(() => { /* 다음 기회에 */ });
    });
    save();
  }

  function joinRoom(code, announce) {
    const room = normRoom(code);
    if (!roomValid(room)) { toast('방 코드는 2~12자로 정해 주세요'); return; }
    share.room = room;
    persistShare();
    connectShare({ announce: announce !== false });
  }

  function makeRoom() {
    const code = randomRoom();
    share.room = code;
    persistShare();
    connectShare({ announce: false });
    renderShare();
    toast(`방 ${code} 를 만들었어요 · 초대 링크를 보내세요`);
  }

  function leaveShare() {
    if (!window.confirm('함께 공유를 끌까요?\n이 기기의 회의록은 그대로 남아요.')) return;
    share.room = '';
    persistShare();
    closeStream();
    stopPolling();
    net.mirror = null;
    net.dirty.clear();
    net.noteDirty.clear();
    saveDirty();
    saveNoteDirty();
    setMode('local');
    closeSheet($('shareSheet'));
    toast('함께 공유를 껐어요 · 이 기기에만 저장해요');
  }

  async function copyInvite() {
    if (!roomReady()) return;
    const text = `📝 LCS LAB 회의록 · 우리 방 「${share.room}」\n아래 링크를 열면 바로 연결돼요.\n${inviteLink()}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch (e2) { ok = false; }
    }
    if (ok) toast('초대 링크를 복사했어요 · 카톡에 붙여넣으세요');
    else toast(`링크: ${inviteLink()}`, 7000);
  }

  /* ───────── 백업 ───────── */
  function exportJson() {
    const data = {
      app: 'lcs-minutes', version: 1,
      exportedAt: new Date().toISOString(),
      room: share.room || '',
      meetings: state.meetings,
    };
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `LCS_LAB_회의록_${todayKey()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('백업 파일을 만들었어요');
    } catch (e) {
      toast('백업 파일을 만들지 못했어요');
    }
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      let data;
      try { data = JSON.parse(String(reader.result || '')); } catch (e) { toast('JSON 파일을 읽지 못했어요'); return; }
      const rows = Array.isArray(data) ? data : (data && Array.isArray(data.meetings) ? data.meetings : null);
      if (!rows) { toast('회의록 백업 파일이 아니에요'); return; }
      let added = 0;
      let updated = 0;
      rows.forEach((row) => {
        const m = normMeeting(row);
        if (!m) return;
        const i = state.meetings.findIndex((x) => x.id === m.id);
        if (i < 0) {
          if (state.tomb[m.id] && state.tomb[m.id] >= m.updatedAt) return;
          state.meetings.push(m);
          added += 1;
        } else if (m.updatedAt > state.meetings[i].updatedAt) {
          state.meetings[i] = m;
          updated += 1;
        }
      });
      save();
      sortMeetings();
      renderHome();
      if (roomReady()) state.meetings.forEach((m) => markDirty(m.id));
      toast(added || updated ? `회의록 ${added}편 추가 · ${updated}편 갱신했어요` : '새로 불러올 회의록이 없었어요');
    };
    reader.onerror = () => toast('파일을 읽지 못했어요');
    reader.readAsText(file);
  }

  /* ───────── 이벤트 ───────── */
  function bindHome() {
    $('fabNew').addEventListener('click', () => createMeeting());
    $('padEntry').addEventListener('click', openPad);
    $('ovTasks').addEventListener('click', openTasksSheet);
    $('tsAll').addEventListener('click', openTasksSheet);
    $('ovMeetings').addEventListener('click', () => {
      ui.filter = 'all'; ui.q = ''; $('searchInput').value = ''; $('searchClear').hidden = true;
      renderHome();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $('sharePill').addEventListener('click', () => { renderShare(); openSheet($('shareSheet')); });
    $('shareBannerBtn').addEventListener('click', () => { renderShare(); openSheet($('shareSheet')); });
    $('meMini').addEventListener('click', () => { renderMePick(); openSheet($('meSheet')); });
    $('meBanner').addEventListener('click', (e) => {
      const b = e.target.closest('[data-me]');
      if (b) meSet(b.dataset.me);
    });
    $('settingsBtn').addEventListener('click', () => { renderShare(); openSheet($('settingsSheet')); });

    $('searchInput').addEventListener('input', (e) => {
      ui.q = e.target.value;
      $('searchClear').hidden = !ui.q;
      renderList();
    });
    $('searchClear').addEventListener('click', () => {
      ui.q = '';
      $('searchInput').value = '';
      $('searchClear').hidden = true;
      renderList();
      $('searchInput').focus();
    });

    $('catChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      ui.filter = b.dataset.cat;
      renderCatChips();
      renderList();
    });

    $('listWrap').addEventListener('click', (e) => {
      if (e.target.closest('#emptyNew')) { createMeeting(); return; }
      const card = e.target.closest('[data-open]');
      if (card) openMeeting(card.dataset.open);
    });

    $('todoStrip').addEventListener('click', (e) => {
      if (e.target.closest('#tsMore')) { openTasksSheet(); return; }
      const check = e.target.closest('[data-act="toggle"]');
      if (check) {
        const row = check.closest('[data-meet]');
        const r = toggleTask(row.dataset.meet, row.dataset.task);
        renderHome();
        if (r) toast(r.t.done ? '완료했어요 ✓' : '다시 할 일로 뒀어요');
      }
    });
  }

  function bindMeetSheet() {
    $('meetClose').addEventListener('click', closeMeetSheet);
    $('meetSheet').addEventListener('click', (e) => { if (e.target === $('meetSheet')) closeMeetSheet(); });
    $('meetDelete').addEventListener('click', deleteMeeting);
    $('copyKakao').addEventListener('click', copySummary);

    $('mTitle').addEventListener('input', (e) => {
      const m = currentMeeting(); if (!m) return;
      m.title = e.target.value.slice(0, 160);
      e.target.classList.toggle('untitled', !m.title);
      touch(m);
    });
    $('mDate').addEventListener('change', (e) => {
      const m = currentMeeting(); if (!m) return;
      if (!isDateKey(e.target.value)) return;
      m.date = e.target.value;
      $('mDateText').textContent = fmtCardDate(m.date);
      $('mDateLabel').textContent = fmtLong(m.date);
      touch(m);
    });
    $('mMemo').addEventListener('input', (e) => {
      const m = currentMeeting(); if (!m) return;
      m.memo = e.target.value.slice(0, 12000);
      autoSize(e.target, 118);
      renderMemoLinks();
      touch(m);
    });
    $('mDecisions').addEventListener('input', (e) => {
      const m = currentMeeting(); if (!m) return;
      m.decisions = e.target.value.slice(0, 6000);
      autoSize(e.target, 74);
      touch(m);
    });

    $('mCatChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-mcat]'); if (!b) return;
      const m = currentMeeting(); if (!m) return;
      m.category = b.dataset.mcat;
      try { localStorage.setItem(LAST_CAT_KEY, m.category); } catch (err) { /* 무시 */ }
      renderPickerChips();
      touch(m);
    });
    $('mAuthorChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-author]'); if (!b) return;
      const m = currentMeeting(); if (!m) return;
      m.author = b.dataset.author;
      renderPickerChips();
      touch(m);
    });
    $('mPeopleChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-people]'); if (!b) return;
      const m = currentMeeting(); if (!m) return;
      const key = b.dataset.people;
      if (m.people.includes(key)) {
        if (m.people.length === 1) { toast('참여자는 한 명 이상이어야 해요'); return; }
        m.people = m.people.filter((p) => p !== key);
      } else {
        m.people = m.people.concat(key);
      }
      renderPickerChips();
      touch(m);
    });

    $('addTask').addEventListener('click', () => {
      const m = currentMeeting(); if (!m) return;
      m.tasks.push({ id: newId('t'), text: '', who: m.author === 'both' ? 'both' : m.author, due: '', done: false });
      touch(m);
      renderTasks(true);
      updateTaskCount();
      const rows = $('mTasks').querySelectorAll('.task-text');
      if (rows.length) rows[rows.length - 1].focus();
    });

    $('mTasks').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const row = btn.closest('.task');
      if (!row) return;
      const m = currentMeeting(); if (!m) return;
      const t = m.tasks.find((x) => x.id === row.dataset.id);
      if (!t) return;
      const act = btn.dataset.act;
      if (act === 'toggle') {
        t.done = !t.done;
        row.classList.toggle('is-done', t.done);
        btn.setAttribute('aria-pressed', t.done ? 'true' : 'false');
        updateTaskCount();
        touch(m);
      } else if (act === 'who') {
        t.who = nextWho(t.who);
        btn.textContent = whoShort(t.who);
        btn.className = `task-who who-${t.who}`;
        touch(m);
      } else if (act === 'del') {
        m.tasks = m.tasks.filter((x) => x.id !== t.id);
        touch(m);
        renderTasks(true);
        updateTaskCount();
      }
    });
    $('mTasks').addEventListener('input', (e) => {
      const el = e.target;
      const row = el.closest('.task');
      if (!row) return;
      const m = currentMeeting(); if (!m) return;
      const t = m.tasks.find((x) => x.id === row.dataset.id);
      if (!t) return;
      if (el.dataset.act === 'text') {
        t.text = el.value.slice(0, 300);
      } else if (el.dataset.act === 'due') {
        t.due = isDateKey(el.value) ? el.value : '';
        const chip = el.closest('.due-chip');
        if (chip) {
          chip.classList.toggle('set', !!t.due);
          const label = chip.querySelector('.due-text');
          if (label) label.textContent = t.due ? fmtShort(t.due) : '기한';
        }
      }
      touch(m);
    });
  }

  function bindPadSheet() {
    $('padClose').addEventListener('click', () => closeSheet($('padSheet')));
    $('padSheet').addEventListener('click', (e) => { if (e.target === $('padSheet')) closeSheet($('padSheet')); });
    $('padAdd').addEventListener('click', () => { addNote(); });
    $('padInput').addEventListener('input', (e) => autoSize(e.target, 76));
    $('padInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addNote(); }
    });
    $('padAuthorChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-padauthor]');
      if (!b) return;
      ui.padAuthor = b.dataset.padauthor;
      try { localStorage.setItem(PAD_AUTHOR_KEY, ui.padAuthor); } catch (err) { /* 무시 */ }
      renderPad();
    });
    $('padTabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-padtab]');
      if (!b) return;
      ui.padTab = b.dataset.padtab === 'moved' ? 'moved' : 'open';
      ui.padEditId = null;
      ui.padSelected.clear();
      renderPad();
    });
    $('padMoveSelected').addEventListener('click', () => openMoveSheet(null));
    $('padList').addEventListener('click', (e) => {
      const el = e.target.closest('button');
      if (!el) return;
      if (el.dataset.pick) {
        const id = el.dataset.pick;
        if (ui.padSelected.has(id)) ui.padSelected.delete(id); else ui.padSelected.add(id);
        renderPad();
        return;
      }
      if (el.dataset.noteEdit) { ui.padEditId = el.dataset.noteEdit; renderPad(); return; }
      if (el.dataset.editSave) { saveNoteEdit(el.dataset.editSave); return; }
      if (el.dataset.editCancel) { ui.padEditId = null; renderPad(); return; }
      if (el.dataset.noteDel) { deleteNote(el.dataset.noteDel); return; }
      if (el.dataset.noteRestore) { restoreNote(el.dataset.noteRestore); return; }
      if (el.dataset.noteMove) { openPadSheetMove(el.dataset.noteMove); }
    });
  }

  function openPadSheetMove(id) {
    ui.padSelected.clear();
    ui.padSelected.add(id);
    openMoveSheet([id]);
  }

  function bindMoveSheet() {
    $('moveClose').addEventListener('click', () => closeSheet($('moveSheet')));
    $('moveSheet').addEventListener('click', (e) => { if (e.target === $('moveSheet')) closeSheet($('moveSheet')); });
    $('moveNew').addEventListener('click', moveToNewMeeting);
    $('moveList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-move-to]');
      if (b) moveNotesTo(b.dataset.moveTo);
    });
  }

  function bindTasksSheet() {
    $('tasksClose').addEventListener('click', () => closeSheet($('tasksSheet')));
    $('tasksSheet').addEventListener('click', (e) => { if (e.target === $('tasksSheet')) closeSheet($('tasksSheet')); });
    $('taskWhoChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-twho]'); if (!b) return;
      ui.taskWho = b.dataset.twho;
      renderTasksSheet();
    });
    $('doneToggle').addEventListener('click', () => {
      ui.doneOpen = !ui.doneOpen;
      renderTasksSheet();
    });
    $('tasksSheet').addEventListener('click', (e) => {
      const check = e.target.closest('[data-act="toggle"]');
      if (check) {
        const row = check.closest('[data-meet]');
        const r = toggleTask(row.dataset.meet, row.dataset.task);
        renderTasksSheet();
        renderHome();
        if (r) toast(r.t.done ? '완료했어요 ✓' : '다시 할 일로 뒀어요');
        return;
      }
      const link = e.target.closest('[data-open]');
      if (link) {
        closeSheet($('tasksSheet'));
        setTimeout(() => openMeeting(link.dataset.open), 180);
      }
    });
  }

  function bindShareSheet() {
    $('shareClose').addEventListener('click', () => closeSheet($('shareSheet')));
    $('shareSheet').addEventListener('click', (e) => { if (e.target === $('shareSheet')) closeSheet($('shareSheet')); });
    $('roomNew').addEventListener('click', makeRoom);
    $('roomJoin').addEventListener('click', () => {
      const code = normRoom($('roomInput').value);
      if (!roomValid(code)) { toast('방 코드는 2~12자로 정해 주세요'); $('roomInput').focus(); return; }
      joinRoom(code, true);
      toast(`방 ${code} 로 연결하고 있어요`);
    });
    $('roomInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('roomJoin').click(); });
    $('changeRoom').addEventListener('click', () => {
      $('joinWrap').hidden = false;
      $('changeRoom').hidden = true;
      $('roomInput').value = '';
      $('roomInput').focus();
    });
    $('copyInvite').addEventListener('click', copyInvite);
    $('leaveShare').addEventListener('click', leaveShare);
  }

  function bindSettings() {
    $('settingsClose').addEventListener('click', () => closeSheet($('settingsSheet')));
    $('settingsSheet').addEventListener('click', (e) => { if (e.target === $('settingsSheet')) closeSheet($('settingsSheet')); });
    $('settingsShare').addEventListener('click', () => {
      closeSheet($('settingsSheet'));
      setTimeout(() => { renderShare(); openSheet($('shareSheet')); }, 180);
    });
    $('settingsPad').addEventListener('click', () => {
      closeSheet($('settingsSheet'));
      setTimeout(openPad, 180);
    });
    $('exportBtn').addEventListener('click', exportJson);
    $('importBtn').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) importJson(f);
      e.target.value = '';
    });
  }

  function bindMeSheet() {
    $('meClose').addEventListener('click', () => closeSheet($('meSheet')));
    $('meSheet').addEventListener('click', (e) => { if (e.target === $('meSheet')) closeSheet($('meSheet')); });
    $('mePick').addEventListener('click', (e) => {
      const b = e.target.closest('[data-me]');
      if (!b) return;
      meSet(b.dataset.me);
      closeSheet($('meSheet'));
    });
  }

  function bindCopySheet() {
    $('copyClose').addEventListener('click', () => closeSheet($('copySheet')));
    $('copySheet').addEventListener('click', (e) => { if (e.target === $('copySheet')) closeSheet($('copySheet')); });
    $('copyAgain').addEventListener('click', () => {
      const ta = $('copyArea');
      ta.focus();
      ta.select();
      try { document.execCommand('copy'); toast('복사했어요'); } catch (e) { toast('길게 눌러 복사해 주세요'); }
    });
  }

  function bindGlobal() {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = Array.from(document.querySelectorAll('.sheet-backdrop:not([hidden])')).pop();
      if (open) {
        if (open.id === 'meetSheet') closeMeetSheet(); else closeSheet(open);
      }
    });
    window.addEventListener('online', () => {
      if (!shared()) return;
      connectShare({ announce: false });
      toast('다시 연결하고 있어요');
    });
    window.addEventListener('offline', () => {
      if (!shared()) return;
      setMode('offline');
    });
    window.addEventListener('beforeunload', save);
  }

  /* ───────── 시작 ───────── */
  function init() {
    load();
    loadShare();
    sortMeetings();

    $('todayLine').textContent = fmtLong(todayKey());
    $('aboutNote').textContent = `두 디렉터가 함께 쓰는 회의록 · v1.3 · ${state.meetings.length ? `회의록 ${state.meetings.length}편` : '시작해 보세요'}`;

    loadPadAuthor();
    renderMe();
    bindHome();
    bindMeetSheet();
    bindPadSheet();
    bindMoveSheet();
    bindTasksSheet();
    bindShareSheet();
    bindSettings();
    bindMeSheet();
    bindCopySheet();
    bindGlobal();

    renderHome();
    renderShare();

    if (shared()) {
      connectShare({ announce: share.linked });
      if (share.linked) {
        share.linked = false;
        setTimeout(() => toast(`함께 방 ${share.room} 에 연결했어요`), 900);
      }
    }
    pruneTombstones();

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* 오프라인 캐시는 없어도 동작 */ });
    }

    document.documentElement.dataset.ready = '1';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // 디버그·검증용 (테스트에서만 읽음)
  window.__lcs = {
    get state() { return state; },
    get me() { return state.me; },
    setMe: meSet,
    markReadNow,
    renderHome,
    renderReadBar,
    summaryText,
    share,
    net,
  };
})();
