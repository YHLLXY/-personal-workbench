-- 仅针对全新候选环境。默认无授权，用户在场审查后执行。
begin;
do $$ begin
  if to_regnamespace('wb_staging') is not null or exists (
    select from pg_proc where pronamespace='public'::regnamespace
    and proname in ('wb_create_task_batch','wb_task_batch_receipt')
  ) then raise exception 'legacy task RPCs must not coexist'; end if;
end $$;
create schema if not exists wb_batch;
revoke all on schema wb_batch from public, anon, authenticated;
create table if not exists wb_batch.calls(uid uuid not null, at_time timestamptz not null);
create or replace function wb_batch.now_at() returns timestamptz
language sql set search_path='' as $$ select clock_timestamp() $$;

create table if not exists wb_batch.access (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null,
  analysis boolean not null default false,
  writing boolean not null default false
);

create table if not exists wb_batch.receipt (
  uid uuid not null,
  request uuid primary key default gen_random_uuid(),
  issued_at timestamptz not null,
  committed_at timestamptz,
  digest bytea,
  ids text[],
  check ((committed_at is null and digest is null and ids is null) or
    (committed_at is not null and digest is not null and octet_length(digest)=32 and
     ids is not null and cardinality(ids) between 1 and 12))
);
revoke all on all tables in schema wb_batch from public, anon, authenticated;

-- 工作台为单用户。锁住开关及授权行后取时，避免等待时跨过截止点。
create or replace function wb_batch.authorize_write() returns timestamptz
language plpgsql set search_path='' as $$
begin
  perform 1 from wb_batch.access where owner_id=auth.uid() and writing for update;
  if not found then raise insufficient_privilege; end if;
  return wb_batch.now_at();
end $$;

create or replace function public.wb_issue_batch_v2() returns uuid
language plpgsql security definer set search_path='' as $$
declare
  t timestamptz := wb_batch.authorize_write();
  k uuid;
begin
  -- 按需回收，管理员另行设置每小时执行 wb_batch.cleanup()。
  perform wb_batch.cleanup();
  if (select count(*)>=256 or
      count(*) filter(where uid=auth.uid() and issued_at>t-interval '60 seconds')>=5 or
      count(*) filter(where uid=auth.uid() and committed_at is null and issued_at>t-interval '24 hours')>=8
      from wb_batch.receipt) then raise exception 'quota'; end if;
  insert into wb_batch.receipt(uid,issued_at) values(auth.uid(),t) returning request into k;
  return k;
end $$;

