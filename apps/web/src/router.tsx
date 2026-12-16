import {
  createRootRoute,
  lazyRouteComponent,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { Home } from './views/Home';
import { Root } from './views/Root';

const rootRoute = createRootRoute({ component: Root });

const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: Home });

export type MailboxSearch = {
  m?: string | undefined;
  compose?: 'new' | 'reply' | undefined;
  q?: string | undefined;
};

const mailboxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t/$tenantId/m/$mailboxId/$folder',
  validateSearch: (search: Record<string, unknown>): MailboxSearch => ({
    m: typeof search.m === 'string' ? search.m : undefined,
    q: typeof search.q === 'string' && search.q.trim() ? search.q : undefined,
    compose: search.compose === 'new' || search.compose === 'reply' ? search.compose : undefined,
  }),
  component: lazyRouteComponent(() => import('./views/MailboxPage'), 'MailboxPage'),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/t/$tenantId/settings/$tab',
  component: lazyRouteComponent(() => import('./views/SettingsPage'), 'SettingsPage'),
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([homeRoute, mailboxRoute, settingsRoute]),
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
