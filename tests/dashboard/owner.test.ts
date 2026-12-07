import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { lazyDeps } from '../../src/cli/deps.js';
import { buildDashboard } from '../../src/dashboard/server.js';
import { createTestDb, type TestDb } from '../helpers/db.js';

describe('owner dashboard', () => {
  const token = 'owner-dashboard-test-token-123456';
  const headers = { authorization: 'Bearer ' + token };
  let db: TestDb;
  let deps: ReturnType<typeof lazyDeps>;
  let app: ReturnType<typeof buildDashboard>;
  const publisher = Fastify();
  let decision: unknown;
  const get = (url: string) => app.inject({ url, headers });
  const post = (id: string, values: Record<string, unknown> = {}, business = 'demo') =>
    app.inject({
      method: 'POST',
      url: '/api/operations',
      headers,
      payload: { id, business, values },
    });
  beforeAll(async () => {
    db = await createTestDb();
    vi.stubEnv('DATABASE_URL', db.url);
    vi.stubEnv('CONTROL_PLANE_URL', '');
    publisher.post('/v1/approvals/:id/decide', async (req) => {
      decision = req.body;
      return { decision: 'denied' };
    });
    vi.stubEnv('PUBLISHER_URL', await publisher.listen({ host: '127.0.0.1', port: 0 }));
    deps = lazyDeps();
    app = buildDashboard(deps, token);
  });
  afterAll(async () => {
    await app?.close();
    await deps?.close();
    await publisher.close();
    await db?.drop();
    vi.unstubAllEnvs();
  });
  it('serves only public assets before sign-in and refuses cross-origin writes', async () => {
    expect((await app.inject('/')).statusCode).toBe(200);
    for (const url of [
      '/api/workspaces',
      '/api/overview?business=demo',
      '/api/records?business=demo&view=ledger',
    ])
      expect((await app.inject(url)).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/operations',
          headers: { ...headers, origin: 'https://elsewhere.example' },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
  });
  it('activates a configured business, changes its limits and forwards owner decisions', async () => {
    expect((await post('business create', { slug: 'demo' })).statusCode).toBe(200);
    expect((await post('ceiling set', { usd: '12.50', 'all-levels': true })).statusCode).toBe(200);
    expect((await post('pause', { agent: 'growth' })).statusCode).toBe(200);
    const snapshot = (await get('/api/overview?business=demo')).json();
    expect(snapshot.budget.levels).toContainEqual(
      expect.objectContaining({ name: 'growth', paused: true, ceiling_musd: 12500000 }),
    );
    expect(snapshot.chart).toHaveLength(7);
    const { id } = (
      await db.pool.query(
        "insert into approvals (business_id,subject_kind,subject_id,summary,status) select id,'proposal',gen_random_uuid(),'Review new experiment','pending' from businesses where slug='demo' returning id",
      )
    ).rows[0];
    expect((await post('deny', { id })).statusCode).toBe(200);
    expect(decision).toEqual({ decision: 'denied' });
    expect((await post('deny', { id }, 'unconfigured')).statusCode).toBe(400);
  });
  it('creates and manages real tickets through the same control plane as the CLI', async () => {
    const created = await post('ticket create', {
      agent: 'engineer',
      type: 'pull_request',
      repo: 'product',
      title: 'Review navigation',
      dod: 'Navigation works',
      'body-file': 'Original instructions',
    });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json().result.ticket_id;
    expect((await post('ticket comment', { ticket_id: id, text: '--help' })).statusCode).toBe(200);
    const detail = (await get('/api/ticket?business=demo&id=' + id)).json();
    expect(detail.body).toContain('Original instructions');
    expect(detail.comments.at(-1).body).toBe('--help');
    expect((await post('ticket cancel', { ticket_id: id })).statusCode).toBe(200);
    expect(
      (
        await get('/api/records?business=demo&view=tickets&status=cancelled&search=navigation')
      ).json().rows[0].id,
    ).toBe(id);
    expect((await post('ticket reopen', { ticket_id: id })).statusCode).toBe(200);
    expect(
      (await post('ticket create', { agent: 'chief', type: 'pull_request', title: 'x', dod: 'y' }))
        .statusCode,
    ).toBe(400);
  });
  it('paginates scoped results and rejects a decision belonging to a different business', async () => {
    const foreign = await db.pool.query(
      "insert into businesses (slug,name) values ('second','Second') returning id",
    );
    const approval = await db.pool.query(
      "insert into approvals (business_id,subject_kind,subject_id,summary,status) values ($1,'proposal',gen_random_uuid(),'Second workspace only','pending') returning id",
      [foreign.rows[0].id],
    );
    expect((await post('approve', { id: approval.rows[0].id })).statusCode).toBe(400);
    expect(
      (await get('/api/records?business=demo&view=approvals&search=Second')).json().rows,
    ).toEqual([]);
    expect((await get('/api/records?business=second&view=approvals')).statusCode).toBe(400);

    await db.pool.query(
      "insert into approvals (business_id,subject_kind,subject_id,summary,status) select id,'proposal',gen_random_uuid(),'Page fixture ' || n,'pending' from businesses cross join generate_series(1,26) n where slug='demo'",
    );
    const path = '/api/records?business=demo&view=approvals&search=Page%20fixture&page=';
    const first = (await get(path + '0')).json();
    const next = (await get(path + '1')).json();
    expect(first.rows).toHaveLength(25);
    expect(first.hasNext).toBe(true);
    expect(next.rows).toHaveLength(1);
    expect(next.hasNext).toBe(false);
    expect(first.rows.map((row: { id: string }) => row.id)).not.toContain(next.rows[0].id);
  });
  it('queries all record types and rejects invalid views, pages, actions and arguments', async () => {
    for (const view of [
      'approvals',
      'tickets',
      'incidents',
      'inbox',
      'ledger',
      'models',
      'runs',
      'reviews',
      'artifacts',
      'publishing',
      'objectives',
      'proposals',
      'assumptions',
      'experiments',
      'drafts',
      'campaigns',
      'delegation',
      'warehouse',
    ]) {
      const r = await get('/api/records?business=demo&view=' + view);
      expect(r.statusCode, view + ' ' + r.body).toBe(200);
    }
    expect((await get('/api/records?business=demo&view=unknown')).statusCode).toBe(400);
    expect((await get('/api/records?business=demo&view=tickets&page=-1')).statusCode).toBe(400);
    expect((await post('migrate')).statusCode).toBe(400);
    expect((await post('pause', { other: 'x' })).statusCode).toBe(400);
  });
});
