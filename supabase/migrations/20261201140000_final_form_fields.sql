-- 최종 확정 지원서(2027, 1~26문항) 반영.
--  · 이미 적용된 20261125130000 / 134000 / 150000 / 153000 파일은 고치지 않고, 이 파일 하나로 칸과 접수 함수를 바꿉니다.
--  · 기존 접수(예: LH-2027-0001, 옛 양식)는 한 글자도 지우지 않습니다. 쓰지 않는 옛 칸은 값만 그대로 두고 '필수'만 풉니다.
--  · 새로 받는 값: 성별, 학사관 거주 희망, 지금 하고 있는 일, 출석 교회, 졸업 기수, 소속 지역·간사님,
--    '해 본 적이 있는 것' 체크 16개(experiences, JSON 배열), 서술형 8문항(q_work_exp … q_faith).

-- 1) 새 칸 (없을 때만 더합니다 — 여러 번 돌려도 안전)
alter table learning_holliday.applications
  add column if not exists gender           text,
  add column if not exists housing          text,
  add column if not exists current_work     text,
  add column if not exists church           text,
  add column if not exists grad_class       text,
  add column if not exists organizer_region text,
  add column if not exists experiences      jsonb,
  add column if not exists q_work_exp       text,
  add column if not exists q_work_give      text,
  add column if not exists q_work_hope      text,
  add column if not exists q_learn_exp      text,
  add column if not exists q_learn_goal     text,
  add column if not exists q_learn_path     text,
  add column if not exists q_community      text,
  add column if not exists q_faith          text;

-- 2) 옛 서술형 세 문항은 새 양식에서 묻지 않습니다. 값은 그대로 두고 필수만 풉니다.
alter table learning_holliday.applications
  alter column q_self   drop not null,
  alter column q_motive drop not null,
  alter column q_plan   drop not null;

-- 3) 보기 이름이 바뀌었습니다. 옛 값(테스트 접수 포함)이 그대로 남도록 목록을 넓힙니다.
--    (제약 이름이 환경마다 다를 수 있어, 이 네 칸에 걸린 검사 제약을 찾아 모두 지운 뒤 다시 겁니다.)
do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'learning_holliday.applications'::regclass
       and contype = 'c'
       and (conname like '%category%' or conname like '%part%'
            or conname like '%gender%' or conname like '%housing%')
  loop
    execute format('alter table learning_holliday.applications drop constraint %I', c.conname);
  end loop;
end $$;

alter table learning_holliday.applications
  add constraint applications_category_check check (
    category in ('별무리 졸업생', '교사선교회 예비 교사', '기타',
                 '별무리 고등학교 졸업생', '교사 선교회 예비 교사')
  );

alter table learning_holliday.applications
  add constraint applications_part_check check (part in ('생태', '문화', '연구', '무관'));

alter table learning_holliday.applications
  add constraint applications_gender_check check (gender is null or gender in ('남', '여'));

alter table learning_holliday.applications
  add constraint applications_housing_check check (
    housing is null or housing in ('희망함', '희망하지 않음')
  );

comment on column learning_holliday.applications.experiences is
  '15번 해 본 적이 있는 것 — 체크한 항목 이름의 JSON 배열';
comment on column learning_holliday.applications.gender is '2번 성별 (남/여)';
comment on column learning_holliday.applications.housing is '8번 학사관 거주 희망 (희망함/희망하지 않음, 희망함은 월 5만원 관리비)';
comment on column learning_holliday.applications.grad_class is '13번 별무리 고등학교 졸업 기수 (졸업생 해당 시)';
comment on column learning_holliday.applications.organizer_region is '14번 소속 지역 및 담당 간사님 성함 (예비 교사 해당 시)';
comment on column learning_holliday.applications.q_work_exp is '16번 일 · 경험';
comment on column learning_holliday.applications.q_work_give is '17번 일 · 기여';
comment on column learning_holliday.applications.q_work_hope is '18번 일 · 기대';
comment on column learning_holliday.applications.q_learn_exp is '19번 배움 · 경험';
comment on column learning_holliday.applications.q_learn_goal is '20번 배움 · 학업';
comment on column learning_holliday.applications.q_learn_path is '21번 배움 · 진로';
comment on column learning_holliday.applications.q_community is '22번 공동체 · 경험';
comment on column learning_holliday.applications.q_faith is '23번 신앙 · 기대';

