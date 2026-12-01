-- 접수 번호를 순차 일련번호(LH-2027-0001) 대신 순서가 드러나지 않는 랜덤 코드(LH27-XXXX)로 발급합니다.
-- 기존 접수 내역은 그대로 유지됩니다.

create or replace function learning_holliday.next_random_receipt_no() returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_chars text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_code  text;
  v_i     int;
  v_try   int := 0;
begin
  loop
    v_try := v_try + 1;
    v_code := 'LH27-';
    for v_i in 1..4 loop
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    if not exists (
      select 1 from learning_holliday.applications where receipt_no = v_code
    ) then
      return v_code;
    end if;
    if v_try >= 30 then
      -- 혹시 30번 안에 겹치면 6자리로 확장해 충돌을 피합니다
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1)
                       || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
      return v_code;
    end if;
  end loop;
end $$;

alter table learning_holliday.applications
  alter column receipt_no set default learning_holliday.next_random_receipt_no();
