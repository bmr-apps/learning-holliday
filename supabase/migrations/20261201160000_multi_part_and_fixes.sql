-- 러닝 홀리데이 수정 2건 (2026-12-01)
--  1) 희망 파트를 여러 개 고를 수 있게 합니다.
--     · 새 칸 parts(jsonb)에 고른 파트 배열을 그대로 저장하고, 옛 칸 part 에는 '생태,문화' 처럼 쉼표로 이어 저장합니다.
--     · submit_application() 은 parts 배열과 part 문자열(쉼표로 이은 값) 둘 다 받습니다. 하나도 없으면 접수하지 않습니다.
--  2) 지원 구분에 따라 졸업 기수 / 소속 지역·간사님 중 한 칸만 필수로 받습니다.
--     · 별무리 고등학교 졸업생  → 졸업 기수 필수, 소속 지역·간사님은 저장하지 않음(null)
--     · 교사 선교회 예비 교사   → 소속 지역·간사님 필수, 졸업 기수는 저장하지 않음(null)
--  · 이미 적용된 마이그레이션 파일은 고치지 않고, 이 파일 하나로 처리합니다.
--  · 기존 접수(옛 양식 포함)의 part 값은 한 글자도 지우지 않습니다.

-- 1) 새 칸 — 고른 파트 배열
alter table learning_holliday.applications
  add column if not exists parts jsonb;

comment on column learning_holliday.applications.parts is
  '9번 희망 파트 — 고른 파트 이름의 JSON 배열 (예: ["생태","연구"]). 옛 접수는 비어 있고 part 를 씁니다.';

-- 이미 parts 없이 들어온 접수(있다면)는 part 값으로 채워 둡니다 (값이 있는 행만).
update learning_holliday.applications
   set parts = to_jsonb(array[btrim(part)])
 where parts is null
   and part is not null
   and btrim(part) <> '';

-- 2) 희망 파트 검사 제약 — 이제 '생태,문화' 처럼 이어진 값도 통과해야 합니다.
--    (제약 이름이 환경마다 다를 수 있어 part 에 걸린 검사 제약을 찾아 모두 지운 뒤 새로 겁니다.)
do $$
declare
  c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'learning_holliday.applications'::regclass
       and contype = 'c'
       and conname like '%part%'
  loop
    execute format('alter table learning_holliday.applications drop constraint %I', c.conname);
  end loop;
end $$;

alter table learning_holliday.applications
  add constraint applications_parts_check check (
    part is null or part ~ '^(생태|문화|연구|무관)(,\s*(생태|문화|연구|무관))*$'
  );

-- 3) 접수 함수 — 희망 파트 복수 선택 · 지원 구분별 필수 칸
create or replace function learning_holliday.submit_application(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name       text := btrim(coalesce(p->>'name', ''));
  v_gender     text := btrim(coalesce(p->>'gender', ''));
  v_phone      text := btrim(coalesce(p->>'phone', ''));
  v_email      text := lower(btrim(coalesce(p->>'email', '')));
  v_category   text := btrim(coalesce(p->>'category', ''));
  v_housing    text := btrim(coalesce(p->>'housing', ''));
  v_birth      date;
  v_experiences jsonb := '[]'::jsonb;
  v_parts      jsonb := '[]'::jsonb;
  v_part_text  text;
  v_raw        text[];
  v_one        text;
  v_grad       text;
  v_org        text;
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

  -- 희망 파트: parts 배열(새 화면) 또는 part 문자열(옛 화면·직접 호출) 둘 다 받습니다.
  if jsonb_typeof(p->'parts') = 'array' then
    select array_agg(t) into v_raw from jsonb_array_elements_text(p->'parts') as e(t);
  end if;
  if v_raw is null and jsonb_typeof(p->'part') = 'string' then
    v_raw := string_to_array(p->>'part', ',');
  end if;
  if v_raw is not null then
    foreach v_one in array v_raw loop
      v_one := btrim(coalesce(v_one, ''));
      if v_one in ('생태', '문화', '연구') and not v_parts ? v_one then
        v_parts := v_parts || to_jsonb(v_one);
      end if;
    end loop;
  end if;
  if jsonb_array_length(v_parts) = 0 then
    raise exception '희망 파트를 하나 이상 골라 주세요.' using errcode = 'P0001';
  end if;
  select string_agg(x, ',') into v_part_text from jsonb_array_elements_text(v_parts) as t(x);

  -- 지원 구분에 따라 한 칸만 받습니다 (화면에서도 해당 칸만 보이고 필수입니다).
  if v_category = '별무리 고등학교 졸업생' then
    v_grad := btrim(coalesce(p->>'grad_class', ''));
    if v_grad = '' then
      raise exception '졸업 기수를 꼭 적어 주세요.' using errcode = 'P0001';
    end if;
    v_org := null;
  else
    v_org := btrim(coalesce(p->>'organizer_region', ''));
    if v_org = '' then
      raise exception '소속 지역과 담당 간사님 성함을 꼭 적어 주세요.' using errcode = 'P0001';
    end if;
    v_grad := null;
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
    category, part, parts, education, current_work, church, grad_class, organizer_region,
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
    v_part_text,
    v_parts,
    nullif(left(btrim(coalesce(p->>'education', '')), 500), ''),
    nullif(left(btrim(coalesce(p->>'current_work', '')), 500), ''),
    nullif(left(btrim(coalesce(p->>'church', '')), 200), ''),
    nullif(left(v_grad, 100), ''),
    nullif(left(v_org, 200), ''),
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

-- 4) 확인 — 기존 접수의 파트 값이 그대로인지 (지우지 않았는지) 로그로 남깁니다.
do $$
declare
  v_count int;
  v_multi int;
begin
  select count(*), count(*) filter (where parts is not null and jsonb_array_length(parts) > 1)
    into v_count, v_multi
    from learning_holliday.applications;
  raise notice '접수 %건 · 파트 2개 이상 %건 (기존 값은 그대로 두었습니다)', v_count, v_multi;
end $$;
