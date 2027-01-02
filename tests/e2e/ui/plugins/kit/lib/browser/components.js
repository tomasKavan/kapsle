import {
  ActionButton,
  CodeBlock,
  GatingMarker,
  ItemList,
  KeyValue,
  LiveDot,
  PageBlock,
  StatusBadge,
  ValueCell,
} from '@kapsle/ui-sdk';
import { h, ref } from 'vue';

/** A named region around a component, by which a test finds it. */
const part = (name, ...children) => h('section', { 'aria-label': name }, children);

const MESSAGE = `{
  "id": "7",
  "method": "CALL"
}`;

export default {
  setup() {
    const clicks = ref(0);
    const busy = ref(undefined);
    const opened = ref('nothing');
    const level = ref(40);
    const count = () => {
      clicks.value += 1;
    };
    const apply = () => {
      count();
      busy.value = 'Applying…';
    };

    return () =>
      h(PageBlock, () => [
        h('h2', 'Components'),

        part(
          'badges',
          ['running', 'degraded', 'down', 'staged', 'warming up'].map((word) =>
            h(StatusBadge, { key: word, word }),
          ),
        ),

        // the names do not tell the states: a test reads them from the dots
        ...['live', 'stale', 'unreachable', 'never-read'].map((state, i) =>
          part(`dot ${i + 1}`, h(LiveDot, { state })),
        ),

        part(
          'gates',
          h(GatingMarker, { gate: { kind: 'privilege', privilege: 'manage' } }),
          h(GatingMarker, { gate: { kind: 'pin' } }),
          h(GatingMarker, { gate: { kind: 'mutates' } }),
          h(GatingMarker, { gate: { kind: 'read-only' } }),
        ),

        part(
          'buttons',
          h('p', `Clicks: ${clicks.value}`),
          h(ActionButton, { label: 'Count', look: 'outline', onClick: count }),
          h(ActionButton, { label: 'Apply', busy: busy.value, onClick: apply }),
          h(ActionButton, {
            label: 'Calibrate',
            disabled: { kind: 'privilege', privilege: 'administer' },
            onClick: count,
          }),
          h(ActionButton, {
            label: 'Discard',
            disabled: { kind: 'text', text: 'Nothing has changed' },
            onClick: count,
          }),
        ),

        part('fresh value', h(ValueCell, { value: 6.2, unit: 'V' })),
        part('stale value', h(ValueCell, { value: 21.4, unit: '°C', stale: true })),
        part('unknown value', h(ValueCell, { value: null, unit: 'V' })),
        part('unknown stale value', h(ValueCell, { value: undefined, unit: 'V', stale: true })),
        part('narrow digits', h(ValueCell, { value: 1111 })),
        part('wide digits', h(ValueCell, { value: 8888 })),
        part('changing value', h(ValueCell, { value: level.value })),
        h('button', { type: 'button', onClick: () => (level.value += 1) }, 'Change the value'),

        part(
          'facts',
          h(
            KeyValue,
            {
              items: [
                { key: 'type', label: 'Type', value: 'dali' },
                { key: 'address', label: 'Address', value: 'ext1:1.ao.1', mono: true },
                { key: 'state', label: 'State' },
              ],
            },
            { state: () => h(StatusBadge, { word: 'running' }) },
          ),
        ),

        part(
          'list',
          h('p', `Opened: ${opened.value}`),
          h(ItemList, {
            items: [
              { id: 'ext1', title: 'Boiler room', meta: 'extension · driver-kit', state: 'live' },
              { id: 'dali1', title: 'Hall lights', meta: 'dali · plugin', state: 'unreachable' },
            ],
            onOpen: (id) => {
              opened.value = id;
            },
          }),
        ),

        part('code', h(CodeBlock, { text: MESSAGE })),
        h('label', ['Paste here', h('textarea')]),
      ]);
  },
};
