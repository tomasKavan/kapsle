import { useInspector } from '@kapsle/ui-sdk';
import { h, ref } from 'vue';

/** Relay 1 of the simulated unit. */
const RELAY = 'ext1:1.unipi.ro.01';

/** Its page has a title, two actions and a banner. */
const Desk = {
  setup() {
    const host = useInspector();
    const added = ref(0);
    const exported = ref(0);
    const relay = ref();
    host.page.title({ en: 'All desks' });
    host.page.actions([
      { id: 'export', label: { en: 'Export' }, run: () => exported.value++ },
      { id: 'add', label: { en: 'Add desk' }, primary: true, run: () => added.value++ },
    ]);
    host.page.banner({ tone: 'warning', text: { en: 'The desks are from yesterday' } });
    host.client.subscribe(RELAY, ({ value }) => {
      if (value !== undefined) relay.value = value;
    });
    // plain buttons: the host must disable these too
    const button = (label, onClick) => h('button', { type: 'button', onClick }, label);
    return () =>
      h('section', [
        h('p', `Added ${added.value}, exported ${exported.value}`),
        h('p', `The lamp is ${{ true: 'on', false: 'off' }[relay.value] ?? 'unknown'}`),
        button('Switch the lamp', () => void host.client.set(RELAY, !relay.value)),
        button('Open drawer', () => host.nav.to('drawers/top')),
      ]);
  },
};

const Drawers = { render: () => h('p', 'Every drawer') };

/** Below another view: it has a crumb, and neither actions nor a banner. */
const Drawer = {
  setup() {
    const host = useInspector();
    host.page.title({ en: 'Top drawer' });
    host.page.crumbs([{ label: { en: 'Drawers' }, to: 'drawers' }]);
    return () => h('p', 'Two pencils');
  },
};

export default {
  routes: [
    { path: '', component: () => Promise.resolve(Desk) },
    { path: 'drawers', component: () => Promise.resolve(Drawers) },
    { path: 'drawers/top', component: () => Promise.resolve(Drawer) },
  ],
};
