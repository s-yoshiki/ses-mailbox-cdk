import { z } from 'zod';

const domain = z
  .string()
  .regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'must be a lower-case domain name');

/**
 * Everything that differs between deployments. Nothing here is a secret, and no domain, account
 * or region is written in code: another deployment is another JSON file in `config/`.
 */
const ConfigSchema = z
  .object({
    account: z.string().regex(/^\d{12}$/),
    /** The region of the stacks that are not SES. */
    region: z.string(),
    /** The region SES receives and sends in. Defaults to `region`; set it where `region` has no SES receiving. */
    sesRegion: z.string().optional(),
    /** The Route53 hosted zone that may be written to. Domains outside it are not managed. */
    hostedZone: z.object({ name: domain, id: z.string().min(1) }),
    /** Where the web UI will be served (a later phase). Must be inside the hosted zone. */
    webDomain: domain,
    /** Tenants' first receiving domains. More are added at run time. Each is inside the hosted zone. */
    bootstrapDomains: z.array(domain).min(1),
    /** The label under each domain that takes bounces (`bounce.<domain>`). */
    mailFromSubdomain: z.string().default('bounce'),
    dmarcPolicy: z.enum(['none', 'quarantine', 'reject']).default('none'),
    site: z.object({ name: z.string().min(1) }),
    /** Where alarms and budget notices go. Without it the alarms still exist, but nobody is told. */
    alertEmail: z.email().optional(),
    /** A monthly cost budget in USD (needs `alertEmail`). */
    monthlyBudgetUsd: z.number().positive().optional(),
  })
  .superRefine((config, ctx) => {
    const inZone = (name: string) =>
      name === config.hostedZone.name || name.endsWith(`.${config.hostedZone.name}`);
    if (config.sesRegion && config.sesRegion !== config.region) {
      ctx.addIssue({
        code: 'custom',
        message:
          "sesRegion must equal region: the ingest Lambda reads SES's queue in its own region",
      });
    }
    for (const name of [config.webDomain, ...config.bootstrapDomains]) {
      if (!inZone(name)) {
        ctx.addIssue({
          code: 'custom',
          message: `${name} is not inside the hosted zone ${config.hostedZone.name}`,
        });
      }
    }
  });

export type Config = z.infer<typeof ConfigSchema>;

export const parseConfig = (input: unknown): Config => ConfigSchema.parse(input);
