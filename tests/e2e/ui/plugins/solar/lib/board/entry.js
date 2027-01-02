export default {
  routes: [
    { path: '', component: () => import('./board.js') },
    { path: 'history', component: () => import('./history.js') },
  ],
};
