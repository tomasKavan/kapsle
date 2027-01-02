import { openPanel, SlideoverStack } from '@kapsle/ui-sdk';
import { h, ref } from 'vue';

const DEVICE = { id: 'device', title: 'Output 1' };
const SETTINGS = { id: 'settings', title: 'Unit settings' };

export default {
  setup() {
    const panels = ref([]);
    const open = (panel) => {
      const opened = openPanel(panels.value, panel);
      if (opened.ok) panels.value = opened.panels;
    };
    const button = (label, panel) =>
      h('button', { type: 'button', onClick: () => open(panel) }, label);
    return () => [
      h('h1', 'Outputs'),
      button('Open the output', DEVICE),
      h(
        SlideoverStack,
        {
          panels: panels.value,
          'onUpdate:panels': (next) => {
            panels.value = next;
          },
        },
        {
          device: () => [h('p', 'Mode: voltage'), button('Open the settings', SETTINGS)],
          'device-footer': () => h('button', { type: 'button' }, 'Reset'),
          settings: () => [h('p', 'Pulse: 50 ms'), h('label', ['Unit name', h('input')])],
          'settings-footer': () => h('button', { type: 'button' }, 'Save'),
        },
      ),
    ];
  },
};
