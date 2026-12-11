import { useQuery } from '@tanstack/react-query';
import { callApi } from './api';

export const useMe = () => useQuery({ queryKey: ['me'], queryFn: () => callApi('me') });

export const keys = {
  messages: (tenantId: string, mailboxId: string, folder: string) =>
    ['messages', tenantId, mailboxId, folder] as const,
  message: (tenantId: string, mailboxId: string, id: string) =>
    ['message', tenantId, mailboxId, id] as const,
  thread: (tenantId: string, mailboxId: string, threadId: string) =>
    ['thread', tenantId, mailboxId, threadId] as const,
  search: (tenantId: string, q: string) => ['search', tenantId, q] as const,
};
