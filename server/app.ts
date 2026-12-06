import { Hono } from 'hono'
import { eq, sql } from 'drizzle-orm'
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import { games } from './schema'

/** Any Drizzle SQLite database: bun:sqlite locally, D1 on Cloudflare. */
export type Db = BaseSQLiteDatabase<'sync' | 'async', any, any>

/**
 * The stats API. The same routes run under Bun (server/index.ts) and on
 * Cloudflare Workers (server/worker.ts); only the database differs.
 */
export function createApi(getDb: (c: any) => Db) {
  const api = new Hono()

  api.post('/api/games', async (c) => {
    const [game] = await getDb(c)
      .insert(games)
      .values({ startedAt: new Date() })
      .returning({ id: games.id })
    return c.json({ id: game.id }, 201)
  })

  api.post('/api/games/:id/end', async (c) => {
    const id = Number(c.req.param('id'))
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid id' }, 400)

    const body = await c.req.json().catch(() => null)
    if (!body) return c.json({ error: 'invalid body' }, 400)

    const { won, moveCount } = body as { won?: boolean; moveCount?: number }

    await getDb(c)
      .update(games)
      .set({
        endedAt: new Date(),
        won: won ?? false,
        moveCount: typeof moveCount === 'number' ? moveCount : null,
      })
      .where(eq(games.id, id))

    return c.json({ ok: true })
  })

  api.get('/api/stats', async (c) => {
    const [row] = await getDb(c)
      .select({
        total: sql<number>`count(*)`,
        won: sql<number>`coalesce(sum(${games.won}), 0)`,
        avgMoves: sql<number | null>`avg(${games.moveCount})`,
      })
      .from(games)

    return c.json({
      total: row.total,
      won: row.won,
      avgMoves: row.avgMoves === null ? null : Math.round(row.avgMoves),
    })
  })

  return api
}
