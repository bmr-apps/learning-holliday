// learning-holliday-fn — 별무리 러닝 홀리데이 의 서버 함수 (시작 예시)
// 이 파일을 고쳐 main 에 올리면(push), 이 앱의 '서버 함수 자동 배포'가 켜져 있을 때 검사 뒤 자동으로 배포됩니다.
// 꺼져 있으면 허브 → 내 서비스 → 앱 정보 → 개발자 셀프서비스에서 켜 달라고 요청하세요 (관리자가 1클릭 승인).
// 비밀값(LEARNING_HOLLIDAY_…)은 같은 셀프서비스에서 직접 넣고, 로그도 그곳에서 봅니다.
//
// 이 예시가 보여 주는 것
//  1) 부른 사람 확인: 로그인한 사용자의 토큰이 있으면 Supabase Auth 로 확인 (없으면 손님)
//  2) 앱 전용 비밀값: LEARNING_HOLLIDAY_* 이름의 함수 비밀값만 씁니다 (예: LEARNING_HOLLIDAY_EXAMPLE_KEY)
//  3) 이 앱 스키마(learning_holliday) 조회: 함수 전용 DB 역할(learning_holliday_fn, 개발자 역할 learning_holliday_dev 의 권한을 물려받음)로 접속
//     → 다른 앱 스키마·허브 표에는 권한이 없고, 개발자가 자기 비밀번호를 바꿔도 함수는 그대로 동작합니다
//
// 주소: https://psupfmarnyxontorftio.supabase.co/functions/v1/learning-holliday-fn/<경로>
//   GET  /health            DB 연결 확인
//   GET  /hello             부른 사람(user)과 비밀값 설정 여부
//   GET  /documents?collection=notice   documents 표에서 최근 20개
//   POST /documents         (로그인 필요) { "collection": "notice", "data": { … } } 저장
import postgres from 'npm:postgres@3.4.5';
import { checkHubAuth, healthJson, sendHubMail, type HubUser } from './lib/hub.ts';

const FN = 'learning-holliday-fn';
const SCHEMA = 'learning_holliday';
const PREFIX = 'LEARNING_HOLLIDAY_'; // 이 앱이 쓸 수 있는 비밀값 이름 앞부분
const ORIGINS = ['https://apps.bmrschool.net', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173'];

const secret = (name: string) => Deno.env.get(PREFIX + name) ?? '';
const DB_URL = secret('DB_URL');
// 서버리스라 연결을 적게: 최대 2개, 20초 쉬면 닫음. 트랜잭션 풀러(6543)라 prepare 끔
const db = DB_URL ? postgres(DB_URL, { prepare: false, max: 2, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} }) : null;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600', Vary: 'Origin',
  };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

