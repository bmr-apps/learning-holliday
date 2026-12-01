// 별무리 러닝 홀리데이 — 홍보 페이지 + 관리자 화면 (지원서는 apply.html)
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './style.css';
import { applyAppInfo } from './app-info.js';
import { supabase } from './supabase.js';
import { loginWithGoogle, logout, onUserChange, currentUser } from './auth.js';
import { session } from './store.js';
import {
  $, $$, esc, won, recruitOpen, RECRUIT_START,
  listOfArray, partsOf, partsText,
} from './common.js';

applyAppInfo(' · 일하고, 배우고, 함께 사는 시간');

/* ---------------- 모집 상태 표시 ---------------- */
(function recruitState() {
  const el = $('#recruit-state');
  if (!el) return;
  const now = new Date();
  if (recruitOpen()) {
    el.textContent = '모집 중 · 2026.12.1 ~ 12.31';
    el.classList.add('on');
  } else if (now < RECRUIT_START) {
    const days = Math.ceil((RECRUIT_START - now) / 86400000);
    el.textContent = `모집 시작 D-${days}`;
  } else {
    el.textContent = '모집 기간 종료';
  }
})();

/* ---------------- 관리자 ---------------- */
const adminView = $('#admin-view');
const adminBody = $('#admin-body');
const ADMIN_HASH = '#admin';
let adminState = { user: null, manager: false, loading: false, rows: [], filter: '전체', q: '', openedId: null, loaded: false };

function openAdmin() {
  if (!adminView) return;
  adminView.hidden = false;
  $('#main').hidden = true;
  document.body.classList.add('admin-open');
  if (location.hash !== ADMIN_HASH) history.replaceState(null, '', ADMIN_HASH);
  window.scrollTo({ top: 0 });
  renderAdmin();
}

function closeAdmin() {
  if (!adminView) return;
  adminView.hidden = true;
  $('#main').hidden = false;
  document.body.classList.remove('admin-open');
  closeDetail();
  if (location.hash === ADMIN_HASH) history.replaceState(null, '', location.pathname + location.search);
  window.scrollTo({ top: 0 });
}

$$('[data-open="admin"]').forEach((b) => b.addEventListener('click', () => { session.set('admin-intent', true); openAdmin(); }));
$$('[data-close="admin"]').forEach((b) => b.addEventListener('click', () => { session.remove('admin-intent'); closeAdmin(); }));

if (location.hash === ADMIN_HASH) openAdmin();
window.addEventListener('hashchange', () => {
  if (location.hash === ADMIN_HASH) openAdmin();
});

async function renderAdmin() {
  if (!adminBody) return;
  if (adminState.loading) {
    adminBody.innerHTML = '<p class="admin-meta">확인하는 중…</p>';
    return;
  }

  let user = adminState.user;
  if (!user) {
    try { user = await currentUser(); } catch { user = null; }
    adminState.user = user;
  }

  if (!user) {
    adminBody.innerHTML = `
      <div class="login-card">
        <h2>관리자 로그인</h2>
        <p>지원서 열람과 심사는 허브(BMR APPS) 계정으로 로그인한 담당자만 할 수 있습니다. 구글 계정으로 로그인해 주세요.</p>
        <button type="button" class="btn primary" id="admin-login">구글로 로그인</button>
        <p class="admin-note">지원자는 로그인 없이 지원서를 낼 수 있습니다. 이 화면은 담당자용입니다.</p>
      </div>`;
    $('#admin-login')?.addEventListener('click', () => { session.set('admin-intent', true); loginWithGoogle(); });
    return;
  }

  if (!adminState.checkedManager) {
    adminState.loading = true;
    adminBody.innerHTML = '<p class="admin-meta">권한을 확인하는 중…</p>';
    const { data, error } = await supabase.rpc('am_i_manager');
    adminState.loading = false;
    adminState.checkedManager = true;
    if (error) {
      adminBody.innerHTML = `<div class="login-card"><h2>권한을 확인하지 못했습니다</h2>
        <p>${esc(error.message || '잠시 뒤 다시 시도해 주세요.')}</p>
        <button type="button" class="btn" id="admin-retry">다시 시도</button></div>`;
      $('#admin-retry')?.addEventListener('click', () => { adminState.checkedManager = false; renderAdmin(); });
      return;
    }
    adminState.manager = data === true;
  }

  if (!adminState.manager) {
    adminBody.innerHTML = `
      <div class="login-card">
        <h2>관리자 권한이 없습니다</h2>
        <p><b>${esc(user.email || '')}</b> 계정으로 로그인되어 있습니다. 이 계정은 지원서를 볼 수 있는 관리자 명단에 없습니다.</p>
        <p class="admin-note">담당자 계정으로 다시 로그인하거나, 관리자 명단에 이 메일을 추가해 달라고 요청하세요.</p>
        <div class="detail-actions">
          <button type="button" class="btn" id="admin-logout">로그아웃</button>
          <button type="button" class="btn primary" id="admin-relogin">다른 계정으로 로그인</button>
        </div>
      </div>`;
    $('#admin-logout')?.addEventListener('click', adminLogout);
    $('#admin-relogin')?.addEventListener('click', async () => { await logout(); session.set('admin-intent', true); loginWithGoogle(); });
    return;
  }

  if (!adminState.loaded) {
    await loadApplications();
    return;
  }

  drawAdminList();
}

