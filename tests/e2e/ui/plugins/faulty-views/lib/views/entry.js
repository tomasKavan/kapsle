import { useInspector } from '@kapsle/ui-sdk';
import { h, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterView, useRoute } from 'vue-router';

/** Relay 2 of the simulated unit: only these views subscribe it. */
const RELAY = 'ext1:1.unipi.ro.02';

const fail = (message) => {
  throw new Error(message);
};
const button = (label, onClick) => h('button', { type: 'button', onClick }, label);

/** Sets every part of the page. */
function fillPage({ page }, run = () => undefined) {
  page.title({ en: 'Shelf three' });
  page.crumbs([{ label: { en: 'Shelves' }, to: 'fine' }]);
  page.actions([{ id: 'dust', label: { en: 'Dust off' }, run }]);
  page.banner({ tone: 'warning', text: { en: 'The shelf is loose' } });
}

const Fine = { render: () => h('p', 'All is fine') };

const InSetup = {
  setup() {
    fillPage(useInspector());
    fail('no shelf today');
  },
};

/** Works until the button is clicked. */
const InRender = {
  setup() {
    const host = useInspector();
    const isBroken = ref(false);
    const relay = ref('unknown');
    fillPage(host);
    host.client.subscribe(RELAY, ({ value }) => {
      if (value !== undefined) relay.value = 'known';
    });
    return () => {
      if (isBroken.value) fail('the shelf fell');
      return h('section', [
        h('p', `Relay ${relay.value}`),
        button('Break', () => {
          isBroken.value = true;
        }),
      ]);
    };
  },
};

const around = (inner) => ({ render: () => h('section', [h('p', 'Around it'), h(inner)]) });

const WrongTitle = {
  setup() {
    useInspector().page.title({ cs: 'Police' });
    return () => h('p', 'A view without a title');
  },
};

const Handler = {
  setup() {
    const counted = ref(0);
    const watched = ref(0);
    watch(watched, () => fail('nothing to watch'));
    return () =>
      h('section', [
        h('p', `Counted ${counted.value}`),
        button('Count', () => counted.value++),
        button('Open drawer', () => fail('no such drawer')),
        button('Watch', () => watched.value++),
      ]);
  },
};

const Mounted = {
  setup() {
    onMounted(() => fail('no place to mount'));
    return () => h('p', 'Mounted all the same');
  },
};

const Unmounted = {
  setup() {
    const host = useInspector();
    onUnmounted(() => fail('no way out'));
    return () => button('Leave', () => host.nav.to('fine'));
  },
};

const Action = {
  setup() {
    fillPage(useInspector(), () => fail('no duster'));
    return () => h('p', 'A dusty shelf');
  },
};

const Outer = {
  setup() {
    useInspector().page.title({ en: 'The outer view' });
    return () => h('section', [h('p', 'Around the inner view'), h(RouterView)]);
  },
};

let opened = 0;
const Once = {
  setup() {
    opened += 1;
    if (opened === 1) fail('not at the first try');
    return () => h('p', 'Opened at the second try');
  },
};

/** The router keeps the view when only the query changes, so it throws in its render. */
const Query = {
  setup() {
    const host = useInspector();
    const route = useRoute();
    return () => {
      const { shelf } = route.query;
      if (shelf === undefined) fail('which shelf?');
      return h('section', [
        h('p', `Shelf number ${shelf}`),
        button('No shelf', () => host.nav.to('query')),
      ]);
    };
  },
};

const view = (path, component, children = []) => ({
  path,
  component: () => Promise.resolve(component),
  children,
});

export default {
  routes: [
    view('fine', Fine),
    view('setup', InSetup),
    view('render', InRender),
    view('inner-setup', around(InSetup)),
    view('inner-render', around(InRender)),
    view('wrong-title', WrongTitle),
    view('handler', Handler),
    view('mounted', Mounted),
    view('unmounted', Unmounted),
    view('action', Action),
    view('outer', Outer, [view('inner', InSetup)]),
    view('once', Once),
    view('query', Query),
  ],
};
