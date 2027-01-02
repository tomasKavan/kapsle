import { h } from 'vue';
import { useRoute } from 'vue-router';

const Status = { render: () => h('h1', 'Status') };
const Details = {
  setup() {
    const route = useRoute();
    return () => h('section', [h('h1', 'Status details'), h('p', `Tab ${route.query.tab}`)]);
  },
};

export default {
  routes: [
    { path: '', component: () => Promise.resolve(Status) },
    { path: 'details', component: () => Promise.resolve(Details) },
  ],
};
