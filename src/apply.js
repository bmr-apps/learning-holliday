// 별무리 러닝 홀리데이 — 지원서 페이지
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './style.css';
import { applyAppInfo } from './app-info.js';
import { supabase, FN_URL } from './supabase.js';
import { $, $$, won, recruitOpen, RECRUIT_END } from './common.js';

applyAppInfo(' · 지원서');

const form = $('#apply-form');
const doneBox = $('#done');
const errorBox = $('#form-error');
const submitBtn = $('#submit-btn');

if (form) {
  // 모집 기간이 아니면 지원서 대신 안내를 보여 줍니다 (12/1 00:00 이전, 12/31 이후)
  if (!recruitOpen()) {
    form.hidden = true;
    const closed = $('#apply-closed');
    if (closed) {
      closed.hidden = false;
      const lead = $('#apply-lead');
      if (lead) lead.textContent = '지원서는 모집 기간에만 작성·제출할 수 있습니다.';
      if (Date.now() >= RECRUIT_END.getTime()) {
        const title = $('#apply-closed-title');
        if (title) title.textContent = '이번 모집이 마감되었습니다';
        const msg = $('#apply-closed-msg');
        if (msg) msg.innerHTML = '모집 기간(2026. 12. 1 ~ 12. 31)이 끝났습니다. 다음 소식은 조은길 <a href="tel:+821045174164">010-4517-4164</a>로 문의해 주세요.';
        const chip = $('.ac-chip', closed);
        if (chip) chip.textContent = '모집 마감';
      }
    }
  }

  const birth = form.elements.birth_date;
  if (birth) {
    const t = new Date();
    const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    birth.max = iso;
    birth.min = '1940-01-01';
  }

  /* 13번(졸업 기수) · 14번(소속 지역·간사님)은 지원 구분에 따라 한 칸만 보이고 필수입니다. */
  const gradField = $('#field-grad');
  const orgField = $('#field-organizer');
  const gradInput = form.elements.grad_class;
  const orgInput = form.elements.organizer_region;

  const setCond = (field, input, on) => {
    if (!field || !input) return;
    field.hidden = !on;
    input.disabled = !on;
    input.required = on;
    if (!on) input.value = '';
  };

  const syncConditional = () => {
    const cat = form.elements.category ? form.elements.category.value : '';
    setCond(gradField, gradInput, cat === '별무리 고등학교 졸업생');
    setCond(orgField, orgInput, cat === '교사 선교회 예비 교사');
  };
  $$('input[name="category"]', form).forEach((r) => r.addEventListener('change', syncConditional));
  syncConditional();

  /* 9번 희망 파트 — 여러 개 고를 수 있고, 하나 이상은 꼭 골라야 합니다. */
  const partField = $('#field-part');
  const partInputs = $$('input[name="part"]', form);
  const chosenParts = () => partInputs.filter((i) => i.checked).map((i) => i.value);
  const markParts = (bad) => {
    if (partField) partField.classList.toggle('invalid', bad);
  };
  partInputs.forEach((i) => i.addEventListener('change', () => markParts(false)));

  const showError = (msg) => {
    if (!errorBox) return;
    errorBox.textContent = msg;
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (errorBox) errorBox.hidden = true;

    if (!recruitOpen()) {
      showError('모집 기간(2026. 12. 1 ~ 12. 31)에만 지원할 수 있습니다.');
      return;
    }

    // 간단한 스팸 차단: 숨긴 칸이 채워지면 제출하지 않습니다
    if (won(form.elements.website?.value)) {
      showError('제출을 완료하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
      return;
    }

    const parts = chosenParts();
    if (!parts.length) {
      markParts(true);
      showError('인턴쉽 모집 분야를 하나 이상 골라 주세요. 여러 개를 함께 고르셔도 됩니다.');
      partInputs[0]?.focus();
      return;
    }

    if (!form.checkValidity()) {
      form.reportValidity();
      showError('필수 항목을 확인해 주세요. 빨간색으로 표시된 칸을 채우면 제출할 수 있습니다.');
      return;
    }

    const fd = new FormData(form);
    const get = (k) => won(fd.get(k) ?? '');
    const experiences = fd.getAll('experience').map((v) => won(String(v))).filter(Boolean);
    const cat = get('category');
    const payload = {
      name: get('name'),
      gender: get('gender'),
      birth_date: get('birth_date'),
      phone: get('phone'),
      email: get('email'),
      address: get('address'),
      category: cat,
      housing: get('housing'),
      part: parts.join(','),
      parts,
      education: get('education'),
      current_work: get('current_work'),
      church: get('church'),
      grad_class: cat === '별무리 고등학교 졸업생' ? get('grad_class') : '',
      organizer_region: cat === '교사 선교회 예비 교사' ? get('organizer_region') : '',
      experiences,
      q_work_exp: get('q_work_exp'),
      q_work_give: get('q_work_give'),
      q_work_hope: get('q_work_hope'),
      q_learn_exp: get('q_learn_exp'),
      q_learn_goal: get('q_learn_goal'),
      q_learn_path: get('q_learn_path'),
      q_community: get('q_community'),
      q_faith: get('q_faith'),
      agree_privacy: fd.get('agree_privacy') === 'on',
      newsletter: fd.get('newsletter') === 'on',
      message_extra: get('message_extra'),
    };

    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = '제출하는 중…'; }
    try {
      const { data, error } = await supabase.rpc('submit_application', { p: payload });
      if (error) throw new Error(error.message || '접수하지 못했습니다.');
      let mailSent = false;
      if (data?.receipt_no && payload.email) {
        try {
          const mr = await fetch(`${FN_URL}/receipt-mail`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ receipt_no: data.receipt_no, email: payload.email }),
          });
          mailSent = mr.ok;
        } catch {
          // 메일 발송 실패가 접수 완료를 막지는 않습니다
        }
      }
      showDone(payload, data || {}, mailSent);
    } catch (err) {
      const msg = String(err?.message || '');
      // 서버(접수 함수)가 보낸 안내는 그대로 보여 줍니다
      const guided = ['모집 기간', '개인정보', '문항', '꼭 적어', '골라', '몰리고', '성별', '학사관', '생년월일', '파트', '기수', '간사'];
      let friendly = '접수하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
      if (guided.some((k) => msg.includes(k))) friendly = msg;
      else if (msg.includes('Failed to fetch') || msg.includes('fetch')) friendly = '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
      showError(friendly + ' 계속 문제가 있으면 조은길 010-4517-4164로 연락 주세요.');
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = '지원서 제출하기'; }
    }
  });
}

function showDone(payload, result, mailSent = false) {
  if (!doneBox) return;
  const no = result.receipt_no || '접수 완료';
  $('#receipt-no').textContent = no;
  const when = result.created_at ? new Date(result.created_at) : new Date();
  $('#receipt-when').textContent = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long', timeStyle: 'short' }).format(when);
  $('#done-name').textContent = payload.name;
  $('#done-category').textContent = payload.category;
  $('#done-part').textContent = (payload.parts || []).join(' · ') || payload.part || '—';
  const mailNote = $('#done-mail-note');
  if (mailNote) {
    if (mailSent && payload.email) {
      mailNote.textContent = `입력하신 이메일(${payload.email})로 접수 완료 안내 메일을 보냈습니다.`;
      mailNote.hidden = false;
    } else {
      mailNote.hidden = true;
    }
  }
  form.hidden = true;
  doneBox.hidden = false;
  doneBox.scrollIntoView({ block: 'start', behavior: 'smooth' });
  document.title = `${no} 접수 완료 · 별무리 러닝 홀리데이`;
  history.replaceState(null, '', '#done');
}

$('#print-receipt')?.addEventListener('click', () => window.print());
