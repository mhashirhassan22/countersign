import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { program } from '../cli/program.js';
import type { CliDeps } from '../cli/deps.js';
import { PlatformError } from '../errors.js';

const execute = promisify(execFile);

// Only owner workflows belong here. Service loops and host administration have separate entry points.
const groups: Record<string, Record<string, string>> = {
  Workspace: {
    'business create': 'Activate workspace',
    'business stop-rule': 'Set a stop rule',
    'business continue': 'Continue a business',
    'config check': 'Check configuration',
  },
  Tickets: {
    'ticket create': 'New ticket',
    'ticket comment': 'Add comment',
    'ticket cancel': 'Cancel ticket',
    'ticket reopen': 'Reopen ticket',
    'objective set': 'Set weekly objective',
  },
  Controls: {
    approve: 'Approve request',
    deny: 'Deny request',
    pause: 'Pause work',
    resume: 'Resume work',
    'ceiling set': 'Set model budget',
    'incident open': 'Open incident',
    'incident resolve': 'Resolve incident',
  },
  Growth: {
    'reddit add': 'Submit Reddit thread',
    'reddit posted': 'Mark draft posted',
    'reddit skip': 'Skip draft',
    'reddit stats': 'Reddit activity report',
    'ads propose': 'Propose campaign',
    'ads pause': 'Pause campaign',
    'adbudget set': 'Set ad budget',
    'email propose': 'Propose bulk email',
    'email suppress': 'Suppress email address',
    link: 'Create campaign link',
    'demand record': 'Record demand',
  },
  Strategy: {
    do: 'Give an instruction',
    proceed: 'Proceed with proposal',
    change: 'Revise instruction',
    drop: 'Drop instruction',
    'assumption add': 'Add assumption',
    'assumption set': 'Update assumption',
    'proposal create': 'Create proposal',
    'decision outcome': 'Record decision outcome',
    scoreboard: 'Decision scoreboard',
    'experiment start': 'Start experiment',
    'experiment complete': 'Complete experiment',
    'experiment restart': 'Restart experiment',
  },
  Reports: {
    'report cost': 'Model cost report',
    'report daily': 'Generate daily check-in',
    'ledger add': 'Record ledger entry',
    pnl: 'Profit and loss',
    scorecard: 'Weekly scorecard',
  },
  Evaluation: {
    'evals import': 'Import evaluation cases',
    'evals list': 'List evaluation cases',
    'evals tag': 'Tag evaluation case',
    'planted run': 'Test reviewers',
    bakeoff: 'Compare models',
    replay: 'Replay model calls',
    optimize: 'Start prompt optimization',
    'llm ping': 'Check model connection',
  },
};

const fileFields = new Set(['file', 'tasks', 'body-file', 'report-file', 'brief-file']);
export const operations = Object.entries(groups).flatMap(([group, entries]) =>
  Object.entries(entries).map(([id, label]) => {
    let cmd = program;
    for (const part of id.split(' ')) {
      const child = cmd.commands.find((c) => c.name() === part);
      if (!child) throw new Error('Unknown dashboard command: ' + id);
      cmd = child;
    }
    const fields = [
      ...cmd.registeredArguments.map((a) => ({
        key: a.name(),
        required: a.required,
        kind: 'argument',
        hint: a.description || a.name(),
      })),
      ...cmd.options
        .filter((o) => !['business', 'format'].includes(o.name()))
        .map((o) => ({
          key: o.name(),
          required: o.mandatory,
          kind: fileFields.has(o.name()) ? 'content' : o.isBoolean() ? 'boolean' : 'option',
          hint: o.description || o.flags.split('<')[1]?.split('>')[0] || '',
        })),
    ];
    return {
      id,
      label,
      group,
      fields,
      business: cmd.options.some((o) => o.name() === 'business'),
      description: cmd.description(),
    };
  }),
);

const scopedIds: Record<string, string> = {
  approve: 'approvals',
  deny: 'approvals',
  'incident resolve': 'incidents',
  'assumption set': 'assumptions',
  'experiment complete': 'experiments',
  'experiment restart': 'experiments',
  'reddit posted': 'reddit_drafts',
  'reddit skip': 'reddit_drafts',
  proceed: 'proposals',
  change: 'proposals',
  drop: 'proposals',
  'decision outcome': 'proposals',
  'evals tag': 'eval_tasks',
};

