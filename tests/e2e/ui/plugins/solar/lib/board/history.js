import { useInspector } from '@kapsle/ui-sdk';
import { h } from 'vue';
import { useRoute } from 'vue-router';

export default {
  setup() {
    const host = useInspector();
    const route = useRoute();
    return () =>
      h('section', [
        h('h1', `History of ${host.instance.id}`),
        h('p', `Range ${route.query.range}`),
      ]);
  },
};
