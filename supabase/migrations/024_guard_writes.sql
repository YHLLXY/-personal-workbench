-- 023 后执行。旧客户端清表在语句权限检查时失败，包括空表。只从固定分支删除本人单项。
begin;
create or replace function public.wb_delete_item(kind text, item_id text, day_key text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); ids text[];
begin
  if u is null or nullif(btrim(item_id),'') is null then raise insufficient_privilege; end if;
  case kind
    when 'wb_tasks' then delete from public.wb_tasks where id=item_id and user_id=u;
    when 'wb_exams' then delete from public.wb_exams where id=item_id and user_id=u;
    when 'wb_study_goals' then delete from public.wb_study_goals where id=item_id and user_id=u;
    when 'wb_notes' then delete from public.wb_notes where id=item_id and user_id=u;
    when 'wb_papers' then delete from public.wb_papers where id=item_id and user_id=u;
    when 'wb_health_logs' then delete from public.wb_health_logs where id=item_id and user_id=u;
    when 'wb_growth_actions' then delete from public.wb_growth_actions where id=item_id and user_id=u;
    when 'wb_plan_items' then
      if day_key is null then raise insufficient_privilege; end if;
      delete from public.wb_plan_items where user_id=u and task_id=item_id and plan_date=day_key;
    when 'wb_habits' then
      lock table public.wb_habits,public.wb_habit_logs,public.wb_growth_actions in share row exclusive mode nowait;
      if not exists(select from public.wb_habits where id=item_id and user_id=u) then return true; end if;
      if exists(select from public.wb_habit_logs where habit_id=item_id and user_id<>u)
        or exists(select from public.wb_growth_actions where habit_id=item_id and user_id<>u)
        then raise insufficient_privilege; end if;
      update public.wb_growth_actions set habit_id=null where habit_id=item_id and user_id=u;
      delete from public.wb_habits where id=item_id and user_id=u;
    when 'wb_folders' then
      lock table public.wb_folders,public.wb_papers in share row exclusive mode nowait;
      with recursive tree(id) as (
        select id from public.wb_folders where id=item_id and user_id=u
        union select f.id from public.wb_folders f join tree on f.parent_id=tree.id where f.user_id=u
      ) select array_agg(id) into ids from tree;
      if exists(select from public.wb_folders where parent_id=any(ids) and user_id<>u)
        then raise insufficient_privilege; end if;
      update public.wb_papers set folder_id=null where folder_id=any(ids) and user_id=u;
      delete from public.wb_folders where id=any(ids) and user_id=u;
    else raise insufficient_privilege;
  end case;
  return true;
end $$;

