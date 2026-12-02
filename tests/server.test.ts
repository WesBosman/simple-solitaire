import { beforeAll, describe, expect, test } from 'bun:test';

process.env.DATABASE_PATH = ':memory:';
let app: { fetch: (req: Request) => Response | Promise<Response> };

beforeAll(async () => {
  app = (await import('../server/index')).default;
});

const call = (method: string, path: string, body?: unknown) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );

describe('game API', () => {
  test('POST /api/games creates a game and returns its id', async () => {
    const a = await call('POST', '/api/games');
    const b = await call('POST', '/api/games');
    expect(a.status).toBe(201);
    const { id: idA } = await a.json();
    const { id: idB } = await b.json();
    expect(Number.isInteger(idA)).toBe(true);
    expect(idB).toBe(idA + 1);
  });

  test('POST /api/games/:id/end rejects bad ids and bodies', async () => {
    expect((await call('POST', '/api/games/abc/end', { won: true })).status).toBe(400);
    expect((await call('POST', '/api/games/0/end', { won: true })).status).toBe(400);
    expect((await call('POST', '/api/games/1.5/end', { won: true })).status).toBe(400);
    expect((await call('POST', '/api/games/1/end', 'not json')).status).toBe(400);
  });

  test('ending games is reflected in /api/stats', async () => {
    const before = await (await call('GET', '/api/stats')).json();

    const { id: won } = await (await call('POST', '/api/games')).json();
    const { id: lost } = await (await call('POST', '/api/games')).json();
    const { id: abandoned } = await (await call('POST', '/api/games')).json();

    const end = await call('POST', `/api/games/${won}/end`, { won: true, moveCount: 100 });
    expect(end.status).toBe(200);
    expect(await end.json()).toEqual({ ok: true });
    await call('POST', `/api/games/${lost}/end`, { moveCount: 'lots' }); // won defaults to false, bad count -> null
    void abandoned;

    const stats = await (await call('GET', '/api/stats')).json();
    expect(stats.total).toBe(before.total + 3);
    expect(stats.won).toBe(before.won + 1);
    // Only games with a recorded move count contribute to the average.
    expect(stats.avgMoves).toBe(100);
  });

  test('static files must be revalidated, and unchanged ones return 304', async () => {
    const res = await call('GET', '/styles.css');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const tag = res.headers.get('etag');
    expect(tag).toBeTruthy();

    const again = await app.fetch(
      new Request('http://localhost/styles.css', { headers: { 'if-none-match': tag! } }),
    );
    expect(again.status).toBe(304);
  });

  test('API responses are not marked for revalidation', async () => {
    const res = await call('GET', '/api/stats');
    expect(res.headers.get('cache-control')).toBeNull();
  });

  test('serves the game page for non-API paths', async () => {
    const res = await call('GET', '/index.html');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('id="game"');
  });
});
