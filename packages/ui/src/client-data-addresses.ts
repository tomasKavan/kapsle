import type { ApiAddressDecl } from '@kapsle/ws-kit';

/** The addresses of the client data (34 §5). The two without a key list the names of the keys. */
export const clientDataAddresses: readonly ApiAddressDecl[] = [
  { pattern: '$ext.inspector.user', methods: ['GET'], self: true },
  { pattern: '$ext.inspector.user.*', methods: ['GET', 'SET', 'SUBSCRIBE'], self: true },
  { pattern: '$ext.inspector.shared', methods: ['GET'], access: { read: 'view' } },
  {
    pattern: '$ext.inspector.shared.*',
    methods: ['GET', 'SET', 'SUBSCRIBE'],
    access: { read: 'view', write: 'administer' },
  },
];
