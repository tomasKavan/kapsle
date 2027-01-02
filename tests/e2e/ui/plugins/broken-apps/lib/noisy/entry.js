import { h } from 'vue';

export default {
  routes: [{ path: '', component: () => Promise.resolve({ render: () => h('h1', 'Noisy') }) }],
  background() {
    throw new Error('no inverter');
  },
};