-- 本人常规合并继续使用调用者的 RLS。只更新业务列，不更新主键或归属。
create or replace function public.wb_merge_item(kind text, item jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare r jsonb; u uuid:=auth.uid();
begin
  if u is null or jsonb_typeof(item) is distinct from 'object' or item?'user_id' then raise insufficient_privilege; end if;
  case kind
    when 'wb_tasks' then
      -- 撤销删除时保留原 ID。另一页已撤销并有新编辑时不再覆盖。
      insert into public.wb_tasks select (jsonb_populate_record(null::public.wb_tasks,
        item||jsonb_build_object('user_id',u))).* on conflict(id) do nothing;
      select to_jsonb(t) into r from public.wb_tasks t where user_id=u and id=item->>'id';
    when 'wb_plan_items' then
      insert into public.wb_plan_items as p(user_id,plan_date,task_id,title,goal_id,amount,done_at,moved_to)
      select u,x.plan_date,x.task_id,coalesce(x.title,''),x.goal_id,x.amount,x.done_at,x.moved_to
      from jsonb_populate_record(null::public.wb_plan_items,item) x
      on conflict(user_id,plan_date,task_id) do update set
        title=case when item?'title' then excluded.title else p.title end,
        goal_id=case when item?'goal_id' then excluded.goal_id else p.goal_id end,
        amount=case when item?'amount' then excluded.amount else p.amount end,
        done_at=case when item?'done_at' then excluded.done_at else p.done_at end,
        moved_to=case when item?'moved_to' then excluded.moved_to else p.moved_to end
      returning to_jsonb(p) into r;
    when 'wb_habit_logs' then
      if not exists(select from public.wb_habits where user_id=u and id=item->>'habit_id') then raise insufficient_privilege; end if;
      insert into public.wb_habit_logs as l(user_id,id,habit_id,log_date,count)
        values(u,item->>'id',item->>'habit_id',item->>'log_date',(item->>'count')::int)
        on conflict(habit_id,log_date) do update set count=excluded.count returning to_jsonb(l) into r;
    when 'wb_reviews' then
      insert into public.wb_reviews as v(user_id,id,review_date,mood,summary,plan_tomorrow,achievements,reflection,gratitude,learnings,score)
      select u,x.id,x.review_date,coalesce(x.mood,3),coalesce(x.summary,''),coalesce(x.plan_tomorrow,''),
        coalesce(x.achievements,''),coalesce(x.reflection,''),coalesce(x.gratitude,''),coalesce(x.learnings,''),x.score
      from jsonb_populate_record(null::public.wb_reviews,item) x
      on conflict(user_id,review_date) do update set updated_at=now(),
        mood=case when item?'mood' then excluded.mood else v.mood end,
        summary=case when item?'summary' then excluded.summary else v.summary end,
        plan_tomorrow=case when item?'plan_tomorrow' then excluded.plan_tomorrow else v.plan_tomorrow end,
        achievements=case when item?'achievements' then excluded.achievements else v.achievements end,
        reflection=case when item?'reflection' then excluded.reflection else v.reflection end,
        gratitude=case when item?'gratitude' then excluded.gratitude else v.gratitude end,
        learnings=case when item?'learnings' then excluded.learnings else v.learnings end,
        score=case when item?'score' then excluded.score else v.score end
      returning to_jsonb(v) into r;
    else raise insufficient_privilege;
  end case;
  if r is null then raise insufficient_privilege; end if;
  return r-'user_id';
end $$;

revoke all on function public.wb_merge_item(text,jsonb),public.wb_delete_item(text,text,text) from public,anon,authenticated;
grant execute on function public.wb_merge_item(text,jsonb),public.wb_delete_item(text,text,text) to authenticated;

do $$
declare
  t text; allowed text;
begin
  if to_regprocedure('public.wb_restore_snapshot_v2(jsonb,jsonb)') is null then raise exception 'apply 023 first'; end if;
  foreach t in array array['wb_tasks','wb_plan_items','wb_habits','wb_habit_logs','wb_focus_sessions','wb_exams','wb_study_goals','wb_notes','wb_papers','wb_folders','wb_health_logs','wb_reviews','wb_growth_actions'] loop
    if not exists(select from pg_class where oid=('public.'||t)::regclass and relrowsecurity) then raise exception 'RLS required'; end if;
    -- REVOKE UPDATE 同时撤销列权限，重跑前记住当前可写的非键列。
    select
      string_agg(quote_ident(attname),',') filter(where attname not in ('id','user_id','plan_date','task_id','created_at')
        or (attname='task_id' and t<>'wb_plan_items'))
      into allowed from pg_attribute where attrelid=('public.'||t)::regclass and attnum>0 and not attisdropped
        and has_column_privilege('authenticated',attrelid,attnum,'UPDATE');
    execute format('revoke delete,truncate,update on public.%I from public,anon,authenticated',t);
    if allowed is not null then
      execute format('grant update (%s) on public.%I to authenticated',allowed,t);
    end if;
    execute format('revoke update (%s) on public.%I from public,anon,authenticated',
      case when t='wb_plan_items' then 'user_id,plan_date,task_id' else 'user_id,id' end,t);
    if has_table_privilege('authenticated','public.'||t,'DELETE') or has_table_privilege('authenticated','public.'||t,'TRUNCATE')
      or has_column_privilege('authenticated','public.'||t,case when t='wb_plan_items' then 'task_id' else 'id' end,'UPDATE')
      then raise exception 'unexpected inherited grants'; end if;
  end loop;
end $$;
commit;
