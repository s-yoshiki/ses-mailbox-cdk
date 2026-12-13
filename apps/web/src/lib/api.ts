import { ENDPOINTS, pathOf, type EndpointName } from '@repo/api-contract';
import type { z } from 'zod';
import { getIdToken, login } from './auth';

type Endpoint<N extends EndpointName> = (typeof ENDPOINTS)[N];
export type ApiOutput<N extends EndpointName> = z.output<Endpoint<N>['response']>;
type ApiInput<N extends EndpointName> =
  Endpoint<N> extends { request: infer R extends z.ZodType } ? z.input<R> : never;

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Options<N extends EndpointName> = {
  params?: Record<string, string>;
  query?: Record<string, string | undefined>;
} & (Endpoint<N> extends { request: z.ZodType } ? { body: ApiInput<N> } : { body?: undefined });

/** Calls an endpoint of `@repo/api-contract`, and checks the answer against its schema. */
export async function callApi<N extends EndpointName>(
  name: N,
  options: Options<N> = {} as Options<N>,
): Promise<ApiOutput<N>> {
  const endpoint = ENDPOINTS[name];
  const query = new URLSearchParams(
    Object.entries(options.query ?? {}).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  ).toString();
  const response = await fetch(`${pathOf(name, options.params)}${query ? `?${query}` : ''}`, {
    method: endpoint.method,
    headers: {
      authorization: `Bearer ${await getIdToken()}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  if (response.status === 401) return login();
  const json: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = json as { error?: string; message?: string };
    throw new ApiRequestError(
      response.status,
      error.error ?? 'error',
      error.message ?? error.error ?? response.statusText,
    );
  }
  return endpoint.response.parse(json) as ApiOutput<N>;
}
