import Fastify from 'fastify';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { z } from 'zod';
import type { CliDeps } from '../cli/deps.js';
import { ticketShow } from '../cli/commands/core.js';
import { AGENTS } from '../config/loader.js';
import { ACTION_TYPES } from '../config/schemas.js';
import { getBusiness } from '../db/entities.js';
import { PlatformError } from '../errors.js';
import { operations, runOperation } from './operations.js';
import { overview, records } from './data.js';

const hash = (s: string) => createHash('sha256').update(s).digest();
const assets = new URL('../../sites/dashboard/', import.meta.url);

export function buildDashboard(
  deps: CliDeps,
  token: string,
  commandEnv: NodeJS.ProcessEnv = process.env,
) {
  if (token.length < 24) throw new Error('DASHBOARD_TOKEN needs at least 24 characters');
  const query = z.object({
    business: z
      .string()
      .min(1)
      .max(128)
      .refine((slug) => deps.config.businesses().includes(slug)),
  });
  const expected = hash('Bearer ' + token);
  const app = Fastify({ bodyLimit: 256 * 1024 });
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
    if (['/', '/app.js', '/app.css'].includes(req.routeOptions.url ?? '')) return;
    if (!timingSafeEqual(hash(req.headers.authorization ?? ''), expected))
      return reply.code(401).send({ error: 'Sign in with the owner token.' });
    const origin = req.headers.origin;
    if (origin && !['http://' + req.headers.host, 'https://' + req.headers.host].includes(origin))
      return reply.code(403).send({ error: 'Cross-origin request refused.' });
  });
  for (const [route, file, mime] of [
    ['/', 'index.html', 'text/html'],
    ['/app.js', 'app.js', 'text/javascript'],
    ['/app.css', 'app.css', 'text/css'],
  ]) {
    app.get(route, async (_req, reply) =>
      reply.type(mime).send(await readFile(new URL(file, assets))),
    );
  }
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof z.ZodError)
      return reply.code(400).send({ error: 'Invalid request fields.' });
    if (err instanceof PlatformError) return reply.code(400).send({ error: err.message });
    if (
      err instanceof Error &&
      'statusCode' in err &&
      typeof err.statusCode === 'number' &&
      err.statusCode < 500
    )
      return reply.code(err.statusCode).send({ error: 'Invalid request.' });
    req.log.error(err);
    return reply
      .code(500)
      .send({ error: 'Request failed. Check the database and service configuration.' });
  });
  app.get('/api/workspaces', async () => {
    const active = (await deps.db.query('select slug,name from businesses order by name')).rows;
    return {
      workspaces: deps.config.businesses().map((slug) => ({
        slug,
        name: active.find((b) => b.slug === slug)?.name ?? slug,
        active: active.some((b) => b.slug === slug),
      })),
      operations,
      actionTypes: ACTION_TYPES,
    };
  });
  app.get('/api/overview', async (req) => {
    const { business } = query.parse(req.query);
    return {
      ...(await overview(deps, business)),
      ticketTypes: Object.fromEntries(
        AGENTS.map((a) => [a, Object.keys(deps.config.agentModels(business, a))]),
      ),
      repos: Object.keys(deps.config.repos(business)),
    };
  });
  app.get('/api/records', async (req) => {
    const q = query
      .extend({
        view: z.string(),
        search: z.string().max(200).default(''),
        page: z.coerce.number().int().min(0).max(100000).default(0),
        status: z.string().max(40).default(''),
      })
      .parse(req.query);
    return records(deps, q.business, q.view, q.search, q.page, q.status);
  });
  app.get('/api/ticket', async (req) => {
    const { business, id } = query.extend({ id: z.string().min(1) }).parse(req.query);
    const data = await ticketShow(deps, id);
    if (data.business !== business)
      throw new PlatformError('not_found', 'Ticket outside this workspace');
    return data;
  });
  app.get('/api/artifact', async (req) => {
    const { business, id } = query.extend({ id: z.string().uuid() }).parse(req.query);
    const b = await getBusiness(deps.db, business);
    const artifact = (
      await deps.db.query('select path from artifacts where id=$1 and business_id=$2', [id, b.id])
    ).rows[0];
    if (!artifact) throw new PlatformError('not_found', 'Unknown artifact');
    const base = await realpath(join(deps.dataDir, 'artifacts', business));
    const file = await realpath(join(deps.dataDir, artifact.path));
    if (!file.startsWith(base + sep) || (await stat(file)).size > 1024 * 1024)
      throw new PlatformError('bad_args', 'Artifact unavailable for preview');
    return { content: await readFile(file, 'utf8') };
  });
  let busy = false;
  app.post('/api/operations', async (req, reply) => {
    if (busy)
      return reply
        .code(409)
        .send({ error: 'An operation is already running. Wait for it to finish.' });
    const q = query
      .extend({
        id: z.string().max(80),
        values: z.record(z.string(), z.union([z.string(), z.boolean()])),
      })
      .strict()
      .parse(req.body);
    busy = true;
    try {
      return { result: await runOperation(deps, q.business, q.id, q.values, commandEnv) };
    } finally {
      busy = false;
    }
  });
  return app;
}
export async function startDashboard(deps: CliDeps, commandEnv: NodeJS.ProcessEnv = process.env) {
  const configured = process.env.DASHBOARD_TOKEN;
  const token = configured || randomBytes(32).toString('base64url');
  const app = buildDashboard(deps, token, commandEnv);
  const address = await app.listen({
    host: process.env.DASHBOARD_HOST || '127.0.0.1',
    port: Number(process.env.DASHBOARD_PORT || 4310),
  });
  console.log('Countersign dashboard listening at ' + address);
  if (!configured) console.log('Temporary dashboard owner token: ' + token);
  await new Promise<void>((resolve) => {
    const stop = () => {
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
      resolve();
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  });
  await app.close();
  await deps.close();
}
