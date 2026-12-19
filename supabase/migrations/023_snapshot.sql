-- 仅在 022 之后执行。旧恢复签名不再对应用开放。所有 DDL 原子生效。
begin;
create or replace function public.wb_export_snapshot() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  u uuid:=auth.uid();
  names constant text[]:=array['wb_tasks','wb_plan_items','wb_habits','wb_habit_logs','wb_focus_sessions','wb_exams','wb_study_goals','wb_notes','wb_papers','wb_folders','wb_health_logs','wb_reviews','wb_growth_actions'];
  t text; n int; bytes bigint; total bigint:=0;
  items jsonb; snapshot jsonb:='{}'; counts jsonb:='{}';
begin
  if u is null then raise insufficient_privilege; end if;
  -- STABLE 使用调用语句的同一 MVCC 快照。先限制聚合规模，表名只来自常量。
  foreach t in array names loop
    execute format('select count(*), coalesce(sum(octet_length((to_jsonb(r)-''user_id'')::text)),0)
      from (select * from public.%I where user_id=$1 limit 10001) r', t)
      into n,bytes using u;
    total:=total+bytes;
    if n>10000 or total>8388608 then raise exception 'snapshot limit'; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(r)-''user_id''),''[]''::jsonb)
      from public.%I r where user_id=$1',t) into items using u;
    if jsonb_array_length(items)<>n then raise exception 'snapshot mismatch'; end if;
    counts:=counts||jsonb_build_object(t,n);
    snapshot:=snapshot||jsonb_build_object(t,items);
  end loop;
  if octet_length(snapshot::text)>8388608 then raise exception 'snapshot limit'; end if;
  return jsonb_build_object('snapshot',snapshot,'counts',counts);
end $$;

revoke all on function public.wb_restore_snapshot(jsonb) from public,anon,authenticated;
create or replace function public.wb_restore_snapshot_v2(snapshot jsonb, counts jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise insufficient_privilege; end if;
  if jsonb_typeof(snapshot) is distinct from 'object' or counts is distinct from
    (select jsonb_object_agg(key,jsonb_array_length(value)) from jsonb_each(snapshot))
    then raise exception 'restore rejected'; end if;
  -- 022 继续执行本人授权、限时、互斥、归属、结构和外键检查。以下补齐领域模型未使用的列。
  perform public.wb_restore_snapshot(snapshot);
  update public.wb_folders t set created_at=r.created_at
    from jsonb_populate_recordset(null::public.wb_folders,snapshot->'wb_folders') r
    where t.user_id=u and t.id=r.id and r.created_at is not null;
  update public.wb_study_goals t set created_at=r.created_at
    from jsonb_populate_recordset(null::public.wb_study_goals,snapshot->'wb_study_goals') r
    where t.user_id=u and t.id=r.id and r.created_at is not null;
  update public.wb_tasks t set focus_date=r.focus_date
    from jsonb_populate_recordset(null::public.wb_tasks,snapshot->'wb_tasks') r
    where t.user_id=u and t.id=r.id and r.focus_date is not null;
  update public.wb_notes t set tag=r.tag
    from jsonb_populate_recordset(null::public.wb_notes,snapshot->'wb_notes') r
    where t.user_id=u and t.id=r.id and r.tag is not null;
  update public.wb_papers t set file_url=r.file_url
    from jsonb_populate_recordset(null::public.wb_papers,snapshot->'wb_papers') r
    where t.user_id=u and t.id=r.id and r.file_url is not null;
  return true;
exception
  when insufficient_privilege then raise insufficient_privilege;
  when others then raise exception 'restore rejected';
end $$;
revoke all on function public.wb_export_snapshot(),public.wb_restore_snapshot_v2(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.wb_export_snapshot(),public.wb_restore_snapshot_v2(jsonb,jsonb) to authenticated;
commit;
