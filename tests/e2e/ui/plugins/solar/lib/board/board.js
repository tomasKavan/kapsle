import { useInspector } from '@kapsle/ui-sdk';
import { UButton } from '@nuxt/ui';
import { h, ref } from 'vue';

/** Relay 2 of the simulated unit: only this view subscribes it. */
const RELAY = 'ext1:1.unipi.ro.02';

export default {
  setup() {
    const host = useInspector();
    const clicks = ref(0);
    const relay = ref('unknown');
    host.client.subscribe(RELAY, ({ value }) => {
      if (value !== undefined) relay.value = 'known';
    });
    return () =>
      h('section', [
        h('h1', { class: 'acme-board-title' }, `Board of ${host.instance.id}`),
        h('p', `Peak ${host.instance.config.peakKw} kW`),
        h('p', `Relay ${relay.value}`),
        h(UButton, { color: 'primary', variant: 'solid', onClick: () => clicks.value++ }, () => [
          `Clicked ${clicks.value}`,
        ]),
        h('button', { type: 'button', onClick: () => host.nav.to('history?range=7d') }, 'History'),
      ]);
  },
};
