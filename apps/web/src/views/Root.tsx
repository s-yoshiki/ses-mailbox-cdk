import { Outlet } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { completeLoginIfRedirected, isSignedIn, login } from '../lib/auth';
import { loadConfig } from '../lib/config';

/** Signs the visitor in before anything else is shown. Nothing here is public. */
export function Root() {
  const [state, setState] = useState<'checking' | 'ready' | { error: string }>('checking');

  useEffect(() => {
    (async () => {
      const config = await loadConfig();
      document.title = config.siteName;
      await completeLoginIfRedirected();
      if (!isSignedIn()) await login();
      setState('ready');
    })().catch((error: unknown) => setState({ error: String(error) }));
  }, []);

  if (state === 'checking') return <p className="notice">サインインしています…</p>;
  if (typeof state === 'object') {
    return (
      <div className="notice">
        <p>サインインできませんでした。</p>
        <pre>{state.error}</pre>
        <button onClick={() => void login()}>もう一度サインイン</button>
      </div>
    );
  }
  return <Outlet />;
}
