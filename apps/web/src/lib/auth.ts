import { loadConfig } from './config';
import { challengeOf, randomString } from './pkce';

type Tokens = { idToken: string; refreshToken: string | undefined; expiresAt: number };

const TOKENS = 'mailbox.tokens';
const PENDING = 'mailbox.pending';

const redirectUri = () => `${location.origin}/`;

const readTokens = (): Tokens | undefined => {
  const raw = sessionStorage.getItem(TOKENS);
  return raw ? (JSON.parse(raw) as Tokens) : undefined;
};

type TokenResponse = { id_token: string; refresh_token?: string; expires_in: number };

function store(response: TokenResponse, previous?: Tokens): Tokens {
  const tokens: Tokens = {
    idToken: response.id_token,
    // A refresh does not return a new refresh token.
    refreshToken: response.refresh_token ?? previous?.refreshToken,
    expiresAt: Date.now() + response.expires_in * 1000,
  };
  sessionStorage.setItem(TOKENS, JSON.stringify(tokens));
  return tokens;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const config = await loadConfig();
  const response = await fetch(`https://${config.cognitoDomain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.userPoolClientId, ...body }),
  });
  if (!response.ok) throw new Error(`token request failed: ${response.status}`);
  return response.json() as Promise<TokenResponse>;
}

/** Sends the browser to Cognito's hosted sign-in (authorization code flow with PKCE). */
export async function login(): Promise<never> {
  const config = await loadConfig();
  const verifier = randomString();
  const state = randomString(16);
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state }));
  const url = new URL(`https://${config.cognitoDomain}/oauth2/authorize`);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: config.userPoolClientId,
    redirect_uri: redirectUri(),
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: await challengeOf(verifier),
    state,
  }).toString();
  location.assign(url);
  return new Promise<never>(() => {});
}

/** Finishes a sign-in when the page was opened by Cognito's redirect. Returns whether it did. */
export async function completeLoginIfRedirected(): Promise<boolean> {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  if (!code) return false;
  const pending = JSON.parse(sessionStorage.getItem(PENDING) ?? 'null') as {
    verifier: string;
    state: string;
  } | null;
  sessionStorage.removeItem(PENDING);
  history.replaceState(null, '', location.pathname);
  // A response that was not asked for by this tab is not accepted.
  if (!pending || pending.state !== params.get('state')) throw new Error('sign-in state mismatch');
  store(
    await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(),
      code_verifier: pending.verifier,
    }),
  );
  return true;
}

/** A valid ID token, refreshed when it is about to expire. Signs in again if there is none. */
export async function getIdToken(): Promise<string> {
  const tokens = readTokens();
  if (tokens && tokens.expiresAt - Date.now() > 60_000) return tokens.idToken;
  if (tokens?.refreshToken) {
    try {
      return store(
        await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
        tokens,
      ).idToken;
    } catch {
      // The refresh token expired or was revoked.
    }
  }
  return login();
}

export const isSignedIn = (): boolean => readTokens() !== undefined;

export async function logout(): Promise<void> {
  sessionStorage.removeItem(TOKENS);
  const config = await loadConfig();
  const url = new URL(`https://${config.cognitoDomain}/logout`);
  url.search = new URLSearchParams({
    client_id: config.userPoolClientId,
    logout_uri: redirectUri(),
  }).toString();
  location.assign(url);
}