export async function runOperation(
  deps: CliDeps,
  business: string,
  id: string,
  values: Record<string, unknown>,
  commandEnv: NodeJS.ProcessEnv,
) {
  const op = operations.find((o) => o.id === id);
  if (!op) throw new PlatformError('bad_args', 'Unknown operation');
  if (!deps.config.businesses().includes(business))
    throw new PlatformError('bad_args', 'Unknown workspace');
  if (
    id !== 'business create' &&
    !(await deps.db.query('select 1 from businesses where slug=$1', [business])).rowCount
  )
    throw new PlatformError('bad_args', 'Activate the workspace first');
  if (Object.keys(values).some((k) => !op.fields.some((f) => f.key === k)))
    throw new PlatformError('bad_args', 'Unexpected input');
  if (id === 'business create' && values.slug !== business)
    throw new PlatformError('bad_args', 'Select the matching workspace');
  const identity = values.id ?? values.proposal_id;
  const table = scopedIds[id];
  if (
    table &&
    !(
      await deps.db.query(
        'select 1 from ' +
          table +
          ' x join businesses b on b.id=x.business_id where x.id::text=$1 and b.slug=$2',
        [identity, business],
      )
    ).rowCount
  )
    throw new PlatformError('bad_args', 'Select a full ID from this workspace');
  const ticket = values.ticket_id ?? values.ticket;
  if (ticket && (await deps.cp.getTicket(String(ticket))).businessSlug !== business)
    throw new PlatformError('bad_args', 'Ticket belongs to another workspace');
  const actor = values.agent ?? values.actor;
  if (actor && !['engineer', 'growth', 'chief'].includes(String(actor)))
    throw new PlatformError('bad_args', 'Choose a configured agent');
  if (
    id === 'ticket create' &&
    !Object.hasOwn(deps.config.agentModels(business, String(actor)), String(values.type))
  )
    throw new PlatformError('bad_args', 'Choose a ticket type assigned to this agent');
  const dir = await mkdtemp(join(tmpdir(), 'countersign-form-'));
  try {
    const args = id.split(' '),
      positional: string[] = [];
    if (op.business) args.push('--business=' + business);
    for (const field of op.fields) {
      const raw = values[field.key];
      if (raw === undefined || raw === '') {
        if (field.required) throw new PlatformError('bad_args', 'Required field: ' + field.key);
        continue;
      }
      if (field.kind === 'boolean') {
        if (typeof raw !== 'boolean') throw new PlatformError('bad_args', 'Expected a checkbox');
        if (raw) args.push('--' + field.key);
        continue;
      }
      if (typeof raw !== 'string' || raw.includes('\0') || !raw.trim())
        throw new PlatformError('bad_args', 'Invalid ' + field.key);
      if (field.kind === 'argument') {
        positional.push(raw);
        continue;
      }
      let value = raw;
      if (field.kind === 'content') {
        value = join(dir, field.key);
        await writeFile(value, raw, { mode: 0o600 });
      }
      args.push('--' + field.key + '=' + value);
    }
    if (positional.length) args.push('--', ...positional);
    const source = import.meta.url.endsWith('.ts');
    const cli = fileURLToPath(new URL('../cli/index.' + (source ? 'ts' : 'js'), import.meta.url));
    const env: NodeJS.ProcessEnv = {
      COUNTERSIGN_CONFIG_DIR: deps.config.dir,
      COUNTERSIGN_DATA_DIR: deps.dataDir,
    };
    for (const key of [
      'PATH',
      'HOME',
      'LANG',
      'DATABASE_URL',
      'PGHOST',
      'PGPORT',
      'PGUSER',
      'PGDATABASE',
      'PGPASSWORD',
      'PUBLISHER_URL',
      'LLM_PROXY_URL',
      'CONTROL_PLANE_URL',
      'CONTROL_PLANE_API_KEY',
      'NODE_EXTRA_CA_CERTS',
    ]) {
      if (commandEnv[key] !== undefined) env[key] = commandEnv[key];
    }
    const { stdout } = await execute(
      process.execPath,
      [...(source ? ['--import', 'tsx'] : []), cli, ...args],
      { env, timeout: 10 * 60_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const last = stdout.trim().split('\n').at(-1);
    return last ? JSON.parse(last) : {};
  } catch (error) {
    if (error instanceof PlatformError) throw error;
    const stderr = (error as { stderr?: string }).stderr?.trim().split('\n').at(-1);
    let detail = 'Operation failed. Check the service configuration and activity before retrying.';
    if (stderr) {
      try {
        detail = JSON.parse(stderr).detail || detail;
      } catch {
        /* CLI diagnostics are not returned verbatim. */
      }
    }
    throw new PlatformError('operation_failed', detail);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
