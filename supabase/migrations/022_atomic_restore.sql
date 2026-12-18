-- 单用户恢复窗口。默认禁用。需管理员单独安排一次性限时授权。
begin;
alter table wb_batch.access add column if not exists restore_until timestamptz;
create or replace function public.wb_restore_snapshot(snapshot jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid();
  name text;
  names constant text[]:=array['wb_habits','wb_habit_logs','wb_folders','wb_exams','wb_study_goals','wb_tasks','wb_plan_items','wb_focus_sessions','wb_notes','wb_papers','wb_health_logs','wb_reviews','wb_growth_actions'];
  total int:=0;
begin
  perform 1 from wb_batch.access where owner_id=u and not writing and not analysis
    and restore_until>clock_timestamp() for update;
  if not found then raise insufficient_privilege; end if;
  if exists(select from wb_batch.receipt where uid=u and committed_at is null
    and issued_at>wb_batch.now_at()-interval '24 hours') then raise exception 'pending batches'; end if;
  if snapshot is null or jsonb_typeof(snapshot)<>'object' or not snapshot ?& names
     or snapshot-names<>'{}'::jsonb or octet_length(snapshot::text)>8388608 then
    raise exception 'invalid snapshot';
  end if;
  foreach name in array names loop
    if jsonb_typeof(snapshot->name)<>'array' or jsonb_array_length(snapshot->name)>10000
      or exists(select from jsonb_array_elements(snapshot->name) where jsonb_typeof(value)<>'object'
        or value?'user_id' or (name<>'wb_plan_items' and coalesce(value->>'id','') !~ '[^[:space:]]'))
      then raise exception 'invalid rows'; end if;
    total:=total+jsonb_array_length(snapshot->name);
  end loop;
  if total=0 then raise exception 'empty snapshot'; end if;

  -- 阻止同时写入和跨账号外键级联。固定关系清单，绝不拼接请求参数。
  lock table public.wb_habits,
    public.wb_habit_logs,
    public.wb_folders,
    public.wb_exams,
    public.wb_study_goals,
    public.wb_tasks,
    public.wb_plan_items,
    public.wb_focus_sessions,
    public.wb_notes,
    public.wb_papers,
    public.wb_health_logs,
    public.wb_reviews,
    public.wb_growth_actions in share row exclusive mode nowait;
  if exists(select from public.wb_habit_logs l join public.wb_habits h on h.id=l.habit_id
            where h.user_id=u and l.user_id<>u)
    or exists(select from public.wb_folders f join public.wb_folders p on f.parent_id=p.id
            where p.user_id=u and f.user_id<>u)
    then raise exception 'unsafe reference'; end if;
  update wb_batch.access set restore_until=null where owner_id=u and restore_until>clock_timestamp();
  if not found then raise insufficient_privilege; end if;

  delete from public.wb_growth_actions where user_id=u;
  delete from public.wb_reviews where user_id=u;
  delete from public.wb_health_logs where user_id=u;
  delete from public.wb_papers where user_id=u;
  delete from public.wb_notes where user_id=u;
  delete from public.wb_focus_sessions where user_id=u;
  delete from public.wb_plan_items where user_id=u;
  delete from public.wb_tasks where user_id=u;
  delete from public.wb_study_goals where user_id=u;
  delete from public.wb_exams where user_id=u;
  delete from public.wb_folders where user_id=u;
  delete from public.wb_habit_logs where user_id=u;
  delete from public.wb_habits where user_id=u;

  insert into public.wb_habits(user_id,id,name,icon,color,target_per_day,active,created_at)
    select u,r.id,r.name,r.icon,r.color,r.target_per_day,r.active,r.created_at
    from jsonb_populate_recordset(null::public.wb_habits,snapshot->'wb_habits') r;
  insert into public.wb_habit_logs(user_id,id,habit_id,log_date,count)
    select u,r.id,r.habit_id,r.log_date,r.count
    from jsonb_populate_recordset(null::public.wb_habit_logs,snapshot->'wb_habit_logs') r;
  insert into public.wb_folders(user_id,id,name,parent_id,sort)
    select u,r.id,r.name,r.parent_id,r.sort
    from jsonb_populate_recordset(null::public.wb_folders,snapshot->'wb_folders') r;
  insert into public.wb_exams(user_id,id,title,exam_date,exam_time,subject,note,created_at)
    select u,r.id,r.title,r.exam_date,r.exam_time,r.subject,r.note,r.created_at
    from jsonb_populate_recordset(null::public.wb_exams,snapshot->'wb_exams') r;
  insert into public.wb_study_goals(user_id,id,title,target,progress,deadline,status,note,exam_id,completed_at)
    select u,r.id,r.title,r.target,r.progress,r.deadline,r.status,r.note,r.exam_id,r.completed_at
    from jsonb_populate_recordset(null::public.wb_study_goals,snapshot->'wb_study_goals') r;
  insert into public.wb_tasks(user_id,id,title,focus,priority,status,due_date,due_time,tags,sort,completed_at,created_at,repeat,checklist,note,goal_id,progress_amount)
    select u,r.id,r.title,r.focus,r.priority,r.status,r.due_date,r.due_time,r.tags,r.sort,r.completed_at,r.created_at,r.repeat,r.checklist,r.note,r.goal_id,r.progress_amount
    from jsonb_populate_recordset(null::public.wb_tasks,snapshot->'wb_tasks') r;
  insert into public.wb_plan_items(user_id,plan_date,task_id,title,goal_id,amount,done_at,moved_to,created_at)
    select u,r.plan_date,r.task_id,r.title,r.goal_id,r.amount,r.done_at,r.moved_to,r.created_at
    from jsonb_populate_recordset(null::public.wb_plan_items,snapshot->'wb_plan_items') r;
  insert into public.wb_focus_sessions(user_id,id,start_at,minutes,note,task_id)
    select u,r.id,r.start_at,r.minutes,r.note,r.task_id
    from jsonb_populate_recordset(null::public.wb_focus_sessions,snapshot->'wb_focus_sessions') r;
  insert into public.wb_notes(user_id,id,content,tags,archived,pinned,created_at,updated_at)
    select u,r.id,r.content,r.tags,r.archived,r.pinned,r.created_at,r.updated_at
    from jsonb_populate_recordset(null::public.wb_notes,snapshot->'wb_notes') r;
  insert into public.wb_papers(user_id,id,title,authors,arxiv_id,url,status,rating,note,created_at,type,folder_id,tags,content,summary,keywords,source,finished_at)
    select u,r.id,r.title,r.authors,r.arxiv_id,r.url,r.status,r.rating,r.note,r.created_at,r.type,r.folder_id,r.tags,r.content,r.summary,r.keywords,r.source,r.finished_at
    from jsonb_populate_recordset(null::public.wb_papers,snapshot->'wb_papers') r;
  insert into public.wb_health_logs(user_id,id,log_date,type,value)
    select u,r.id,r.log_date,r.type,r.value
    from jsonb_populate_recordset(null::public.wb_health_logs,snapshot->'wb_health_logs') r;
  insert into public.wb_reviews(user_id,id,review_date,mood,achievements,reflection,gratitude,learnings,summary,plan_tomorrow,score,updated_at)
    select u,r.id,r.review_date,r.mood,r.achievements,r.reflection,r.gratitude,r.learnings,r.summary,r.plan_tomorrow,r.score,r.updated_at
    from jsonb_populate_recordset(null::public.wb_reviews,snapshot->'wb_reviews') r;
  insert into public.wb_growth_actions(user_id,id,no,title,emoji,category,why,steps,targets,verify,habit_id,status,sort,created_at)
    select u,r.id,r.no,r.title,r.emoji,r.category,r.why,r.steps,r.targets,r.verify,r.habit_id,r.status,r.sort,r.created_at
    from jsonb_populate_recordset(null::public.wb_growth_actions,snapshot->'wb_growth_actions') r;
  if exists(select from public.wb_habit_logs l join public.wb_habits h on h.id=l.habit_id
            where l.user_id=u and h.user_id<>u)
    or exists(select from public.wb_growth_actions a join public.wb_habits h on h.id=a.habit_id
            where a.user_id=u and h.user_id<>u)
    or exists(select from public.wb_folders f join public.wb_folders p on f.parent_id=p.id
            where f.user_id=u and p.user_id<>u)
    then raise exception 'unsafe reference'; end if;
  if (with recursive tree(id) as (
    select id from public.wb_folders where user_id=u and parent_id is null
    union all select f.id from public.wb_folders f join tree on f.parent_id=tree.id where f.user_id=u
  ) select count(*) from tree)<>jsonb_array_length(snapshot->'wb_folders') then raise exception 'folder cycle'; end if;
  return true;
exception
  when insufficient_privilege then raise insufficient_privilege;
  when others then raise exception 'restore rejected';
end $$;
revoke all on function public.wb_restore_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.wb_restore_snapshot(jsonb) to authenticated;
commit;
