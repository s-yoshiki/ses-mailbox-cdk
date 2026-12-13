import { Hono } from 'hono';
import type { ApiDeps } from './deps';
import { ApiError } from './errors';
import { messageRoutes } from './message-routes';
import { tenantRoutes } from './tenant-routes';

/**
 * The API. Every route sits under `/api`, needs a signed-in user, and names its tenant in the URL;
 * what the caller may do is decided from their membership in that tenant, never from the request.
 */
export function createApp(deps: ApiDeps): Hono {
  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: error.code, message: error.message }, error.status);
    }
    console.error(JSON.stringify({ msg: 'unhandled', error: String(error) }));
    return c.json({ error: 'internal_error' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  // Nothing here is meant to be cached by a browser or a shared cache.
  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  tenantRoutes(app, deps);
  messageRoutes(app, deps);
  return app;
}
