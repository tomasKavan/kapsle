import { arrayForm, controls, deviceForm, recordForm } from './forms.js';

const view = (path, component) => ({ path, component: () => Promise.resolve(component) });

export default {
  routes: [
    view('', deviceForm),
    view('array', arrayForm),
    view('record', recordForm),
    view('controls', controls),
  ],
};