async function loadApplications() {
  if (!adminBody) return;
  adminState.loading = true;
  adminBody.innerHTML = '<p class="admin-meta">지원서를 불러오는 중…</p>';
  const { data, error } = await supabase.from('applications')
    .select('*')
    .order('created_at', { ascending: false });
  adminState.loading = false;
  if (error) {
    adminState.loaded = false;
    adminBody.innerHTML = `<div class="login-card"><h2>지원서를 불러오지 못했습니다</h2>
      <p>${esc(error.message || '')}</p>
      <button type="button" class="btn" id="admin-retry">다시 시도</button></div>`;
    $('#admin-retry')?.addEventListener('click', () => renderAdmin());
    return;
  }
  adminState.rows = data || [];
  adminState.loaded = true;
  drawAdminList();
}

function filteredRows() {
  const q = adminState.q.toLowerCase();
  return adminState.rows.filter((r) => {
    if (adminState.filter !== '전체' && r.status !== adminState.filter) return false;
    if (!q) return true;
    return [r.receipt_no, r.name, r.phone, r.email, r.category, partsText(r)].join(' ').toLowerCase().includes(q);
  });
}

function drawAdminList() {
  if (!adminBody) return;
  const rows = filteredRows();
  const statuses = ['전체', '접수완료', '서류검토', '인터뷰', '합격', '보류'];
  const count = (s) => (s === '전체' ? adminState.rows.length : adminState.rows.filter((r) => r.status === s).length);
  const fmt = (v) => (v ? new Intl.DateTimeFormat('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(v)) : '—');

  const table = rows.length ? `
    <div class="table-wrap">
      <table class="apps">
        <thead><tr><th>접수번호</th><th>이름</th><th>지원 구분</th><th>인턴쉽 모집 분야</th><th>연락처</th><th>접수</th><th>상태</th></tr></thead>
        <tbody>
          ${rows.map((r) => `<tr data-id="${esc(r.id)}">
            <td>${esc(r.receipt_no)}</td>
            <td class="name">${esc(r.name)}</td>
            <td>${esc(r.category)}</td>
            <td>${esc(partsText(r, ', '))}</td>
            <td>${esc(r.phone)}</td>
            <td>${esc(fmt(r.created_at))}</td>
            <td><span class="pill s-${esc(r.status)}">${esc(r.status)}</span></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>` : '<div class="table-wrap"><p class="empty">조건에 맞는 지원서가 없습니다.</p></div>';

  adminBody.innerHTML = `
    <div class="admin-bar">
      <div class="filters" role="group" aria-label="상태로 거르기">
        ${statuses.map((s) => `<button type="button" class="filter ${adminState.filter === s ? 'on' : ''}" data-filter="${esc(s)}">${esc(s)} <span class="n">${count(s)}</span></button>`).join('')}
      </div>
      <div class="grow"></div>
      <form class="search-box" id="admin-search" role="search">
        <input type="text" name="q" value="${esc(adminState.q)}" placeholder="이름 · 연락처 · 접수번호" aria-label="지원자 검색">
        <button type="submit" class="btn tiny">검색</button>
      </form>
      <button type="button" class="btn tiny" id="admin-csv">CSV 내려받기</button>
      <button type="button" class="btn tiny ghost" id="admin-refresh">새로고침</button>
      <button type="button" class="btn tiny ghost" id="admin-logout">로그아웃</button>
    </div>
    <p class="admin-meta">${esc(adminState.user?.email || '')} · 전체 ${adminState.rows.length}건 · 지금 보기 ${rows.length}건</p>
    ${table}`;

  $$('.filter', adminBody).forEach((b) => b.addEventListener('click', () => { adminState.filter = b.dataset.filter; drawAdminList(); }));
  $$('tr[data-id]', adminBody).forEach((tr) => tr.addEventListener('click', () => openDetail(Number(tr.dataset.id))));
  $('#admin-search')?.addEventListener('submit', (e) => {
    e.preventDefault();
    adminState.q = won(new FormData(e.currentTarget).get('q') ?? '');
    drawAdminList();
  });
  $('#admin-csv')?.addEventListener('click', downloadCsv);
  $('#admin-refresh')?.addEventListener('click', () => { adminState.loaded = false; loadApplications(); });
  $('#admin-logout')?.addEventListener('click', adminLogout);
}

async function adminLogout() {
  await logout();
  session.remove('admin-intent');
  adminState = { user: null, manager: false, loading: false, rows: [], filter: '전체', q: '', openedId: null, loaded: false };
  renderAdmin();
}

/* ---------------- 지원서 확인 (문서형 · 인쇄) ---------------- */
function closeDetail() {
  document.body.classList.remove('detail-open');
  $('#detail-root')?.remove();
  document.removeEventListener('keydown', onDetailKey);
  adminState.openedId = null;
}

function openDetail(id) {
  const r = adminState.rows.find((x) => Number(x.id) === id);
  if (!r) return;
  closeDetail();
  adminState.openedId = id;

  const when = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(r.created_at));
  const p = (v) => (v && String(v).trim() ? esc(v) : '<span class="dim">—</span>');
  const opts = ['접수완료', '서류검토', '인터뷰', '합격', '보류'];
  const exp = listOfArray(r.experiences);
  const parts = partsOf(r);
  const housing = r.housing
    ? (r.housing === '희망함' ? '희망함 (월 5만원 관리비)' : r.housing)
    : (r.agree_live ? '숙식·공동체 동의함 (옛 양식)' : '');

  // 서술형 문항 — 값이 하나라도 있으면 그 묶음을 보여 줍니다
  const q = (n, title, v) => `<div class="doc-q"><p class="q">${esc(n)}. ${esc(title)}</p><div class="a">${p(v)}</div></div>`;
  const group = (num, title, items) => {
    const body = items.map(([n, t, v]) => q(n, t, v)).join('');
    return `<section class="doc-sec"><h3><span class="n">${num}</span> ${esc(title)}</h3>${body}</section>`;
  };
  const hasAny = (items) => items.some(([, , v]) => v && String(v).trim());

  const workItems = [['16', '인턴쉽 · 경험', r.q_work_exp], ['17', '인턴쉽 · 기여', r.q_work_give], ['18', '인턴쉽 · 기대', r.q_work_hope]];
  const learnItems = [['19', '배움 · 경험', r.q_learn_exp], ['20', '배움 · 학업', r.q_learn_goal], ['21', '배움 · 진로', r.q_learn_path]];
  const commItems = [['22', '공동체 · 경험', r.q_community], ['23', '신앙 · 기대', r.q_faith]];
  const oldItems = [['', '자기소개', r.q_self], ['', '지원한 이유', r.q_motive], ['', '이루고 싶은 것', r.q_plan],
    ['', '소속', r.affiliation], ['', '경력 · 활동', r.career], ['', '지원 경로', r.apply_route]];

  const root = document.createElement('div');
  root.id = 'detail-root';
  root.className = 'detail-root';
  root.innerHTML = `
    <div class="detail-backdrop" id="detail-backdrop"></div>
    <div class="detail doc" role="dialog" aria-modal="true" aria-label="${esc(r.name)} 지원서" tabindex="-1">

      <div class="doc-bar no-print">
        <div class="doc-bar-info">
          <b>${esc(r.name)}</b>
          <span>${esc(r.receipt_no)}</span>
        </div>
        <div class="doc-bar-actions">
          <button type="button" class="btn tiny primary" id="detail-print">🖨 인쇄하기</button>
          <button type="button" class="btn tiny ghost" id="detail-close">닫기</button>
        </div>
      </div>

      <article class="doc-sheet">
        <header class="doc-head">
          <p class="doc-kicker">별무리 교육연구소 · 청년 인턴쉽 과정 · 러닝 홀리데이 지원서</p>
          <h2>${esc(r.name)}</h2>
          <div class="doc-meta">
            <span class="doc-chip">접수번호 <b>${esc(r.receipt_no)}</b></span>
            <span class="doc-chip">접수 ${esc(when)}</span>
            <span class="pill s-${esc(r.status)}">${esc(r.status)}</span>
          </div>
        </header>

        <section class="doc-sec">
          <h3><span class="n">1</span> 기본 정보</h3>
          <dl class="doc-grid">
            <div><dt>성별</dt><dd>${p(r.gender)}</dd></div>
            <div><dt>생년월일</dt><dd>${p(r.birth_date)}</dd></div>
            <div><dt>연락처</dt><dd class="kv-links"><a href="tel:${esc(String(r.phone || '').replace(/[^0-9+]/g, ''))}">${esc(r.phone)}</a></dd></div>
            <div><dt>이메일</dt><dd class="kv-links"><a href="mailto:${esc(r.email)}">${esc(r.email)}</a></dd></div>
            <div><dt>지금 사는 곳</dt><dd>${p(r.address)}</dd></div>
            <div><dt>출석 교회</dt><dd>${p(r.church)}</dd></div>
            <div><dt>최종 학력·전공</dt><dd>${p(r.education)}</dd></div>
            <div><dt>지금 하는 일</dt><dd>${p(r.current_work)}</dd></div>
          </dl>
        </section>

        <section class="doc-sec">
          <h3><span class="n">2</span> 지원 구분 · 거주 · 인턴쉽 모집 분야</h3>
          <dl class="doc-grid">
            <div><dt>지원 구분</dt><dd><b>${p(r.category)}</b></dd></div>
            <div><dt>학사관 거주</dt><dd>${p(housing)}</dd></div>
            <div class="wide"><dt>인턴쉽 모집 분야</dt><dd>${parts.length
              ? `<span class="doc-part">${parts.map((x) => `<b>${esc(x)}</b>`).join('')}</span>${parts.length > 1 ? ' <span class="dim">(복수 선택)</span>' : ''}`
              : '<span class="dim">—</span>'}</dd></div>
            <div><dt>졸업 기수</dt><dd>${p(r.grad_class)}</dd></div>
            <div><dt>소속 지역·간사</dt><dd>${p(r.organizer_region)}</dd></div>
          </dl>
        </section>

        <section class="doc-sec">
          <h3><span class="n">15</span> 해 본 적이 있는 것</h3>
          ${exp.length
            ? `<ul class="doc-checks">${exp.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
            : '<p class="dim">—</p>'}
        </section>

        ${hasAny(workItems) ? group('일', '일 — 러닝 홀리데이에 대하여', workItems) : ''}
        ${hasAny(learnItems) ? group('배움', '배움 — 러닝 홀리데이에 대하여', learnItems) : ''}
        ${hasAny(commItems) ? group('공동체', '공동체 — 러닝 홀리데이에 대하여', commItems) : ''}

        <section class="doc-sec">
          <h3><span class="n">3</span> 동의 · 마무리</h3>
          <dl class="doc-grid">
            <div><dt>개인정보 동의</dt><dd>${r.agree_privacy ? '동의함' : '동의하지 않음'}</dd></div>
            <div><dt>소식 수신</dt><dd>${r.newsletter ? '받겠음' : '받지 않음'}</dd></div>
          </dl>
          ${q('26', '묻고 싶은 것 · 하고 싶은 말', r.message_extra)}
        </section>

        ${hasAny(oldItems) ? `<section class="doc-sec"><h3><span class="n">↺</span> 이전 양식 응답 (옛 접수)</h3>
          ${oldItems.filter(([, , v]) => v && String(v).trim()).map(([, t, v]) => q('', t, v)).join('')}</section>` : ''}

        <p class="doc-foot">별무리 교육연구소 · 청년 인턴쉽 과정 러닝 홀리데이 · ${esc(r.receipt_no)} · 인쇄일 ${new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long' }).format(new Date())}</p>
      </article>

      <section class="doc-judge no-print">
        <h3>심사 · 메모</h3>
        <div class="row">
          <select id="detail-status" aria-label="심사 상태">
            ${opts.map((s) => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <button type="button" class="btn tiny primary" id="detail-save">저장</button>
          <span class="saved" id="detail-saved" hidden>저장했습니다</span>
          <span class="grow"></span>
          <button type="button" class="btn tiny danger" id="detail-delete">지원서 지우기</button>
        </div>
        <label class="field full memo-field">
          <span>메모 (담당자만 봄 · 인쇄되지 않음)</span>
          <textarea id="detail-memo" maxlength="2000" placeholder="면담 일정, 확인 사항 등을 적어 두세요.">${esc(r.memo || '')}</textarea>
        </label>
      </section>
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add('detail-open');

  $('#detail-backdrop')?.addEventListener('click', closeDetail);
  $('#detail-close')?.addEventListener('click', closeDetail);
  $('#detail-print')?.addEventListener('click', () => window.print());
  $('#detail-save')?.addEventListener('click', () => saveDetail(r.id));
  $('#detail-delete')?.addEventListener('click', () => deleteDetail(r.id, r.name));
  $('.detail', root)?.focus?.();
  document.addEventListener('keydown', onDetailKey);
}

function onDetailKey(e) {
  if (e.key === 'Escape' && document.body.classList.contains('detail-open')) closeDetail();
}

async function saveDetail(id) {
  const status = $('#detail-status')?.value || '접수완료';
  const memo = $('#detail-memo')?.value || '';
  const btn = $('#detail-save');
  if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
  const { error } = await supabase.from('applications')
    .update({ status, memo, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (btn) { btn.disabled = false; btn.textContent = '저장'; }
  if (error) { alert(`저장하지 못했습니다: ${error.message}`); return; }
  const row = adminState.rows.find((x) => Number(x.id) === Number(id));
  if (row) { row.status = status; row.memo = memo; }
  const saved = $('#detail-saved');
  if (saved) { saved.hidden = false; setTimeout(() => { saved.hidden = true; }, 2000); }
  drawAdminList();
  if (adminState.openedId) openDetail(Number(id));
}

async function deleteDetail(id, name) {
  if (!confirm(`${name} 님의 지원서를 지울까요? 되돌릴 수 없습니다.`)) return;
  const { error } = await supabase.from('applications').delete().eq('id', id);
  if (error) { alert(`지우지 못했습니다: ${error.message}`); return; }
  adminState.rows = adminState.rows.filter((x) => Number(x.id) !== Number(id));
  closeDetail();
  drawAdminList();
}

/* ---------------- CSV ---------------- */
function downloadCsv() {
  const rows = filteredRows();
  const cols = [
    ['receipt_no', '접수번호'], ['name', '이름'], ['gender', '성별'], ['birth_date', '생년월일'],
    ['phone', '연락처'], ['email', '이메일'], ['address', '지금 사는 곳'],
    ['category', '지원 구분'], ['housing', '학사관 거주 희망'], ['part', '인턴쉽 모집 분야'],
    ['grad_class', '졸업 기수'], ['organizer_region', '소속 지역·간사님'],
    ['education', '최종 학력과 전공'], ['current_work', '지금 하고 있는 일'], ['church', '출석 교회'],
    ['experiences', '15. 해 본 적이 있는 것'],
    ['q_work_exp', '16. 인턴쉽·경험'], ['q_work_give', '17. 인턴쉽·기여'], ['q_work_hope', '18. 인턴쉽·기대'],
    ['q_learn_exp', '19. 배움·경험'], ['q_learn_goal', '20. 배움·학업'], ['q_learn_path', '21. 배움·진로'],
    ['q_community', '22. 공동체·경험'], ['q_faith', '23. 신앙·기대'],
    ['agree_privacy', '24. 개인정보 동의'], ['newsletter', '25. 소식 수신'],
    ['message_extra', '26. 묻고 싶은 것·하고 싶은 말'],
    ['status', '상태'], ['memo', '메모'], ['created_at', '접수 시각'],
    ['q_self', '(옛) 자기소개'], ['q_motive', '(옛) 지원 동기'], ['q_plan', '(옛) 이루고 싶은 것'],
    ['affiliation', '(옛) 소속'], ['career', '(옛) 경력'], ['apply_route', '(옛) 지원 경로'],
    ['agree_live', '(옛) 숙식·공동체 동의'],
  ];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.map((c) => cell(c[1])).join(',')];
  for (const r of rows) {
    lines.push(cols.map(([k]) => {
      if (k === 'agree_live' || k === 'agree_privacy' || k === 'newsletter') return cell(r[k] ? '예' : '아니오');
      if (k === 'experiences') return cell(listOfArray(r[k]).join(' / '));
      // 희망 파트 — 여러 개를 고른 접수도 한눈에 보이게 이어서 씁니다
      if (k === 'part') return cell(partsText(r, ', '));
      if (k === 'created_at') return cell(r[k] ? new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(r[k])) : '');
      return cell(r[k]);
    }).join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  a.href = url;
  a.download = `러닝홀리데이-지원자-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------------- 로그인 상태 ---------------- */
onUserChange(async (user) => {
  adminState.user = user;
  adminState.checkedManager = false;
  adminState.manager = false;
  if (session.get('admin-intent') && user) {
    if (adminView?.hidden) openAdmin();
    else renderAdmin();
  }
  if (!adminView?.hidden) {
    if (!adminState.loaded || user) renderAdmin();
  }
});
