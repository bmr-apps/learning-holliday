// 화면 두 쪽(홈 · 지원서)과 관리자 화면이 함께 쓰는 작은 도우미들.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const won = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/* ---------------- 모집 기간 ---------------- */
export const RECRUIT_START = new Date('2026-12-01T00:00:00+09:00');
export const RECRUIT_END = new Date('2027-01-01T00:00:00+09:00');
export const recruitOpen = () => {
  const t = Date.now();
  return t >= RECRUIT_START.getTime() && t < RECRUIT_END.getTime();
};

/* ---------------- 값 읽기 ---------------- */
// 배열 · JSON 문자열 그대로 읽기 (체크리스트처럼 쉼표가 값 안에 들어갈 수 있는 것)
export function listOfArray(v) {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'string' && v.trim()) {
    const t = v.trim();
    if (t.startsWith('[')) {
      try { const a = JSON.parse(t); if (Array.isArray(a)) return a.map(String).filter(Boolean); } catch { /* 글자 그대로 */ }
    }
    return [t];
  }
  return [];
}

// 희망 파트 — 새 접수는 parts 배열, 옛 접수는 part ('생태,문화' 처럼 이어진 값일 수 있음)
export function partsOf(row) {
  const arr = listOfArray(row?.parts);
  if (arr.length) return arr.flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
  if (typeof row?.part === 'string') return row.part.split(',').map((s) => s.trim()).filter(Boolean);
  const one = listOfArray(row?.part);
  return one.flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter(Boolean);
}

export const partsText = (row, sep = ' · ') => partsOf(row).join(sep);
