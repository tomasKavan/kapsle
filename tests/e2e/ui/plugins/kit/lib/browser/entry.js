export default {
  routes: [
    { path: '', component: () => import('./components.js') },
    { path: 'list-detail', component: () => import('./list-detail.js') },
    { path: 'slideover', component: () => import('./slideover.js') },
  ],
};
