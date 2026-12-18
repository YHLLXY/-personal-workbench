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
  await db.exec(migration('019_plan_items'))
  await db.exec('grant select,insert,update,delete on public.wb_tasks, public.wb_plan_items to authenticated')
  await db.exec(sql('./receipt-lab.sql'))
}