-- 关闭新建后仍能核对本人批次。撤销授权则连查询也关闭。
create or replace function public.wb_lookup_batch_v2(k uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  t timestamptz;
  r wb_batch.receipt;
begin
  if not exists(select from wb_batch.access where owner_id=auth.uid()) then raise insufficient_privilege; end if;
  t:=wb_batch.now_at();
  select * into r from wb_batch.receipt where uid=auth.uid() and request=k;
  if not found or t>=r.issued_at+interval '168 hours' then return null; end if;
  if r.committed_at is not null then return jsonb_build_object('status','created','ids',r.ids); end if;
  return jsonb_build_object('status',case when t>=r.issued_at+interval '24 hours' then 'expired' else 'pending' end);
end $$;

create or replace function public.wb_submit_batch_v2(k uuid, payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  t timestamptz := wb_batch.authorize_write();
  r wb_batch.receipt;
  item jsonb;
  step jsonb;
  normalized jsonb := '[]';
  i int := 0;
  j int;
  ids_in_order text[] := '{}';
  h bytea;
begin
  select * into r from wb_batch.receipt where uid=auth.uid() and request=k for update;
  if not found then raise exception 'unknown'; end if;
  if t>=r.issued_at+interval '24 hours' then raise exception 'expired'; end if;
  if payload is null or jsonb_typeof(payload)<>'array' or jsonb_array_length(payload) not between 1 and 12
     or octet_length(payload::text)>524288 then raise exception 'invalid batch'; end if;

  for item in select value from jsonb_array_elements(payload) loop
    if not coalesce(
      jsonb_typeof(item)='object' and item->>'id'=k::text||'-'||i
      and jsonb_typeof(item->'title')='string' and length(item->>'title') between 1 and 200
      and item->>'title' ~ '[^[:space:]]'
      and item->>'status' in ('todo','someday') and item->>'priority' in ('low','medium','high')
      and jsonb_typeof(item->'focus')='boolean'
      and jsonb_typeof(item->'sort')='number' and (item->>'sort')::numeric between 0 and 9007199254740991
      and (item->>'sort')::numeric=trunc((item->>'sort')::numeric)
      and item->>'created_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      and isfinite((item->>'created_at')::timestamptz)
      and (item->>'due_date' is null or (item->>'status'='todo' and item->>'due_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        and (item->>'due_date')::date is not null))
      and (item->>'due_time' is null or (item->>'due_date' is not null and item->>'due_time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
      and jsonb_typeof(item->'tags')='array' and jsonb_array_length(item->'tags')<=12
      and jsonb_typeof(item->'checklist')='array' and jsonb_array_length(item->'checklist')<=12
      and (item-array['id','title','status','priority','focus','sort','created_at','due_date','due_time','tags','checklist'])
        <@ '{"note":null,"goal_id":null,"repeat":null,"progress_amount":null,"completed_at":null}'::jsonb,
      false) then raise exception 'invalid row'; end if;
    if exists(select from jsonb_array_elements(item->'tags') where jsonb_typeof(value)<>'string'
      or length(value#>>'{}')>40 or value#>>'{}' !~ '[^[:space:]]') then raise exception 'invalid tags'; end if;
    j:=0;
    for step in select value from jsonb_array_elements(item->'checklist') loop
      if not coalesce(jsonb_typeof(step)='object' and step->>'id'=(item->>'id')||'-'||j
        and step->'done'='false'::jsonb and jsonb_typeof(step->'text')='string'
        and length(step->>'text')<=200 and step->>'text' ~ '[^[:space:]]'
        and step-array['id','text','done']='{}'::jsonb,false) then raise exception 'invalid step'; end if;
      j:=j+1;
    end loop;
    -- 只取实际持久化字段。对象键顺序、空占位字段与数值小数位不参与区分。
    normalized:=normalized||jsonb_build_array(jsonb_strip_nulls(item) ||
      jsonb_build_object('sort',(item->>'sort')::numeric::bigint));
    ids_in_order:=array_append(ids_in_order,item->>'id');
    i:=i+1;
  end loop;
  h:=sha256(convert_to(normalized::text,'UTF8'));
  if r.committed_at is not null then
    if h<>r.digest then raise exception 'conflict'; end if;
    return jsonb_build_object('status','created','ids',r.ids);
  end if;
  insert into public.wb_tasks(id,user_id,title,priority,status,sort,focus,created_at,tags,checklist,due_date,due_time)
    select x.id,auth.uid(),x.title,x.priority,x.status,x.sort,x.focus,x.created_at,x.tags,x.checklist,x.due_date,x.due_time
    from jsonb_populate_recordset(null::public.wb_tasks,normalized) x;
  update wb_batch.receipt set committed_at=t,digest=h,ids=ids_in_order where request=k and uid=auth.uid();
  return jsonb_build_object('status','created','ids',ids_in_order);
end $$;


create or replace function wb_batch.cleanup() returns void
language plpgsql set search_path='' as $$
declare t timestamptz:=wb_batch.now_at();
begin
  delete from wb_batch.receipt where issued_at<=t-interval '168 hours';
  delete from wb_batch.calls where at_time<=t-interval '24 hours';
end $$;

create or replace function public.wb_task_ai_ready() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from wb_batch.access where owner_id=auth.uid() and analysis and writing)
$$;
create or replace function public.wb_claim_task_analysis() returns boolean
language plpgsql security definer set search_path='' as $$
declare t timestamptz;
begin
  perform 1 from wb_batch.access where owner_id=auth.uid() and analysis for update;
  if not found then return false; end if;
  t:=wb_batch.now_at();
  delete from wb_batch.calls where at_time<=t-interval '24 hours';
  if (select count(*)>=30 or count(*) filter(where at_time>t-interval '60 seconds')>=5
      from wb_batch.calls where uid=auth.uid()) then return false; end if;
  insert into wb_batch.calls(uid,at_time) values(auth.uid(),t);
  return true;
end $$;

alter table wb_batch.calls enable row level security;
alter table wb_batch.access enable row level security;
alter table wb_batch.receipt enable row level security;
revoke execute on all functions in schema wb_batch from public, anon, authenticated;
revoke all on function public.wb_issue_batch_v2(), public.wb_lookup_batch_v2(uuid),
  public.wb_submit_batch_v2(uuid,jsonb), public.wb_task_ai_ready(), public.wb_claim_task_analysis()
  from public, anon, authenticated;
grant execute on function public.wb_issue_batch_v2(), public.wb_lookup_batch_v2(uuid),
  public.wb_submit_batch_v2(uuid,jsonb), public.wb_task_ai_ready(), public.wb_claim_task_analysis()
  to authenticated;
commit;