type User = HubUser | null;
/** Authorization: Bearer <허브 로그인 토큰> 이면 확인한다 (lib/hub.ts 의 checkHubAuth). 없거나 잘못된 토큰이면 손님(null). */
const getUser = (req: Request): Promise<User> => checkHubAuth(req);
const route = (req: Request) => {
  const p = new URL(req.url).pathname; const i = p.indexOf('/' + FN);
  return (i < 0 ? '/' : p.slice(i + FN.length + 1)).replace(/\/+$/, '') || '/';
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const o = req.headers.get('Origin');
  if (o && !ORIGINS.includes(o)) return json(req, 403, { error: '허용되지 않은 출처입니다.' });
  const path = route(req);
  try {
    if (path === '/health') {
      // 표준 모양(lib/hub.ts 의 healthJson): 허브 운영 현황이 이 응답을 읽어 앱 상태를 보여 줍니다
      if (!db) return json(req, 503, healthJson(false));
      try { await db`select 1`; } catch { return json(req, 503, healthJson(false)); }
      return json(req, 200, healthJson(true));
    }
    const user = await getUser(req);
    if (path === '/hello') {
      return json(req, 200, { app: SCHEMA, user, example_secret_set: Boolean(secret('EXAMPLE_KEY')), time: new Date().toISOString() });
    }
    if (!db) return json(req, 503, { error: '서버 설정이 아직 끝나지 않았습니다 (DB 연결 정보 없음).' });
    if (path === '/documents' && req.method === 'GET') {
      const c = new URL(req.url).searchParams.get('collection') ?? '';
      if (!c || c.length > 100) return json(req, 400, { error: 'collection 을 적어 주세요.' });
      // 함수는 표 주인 역할로 접속하므로 RLS 를 거치지 않는다 → 보여 줄 범위는 여기 코드에서 직접 정한다
      const rows = await db`select id, collection, data, owner, created_at from ${db(SCHEMA)}.documents
        where collection = ${c} order by created_at desc limit 20`;
      return json(req, 200, { documents: rows });
    }
    if (path === '/documents' && req.method === 'POST') {
      if (!user) return json(req, 401, { error: '로그인이 필요합니다.' });
      const t = await req.text();
      if (t.length > 16384) return json(req, 413, { error: '요청이 너무 큽니다.' });
      let b: { collection?: unknown; data?: unknown };
      try { b = JSON.parse(t); } catch { return json(req, 400, { error: 'JSON 형식이 아닙니다.' }); }
      if (typeof b.collection !== 'string' || !b.collection || b.collection.length > 100) return json(req, 400, { error: 'collection 형식이 올바르지 않습니다.' });
      if (typeof b.data !== 'object' || b.data === null || Array.isArray(b.data)) return json(req, 400, { error: 'data 는 JSON 객체여야 합니다.' });
      const [row] = await db`insert into ${db(SCHEMA)}.documents (collection, data, owner)
        values (${b.collection}, ${db.json(b.data as Record<string, never>)}, ${user.id}) returning id, collection, data, owner, created_at`;
      return json(req, 201, row);
    }
    if (path === '/receipt-mail' && req.method === 'POST') {
      const t = await req.text();
      if (t.length > 2048) return json(req, 413, { error: '요청이 너무 큽니다.' });
      let b: { receipt_no?: unknown; email?: unknown };
      try { b = JSON.parse(t); } catch { return json(req, 400, { error: 'JSON 형식이 아닙니다.' }); }
      const receiptNo = typeof b.receipt_no === 'string' ? b.receipt_no.trim() : '';
      const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      if (!receiptNo || !email || !email.includes('@')) {
        return json(req, 400, { error: '접수 번호와 이메일을 확인해 주세요.' });
      }
      const [row] = await db`
        select receipt_no, name, email, category, part, parts, created_at
        from ${db(SCHEMA)}.applications
        where receipt_no = ${receiptNo}
          and lower(trim(email)) = ${email}
          and created_at > now() - interval '10 minutes'
        limit 1
      `;
      if (!row) return json(req, 404, { error: '일치하는 최근 접수 내역을 찾지 못했습니다.' });
      const partsList = Array.isArray(row.parts) && row.parts.length
        ? row.parts.join(' · ')
        : String(row.part || '—');
      const when = new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        dateStyle: 'long',
        timeStyle: 'short',
      }).format(new Date(row.created_at));
      const text = [
        `${row.name} 님, 안녕하세요.`,
        '',
        '별무리 러닝 홀리데이 2027학년도 청년 인턴쉽 과정 지원서가 정상적으로 접수되었습니다.',
        '',
        `- 접수 번호: ${row.receipt_no}`,
        `- 이름: ${row.name}`,
        `- 지원 구분: ${row.category}`,
        `- 인턴쉽 모집 분야: ${partsList}`,
        `- 접수 일시: ${when}`,
        '',
        '서류 검토와 면담 일정은 정해지는 대로 개별 연락드리겠습니다.',
        '감사합니다.',
        '',
        '별무리 교육연구소 · 러닝 홀리데이',
        '문의: 조은길 (010-4517-4164)',
        '홈페이지: https://apps.bmrschool.net/learning-holliday/',
      ].join('\n');
      const html = `
        <div style="font-family:Apple SD Gothic Neo,Malgun Gothic,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:3px solid #111;border-radius:12px;background:#FAF9F5;color:#111;line-height:1.65;">
          <p style="margin:0 0 8px;font-size:12px;font-weight:800;color:#0D9488;">별무리 교육연구소 · Learning Holiday</p>
          <h2 style="margin:0 0 16px;font-size:22px;">지원서가 접수되었습니다</h2>
          <p style="margin:0 0 18px;"><b>${esc(row.name)}</b> 님, 지원해 주셔서 감사합니다.<br>아래 접수 내역을 확인해 주세요.</p>
          <div style="background:#FEF3C7;border:2px dashed #111;border-radius:10px;padding:14px 18px;text-align:center;margin-bottom:18px;">
            <div style="font-size:12px;font-weight:700;color:#6b6b66;">접수 번호</div>
            <div style="font-size:24px;font-weight:900;letter-spacing:0.02em;">${esc(row.receipt_no)}</div>
          </div>
          <table style="width:100%;border-collapse:collapse;background:#fff;border:2px solid #111;font-size:14px;">
            <tr><th style="text-align:left;padding:9px 12px;border-bottom:1.5px solid #111;background:#FAF9F5;width:104px;">이름</th><td style="padding:9px 12px;border-bottom:1.5px solid #111;">${esc(row.name)}</td></tr>
            <tr><th style="text-align:left;padding:9px 12px;border-bottom:1.5px solid #111;background:#FAF9F5;">지원 구분</th><td style="padding:9px 12px;border-bottom:1.5px solid #111;">${esc(row.category)}</td></tr>
            <tr><th style="text-align:left;padding:9px 12px;border-bottom:1.5px solid #111;background:#FAF9F5;">인턴쉽 모집 분야</th><td style="padding:9px 12px;border-bottom:1.5px solid #111;">${esc(partsList)}</td></tr>
            <tr><th style="text-align:left;padding:9px 12px;background:#FAF9F5;">접수 일시</th><td style="padding:9px 12px;">${esc(when)}</td></tr>
          </table>
          <p style="margin:18px 0 0;font-size:13.5px;color:#3a3a38;">서류 검토와 면담 일정은 정해지는 대로 개별 연락드리겠습니다.</p>
          <p style="margin:8px 0 0;font-size:12.5px;color:#6b6b66;">문의: 조은길 010-4517-4164 · <a href="https://apps.bmrschool.net/learning-holliday/" style="color:#111;">홈페이지 바로가기</a></p>
        </div>
      `;
      try {
        const mailRes = await sendHubMail({
          to: String(row.email).trim(),
          from_name: '별무리 러닝 홀리데이',
          subject: `[별무리 러닝 홀리데이] 지원서가 접수되었습니다 (${row.receipt_no})`,
          text,
          html,
        });
        return json(req, 200, { ok: true, id: mailRes.id });
      } catch (mailErr) {
        console.error(FN, 'receipt-mail failed:', (mailErr as Error)?.message ?? mailErr);
        return json(req, 502, { ok: false, error: '메일 발송에 실패했습니다.', detail: String((mailErr as Error)?.message ?? mailErr) });
      }
    }
    return json(req, 404, { error: '없는 경로입니다.' });
  } catch (e) {
    console.error(FN, (e as { code?: string })?.code ?? '', (e as Error)?.message ?? e);
    return json(req, 500, { error: '서버 오류가 났습니다.', code: (e as { code?: string })?.code });
  }
});
