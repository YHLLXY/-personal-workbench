import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const sql=(file:string)=>readFileSync(new URL(file,import.meta.url),'utf8')
const migration=(file:string)=>sql('../../supabase/migrations/'+file+'.sql')

export async function prepareLab(db:PGlite){
  // 独立 WASM 实例，无地址、磁盘或真实 JWT。仅 auth.uid() 与时间由测试提供。
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid',true),'')::uuid
    $$;
    grant usage on schema auth to authenticated;
    create schema lab;
    create table lab.clock(at_time timestamptz not null);
    insert into lab.clock values('2026-12-18T00:00:00.000Z');
  `)
  await db.exec(migration('001_init'))
  for(const file of ['003_reminders','004_tasks_focus_date','011_task_repeat_checklist','012_task_note','020_study_links']){
    const ddl=migration(file).match(/^alter table public\.wb_tasks [^;]+;/gm)
    if (!ddl) throw Error('missing task columns in '+file)
    await db.exec(ddl.join('\n'))
  }
  for (const name of ['002_add_folders','005_review_rich','006_study_goals','008_growth_actions','010_note_multi_tags','013_health_logs_dedupe','019_plan_items','020_study_links']) {
    await db.exec(migration(name))
  }
  for(const name of ['003_reminders','009_goal_note_paper_batch']){
    const ddl=migration(name).match(/^alter table public\.wb_(?:exams|study_goals|notes|papers) [^;]+;/gm)
    if (!ddl) throw Error(name)
    await db.exec(ddl.join('\n'))
  }
  await db.exec('grant select,insert,update,delete on all tables in schema public to authenticated')
  const candidate=migration('021_task_batch')
  await db.exec(candidate)
  await db.exec(candidate)
  await db.exec(migration('022_atomic_restore'))
  await db.exec(migration('022_atomic_restore'))
  for(const name of ['023_snapshot','024_guard_writes']){
    await db.exec(migration(name))
    await db.exec(migration(name))
  }
  await db.exec(`create or replace function wb_batch.now_at() returns timestamptz
    language sql set search_path='' as $$ select at_time from lab.clock $$`)
}
