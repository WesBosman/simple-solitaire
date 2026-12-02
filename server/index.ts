import { Hono } from 'hono'
import { serveStatic } from 'hono/bun'
import { logger } from 'hono/logger'
import { eq, sql } from 'drizzle-orm'
import { db } from './db'
import { games } from './schema'

const app = new Hono()

app.use('*', logger())

app.post('/api/games', async (c) => {
  const [game] = await db
    .insert(games)
    .values({ startedAt: new Date() })
    .returning({ id: games.id })
  return c.json({ id: game.id }, 201)
})

app.post('/api/games/:id/end', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'invalid id' }, 400)

  const body = await c.req.json().catch(() => null)
  if (!body) return c.json({ error: 'invalid body' }, 400)

  const { won, moveCount } = body as { won?: boolean; moveCount?: number }

  await db
    .update(games)
    .set({
      endedAt: new Date(),
      won: won ?? false,
      moveCount: typeof moveCount === 'number' ? moveCount : null,
    })
    .where(eq(games.id, id))

  return c.json({ ok: true })
})

app.get('/api/stats', async (c) => {
  const [row] = await db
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

app.use('/*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next()
  return serveStatic({ root: './' })(c, next)
})

const port = Number(process.env.PORT ?? 3000)
console.log(`Listening on http://localhost:${port}`)

export default { port, fetch: app.fetch }
