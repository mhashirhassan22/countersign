import type { CliDeps } from '../cli/deps.js';
import { ceilingShow } from '../cli/commands/ceilings.js';
import { BuiltinControlPlane } from '../controlplane/builtin.js';
import { getBusiness } from '../db/entities.js';
import { PlatformError } from '../errors.js';

const datasets: Record<string, string> = {
  approvals: `select a.id,a.created_at,a.summary,a.subject_kind,a.status,p.action_type,p.tier,p.ticket_id,p.artifact_id,a.subject_id from approvals a left join publish_actions p on a.subject_kind='publish_action' and p.id=a.subject_id where a.business_id=$1`,
  incidents: `select id,created_at,description,action_type,opened_by,case when resolved_at is null then 'open' else 'resolved' end as status,report_artifact_id from incidents where business_id=$1`,
  runs: `select r.id,r.created_at,a.slug as agent,r.status,r.ticket_id,r.step_count,r.tokens_in,r.tokens_out,r.ended_at from runs r join agents a on a.id=r.agent_id where a.business_id=$1`,
  reviews: `select r.id,r.created_at,a.summary,r.level,r.verdict as status,r.reviewer,r.reasons,r.artifact_id,r.artifact_sha256 from reviews r join artifacts a on a.id=r.artifact_id where a.business_id=$1`,
  artifacts: `select id,created_at,summary,kind,author_model,ticket_id,run_id,sha256,bytes from artifacts where business_id=$1`,
  publishing: `select id,created_at,action_type,status,tier,actor,reason,ticket_id,artifact_id,approval_id from publish_actions where business_id=$1`,
  inbox: `select id,created_at,body,kind,sent_at from notifications where business_id=$1 or business_id is null`,
  ledger: `select id,created_at,category,amount_musd,source,occurred_on,external_ref from ledger_entries where business_id=$1`,
  models: `select id,created_at,model,actor,purpose,cost_musd,run_id from llm_calls where business_id=$1`,
  objectives: `select o.id,o.created_at,o.objective,o.metric,a.slug as agent,o.week,o.source from objectives o join agents a on a.id=o.agent_id where o.business_id=$1`,
  proposals: `select id,created_at,title,actor,status,impact,cost_musd from proposals where business_id=$1`,
  assumptions: `select id,created_at,claim,status,evidence_ref from assumptions where business_id=$1`,
  experiments: `select id,created_at,hypothesis,status,metric,budget_musd,stop_rule from experiments where business_id=$1`,
  drafts: `select d.id,d.created_at,a.summary,d.status,d.ticket_id,d.artifact_id,t.url from reddit_drafts d join artifacts a on a.id=d.artifact_id join reddit_threads t on t.id=d.reddit_thread_id where d.business_id=$1`,
  campaigns: `select id,created_at,name,status,slug,daily_budget_musd,start_date,end_date from ad_campaigns where business_id=$1`,
  delegation: `select id,created_at,ticket_type,phase as status,ticket_id,run_id,rerun_count from spawn_runs where business_id=$1`,
  warehouse: `select id,created_at,name,status,version,owner_agent,side_effects,use_count,card from utilities where business_id=$1 or business_id is null`,
};
function tickets(deps: CliDeps) {
  return deps.cp instanceof BuiltinControlPlane
    ? 'select id,created_at,title,status,agent from cp_tickets where business_slug=(select slug from businesses where id=$1)'
    : 'select m.ticket_id as id,m.created_at,m.ticket_type as title,m.status,a.slug as agent from ticket_meta m join agents a on a.id=m.agent_id where m.business_id=$1';
}

export async function records(
  deps: CliDeps,
  business: string,
  view: string,
  search: string,
  page: number,
  status: string,
) {
  const sql =
    view === 'tickets' ? tickets(deps) : Object.hasOwn(datasets, view) ? datasets[view] : undefined;
  if (!sql) throw new PlatformError('bad_args', 'Unknown section');
  const b = await getBusiness(deps.db, business);
  const rows = (
    await deps.db.query(
      `select * from (${sql}) r where ($2='' or strpos(lower(to_jsonb(r)::text),lower($2))>0)
     and ($3='' or to_jsonb(r)->>'status'=$3) order by created_at desc,id desc limit 26 offset $4`,
      [b.id, search, status, page * 25],
    )
  ).rows;
  return { rows: rows.slice(0, 25), hasNext: rows.length > 25 };
}

export async function overview(deps: CliDeps, business: string) {
  const b = await getBusiness(deps.db, business);
  const [budget, pending, incidents, work, activity, chart] = await Promise.all([
    ceilingShow(deps, business),
    deps.db.query(
      "select count(*)::int as n from approvals where business_id=$1 and status='pending'",
      [b.id],
    ),
    deps.db.query(
      'select count(*)::int as n from incidents where business_id=$1 and resolved_at is null',
      [b.id],
    ),
    deps.db.query(`select status,count(*)::int as n from (${tickets(deps)}) t group by status`, [
      b.id,
    ]),
    deps.db.query(
      `select * from (
      select created_at,summary as title,status,'Approval' as kind,id::text from approvals where business_id=$1
      union all select created_at,description,case when resolved_at is null then 'open' else 'resolved' end,'Incident',id::text from incidents where business_id=$1
      union all select created_at,title,status,'Ticket',id::text from (${tickets(deps)}) t
      union all select r.created_at,a.slug,r.status,'Run',r.id::text from runs r join agents a on a.id=r.agent_id where a.business_id=$1
    ) e order by created_at desc,id limit 8`,
      [b.id],
    ),
    deps.db.query(
      `with days as (select generate_series(($2::date-6),$2::date,'1 day'::interval)::date as day)
      select to_char(d.day,'YYYY-MM-DD') as day,coalesce(sum(c.cost_musd),0)::bigint as cost_musd,count(c.id)::int as calls from days d
      left join llm_calls c on c.business_id=$1 and c.created_at >= (d.day::timestamp at time zone 'UTC') and c.created_at < ((d.day+1)::timestamp at time zone 'UTC')
      group by d.day order by d.day`,
      [b.id, deps.clock().toISOString().slice(0, 10)],
    ),
  ]);
  return {
    budget,
    pending: pending.rows[0].n,
    incidents: incidents.rows[0].n,
    work: work.rows,
    activity: activity.rows,
    chart: chart.rows,
  };
}
