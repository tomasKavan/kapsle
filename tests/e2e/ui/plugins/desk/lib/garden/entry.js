import { h } from 'vue';

const Garden = { render: () => h('p', 'The garden is green') };

export default { routes: [{ path: '', component: () => Promise.resolve(Garden) }] };
