import type { Configurable, Issue } from '@kapsle/module-sdk';
import { wsExtensionKind } from '@kapsle/ws-kit';

import type { WsApiConfig } from './ws-api-config.js';

const issue = (path: Issue['path'], rule: string, en: string): Issue => ({
  path,
  code: 'rule',
  rule,
  message: { en },
});

/** Exactly one extension decides who may connect, and it has the `publicUrl` it needs (33 §7.1). */
export const wsApiRules: NonNullable<Configurable<WsApiConfig>['rules']> = (
  { publicUrl },
  nested,
) => {
  // `ws-extension` is the only kind this config nests; its guard gives back the full type
  const extensions = nested.map(({ use, plugin }) => ({
    use,
    descriptor: wsExtensionKind.guard(plugin, use),
  }));
  const issues: Issue[] = [];

  const deciding = extensions.filter(({ descriptor }) => descriptor.role === 'auth');
  if (deciding.length === 0) {
    const message =
      'No extension decides who may connect. Add one that does, or `public` to let everyone in';
    issues.push(issue(['extensions'], 'no-auth-extension', message));
  } else if (deciding.length > 1) {
    const names = deciding.map(({ use }) => `\`${use}\``).join(', ');
    const message = `Only one extension may decide who may connect, here it is ${names}`;
    issues.push(issue(['extensions'], 'many-auth-extensions', message));
  }

  const needing = extensions.find(({ descriptor }) => descriptor.needsPublicUrl === true);
  if (needing !== undefined && publicUrl === undefined) {
    const message = `The extension \`${needing.use}\` needs \`publicUrl\``;
    issues.push(issue(['publicUrl'], 'needs-public-url', message));
  }
  return issues;
};
