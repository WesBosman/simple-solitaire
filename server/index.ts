// Local development server (Bun + SQLite). Production runs on Cloudflare
// Workers instead: see server/worker.ts and wrangler.jsonc.
import { Hono } from 'hono'
import { serveStatic } from 'hono/bun'
import { logger } from 'hono/logger'
import { etag } from 'hono/etag'
import { db } from './db'
import { createApi } from './app'

const app = new Hono()

app.use('*', logger())
app.route('/', createApi(() => db))

// Static files: browsers must check for a newer copy on every load, so a
// change shows up straight away; the ETag makes an unchanged file a cheap 304.
// (Cloudflare's static assets behave the same way in production.)
const staticEtag = etag()
app.use('/*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next()
  await next()
  if (c.res.ok || c.res.status === 304) c.header('Cache-Control', 'no-cache')
})
app.use('/*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next()
  return staticEtag(c, next)
})
app.use('/*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next()
  return serveStatic({ root: './' })(c, next)
})

const port = Number(process.env.PORT ?? 3000)
console.log(`Listening on http://localhost:${port}`)

export default { port, fetch: app.fetch }
