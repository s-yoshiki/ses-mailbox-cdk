import type { Context } from 'hono';
import type { z } from 'zod';
import { ApiError } from './errors';

export async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new ApiError(400, 'invalid_json');
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new ApiError(
      422,
      'invalid_request',
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '),
    );
  }
  return result.data;
}
