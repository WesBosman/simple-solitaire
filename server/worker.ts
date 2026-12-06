// Production: Cloudflare Workers. Requests for /api/* run here, against the
// D1 database bound as DB; everything else is a static file Cloudflare serves
// straight from the assets listed in wrangler.jsonc.
import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'
import { createApi } from './app'

type Env = {
  DB: Parameters<typeof drizzle>[0]
  ASSETS: { fetch: (req: Request) => Promise<Response> }
}

const api = createApi((c) => drizzle((c.env as Env).DB, { schema }))

// Anything that isn't an API route falls through to the static files.
api.all('*', (c) => (c.env as Env).ASSETS.fetch(c.req.raw))

export default api