-- 4) 접수 함수 — 새 1~26문항을 받습니다. (모집 기간 2026-12-01 ~ 2026-12-31 한국 시간은 그대로)
create or replace function learning_holliday.submit_application(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name       text := btrim(coalesce(p->>'name', ''));
  v_gender     text := btrim(coalesce(p->>'gender', ''));
  v_phone      text := btrim(coalesce(p->>'phone', ''));
  v_email      text := lower(btrim(coalesce(p->>'email', '')));
  v_category   text := btrim(coalesce(p->>'category', ''));
  v_housing    text := btrim(coalesce(p->>'housing', ''));
  v_part       text := btrim(coalesce(p->>'part', ''));
  v_birth      date;
  v_experiences jsonb := '[]'::jsonb;
  v_missing    text;
  v_recent     int;
  v_receipt    text;
  v_created    timestamptz;
begin
  -- 모집 기간 (한국 시간 2026-12-01 00:00 ~ 2027-01-01 00:00)
  if now() < timestamptz '2026-12-01 00:00:00+09'
     or now() >= timestamptz '2027-01-01 00:00:00+09' then
    raise exception '모집 기간(2026. 12. 1 ~ 12. 31)에만 지원할 수 있습니다.' using errcode = 'P0001';
  end if;

  if coalesce((p->>'agree_privacy')::boolean, false) is not true then
    raise exception '개인정보 수집·이용에 동의해야 지원할 수 있습니다.' using errcode = 'P0001';
  end if;

  if v_name = '' or v_phone = '' or v_email = '' then
    raise exception '이름, 연락처, 이메일은 꼭 적어 주세요.' using errcode = 'P0001';
  end if;

  if v_gender not in ('남', '여') then
    raise exception '성별을 골라 주세요.' using errcode = 'P0001';
  end if;

  if btrim(coalesce(p->>'birth_date', '')) = '' then
    raise exception '생년월일을 꼭 적어 주세요.' using errcode = 'P0001';
  end if;
  begin
    v_birth := (p->>'birth_date')::date;
  exception when others then
    raise exception '생년월일을 꼭 적어 주세요.' using errcode = 'P0001';
  end;

  if v_category not in ('별무리 고등학교 졸업생', '교사 선교회 예비 교사') then
    raise exception '지원 구분을 골라 주세요.' using errcode = 'P0001';
  end if;
  if v_housing not in ('희망함', '희망하지 않음') then
    raise exception '학사관 거주 희망 여부를 골라 주세요.' using errcode = 'P0001';
  end if;
  if v_part not in ('생태', '문화', '연구') then
    raise exception '희망 파트를 골라 주세요.' using errcode = 'P0001';
  end if;

  -- 서술형 8문항 (16~23번) — 비어 있는 문항이 있으면 알려 줍니다.
  select string_agg(v.n, ', ' order by v.n)
    into v_missing
    from (values ('16', 'q_work_exp'),  ('17', 'q_work_give'), ('18', 'q_work_hope'),
                 ('19', 'q_learn_exp'), ('20', 'q_learn_goal'), ('21', 'q_learn_path'),
                 ('22', 'q_community'), ('23', 'q_faith')) as v(n, k)
   where btrim(coalesce(p ->> v.k, '')) = '';
  if v_missing is not null then
    raise exception '서술형 문항을 모두 적어 주세요. (비어 있는 문항: %번)', v_missing using errcode = 'P0001';
  end if;

  -- 15번 체크리스트 — 배열이면 글자만 20개까지 남깁니다.
  if jsonb_typeof(p->'experiences') = 'array' then
    select coalesce(jsonb_agg(x.t), '[]'::jsonb)
      into v_experiences
      from (select left(btrim(value), 120) as t
              from jsonb_array_elements_text(p->'experiences')
             where btrim(value) <> ''
             limit 20) as x;
  end if;

  -- 짧은 시간에 너무 많이 들어오면 잠시 막습니다
  select count(*) into v_recent
    from learning_holliday.applications
   where created_at > now() - interval '10 minutes';
  if v_recent >= 40 then
    raise exception '지금 접수가 잠시 몰리고 있습니다. 조금 뒤 다시 시도해 주세요.' using errcode = 'P0001';
  end if;

  insert into learning_holliday.applications (
    name, birth_date, phone, email, address, gender, housing,
    category, part, education, current_work, church, grad_class, organizer_region,
    experiences,
    q_work_exp, q_work_give, q_work_hope,
    q_learn_exp, q_learn_goal, q_learn_path,
    q_community, q_faith,
    agree_privacy, newsletter, message_extra
  ) values (
    left(v_name, 60),
    v_birth,
    left(v_phone, 30),
    left(v_email, 160),
    nullif(left(btrim(coalesce(p->>'address', '')), 200), ''),
    v_gender,
    v_housing,
    v_category,
    v_part,
    nullif(left(btrim(coalesce(p->>'education', '')), 500), ''),
    nullif(left(btrim(coalesce(p->>'current_work', '')), 500), ''),
    nullif(left(btrim(coalesce(p->>'church', '')), 200), ''),
    nullif(left(btrim(coalesce(p->>'grad_class', '')), 100), ''),
    nullif(left(btrim(coalesce(p->>'organizer_region', '')), 200), ''),
    v_experiences,
    left(btrim(p->>'q_work_exp'), 5000),
    left(btrim(p->>'q_work_give'), 5000),
    left(btrim(p->>'q_work_hope'), 5000),
    left(btrim(p->>'q_learn_exp'), 5000),
    left(btrim(p->>'q_learn_goal'), 5000),
    left(btrim(p->>'q_learn_path'), 5000),
    left(btrim(p->>'q_community'), 5000),
    left(btrim(p->>'q_faith'), 5000),
    true,
    coalesce((p->>'newsletter')::boolean, false),
    nullif(left(btrim(coalesce(p->>'message_extra', '')), 3000), '')
  )
  returning receipt_no, created_at into v_receipt, v_created;

  return jsonb_build_object('receipt_no', v_receipt, 'created_at', v_created);
end $$;

revoke all on function learning_holliday.submit_application(jsonb) from public;
grant execute on function learning_holliday.submit_application(jsonb) to anon, authenticated;

-- 5) 확인 — 옛 테스트 접수(LH-2027-0001)가 남아 있는지. 있으면 옛 칸 값이 그대로여야 합니다.
do $$
declare
  v_old record;
begin
  select name, category, part into v_old
    from learning_holliday.applications
   where receipt_no = 'LH-2027-0001';

  if found then
    raise notice '옛 접수 확인: % / % / %', v_old.name, v_old.category, v_old.part;
  else
    raise notice '옛 테스트 접수(LH-2027-0001) 없음 — 새 접수만 있는 상태입니다.';
  end if;
end $$;
