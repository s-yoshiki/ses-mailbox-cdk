export type DnsRecord = { type: 'CNAME' | 'MX' | 'TXT'; name: string; value: string };

/** What it takes to start receiving and sending for a domain. */
export interface DomainProvisioner {
  /**
   * Creates the SES identity (DKIM, MAIL FROM), makes the domain receive into the mailbox, and
   * writes the DNS records when the domain is in the managed hosted zone. Returns the records so
   * that a domain managed elsewhere can add them by hand. Safe to call again.
   */
  provision(domain: string): Promise<{ records: DnsRecord[]; managed: boolean }>;
  /** Whether SES has verified the domain's DKIM. */
  isVerified(domain: string): Promise<boolean>;
}

/** Creates or finds a user who can sign in, by e-mail address. */
export interface UserDirectory {
  /** Returns the user's `sub`. Sends the invitation e-mail when the user is new. */
  invite(email: string): Promise<{ userId: string; created: boolean }>;
}
