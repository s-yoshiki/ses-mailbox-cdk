import { z } from 'zod';

const ConfigSchema = z.object({
  siteName: z.string(),
  /** The Cognito hosted UI domain, without a scheme. */
  cognitoDomain: z.string(),
  userPoolClientId: z.string(),
});

export type RuntimeConfig = z.infer<typeof ConfigSchema>;

let cached: Promise<RuntimeConfig> | undefined;

/** The deployment's settings, served next to the app so that one build serves any deployment. */
export function loadConfig(): Promise<RuntimeConfig> {
  cached ??= fetch('/config.json', { cache: 'no-store' })
    .then((response) => {
      if (!response.ok) throw new Error(`config.json: ${response.status}`);
      return response.json();
    })
    .then((json) => ConfigSchema.parse(json));
  return cached;
}
