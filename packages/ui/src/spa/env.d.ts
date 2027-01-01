declare module 'virtual:kapsle-ui.css';

// For tools that do not read `.vue` files, eslint for one; `vue-tsc` takes the types of the file.
declare module '*.vue' {
  import type { Component } from 'vue';

  const component: Component;
  export default component;
}
