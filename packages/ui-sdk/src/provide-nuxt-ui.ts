import type { App, Component } from 'vue';

const isComponent = (it: unknown): it is Component => typeof it === 'object' && it !== null;

/**
 * Gives the components of Nuxt UI to the kit, which finds them by name: an import of `@nuxt/ui` here
 * would fail in Node, where that name is a module for Nuxt. For the page that mounts modules.
 *
 * @param nuxtUi the shared library: `await import('@nuxt/ui')`
 */
export function provideNuxtUi(app: App, nuxtUi: object): void {
  for (const [name, it] of Object.entries(nuxtUi)) {
    if (isComponent(it)) app.component(name, it);
  }
}
