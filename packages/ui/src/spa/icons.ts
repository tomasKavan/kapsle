/**
 * The bundled icons: name → the inside of a 24 × 24 `<svg>`, drawn as a 2 px stroke (34-02-02 §5).
 * The names are the kit's, and `lucide:<name>` for each icon Nuxt UI uses by default. The latter
 * are from Lucide 1.2.171 of Iconify (https://lucide.dev), ISC.
 */
export const icons: Readonly<Record<string, string>> = {
  overview: "<path d='M22 12h-4l-3 9L9 3l-3 9H2'/>",
  driver:
    "<rect x='4' y='4' width='16' height='16' rx='2'/><rect x='9' y='9' width='6' height='6'/><path d='M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3'/>",
  api: "<path d='M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z'/>",
  config: "<path d='M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6'/>",
  package: "<path d='M21 8l-9-5-9 5v8l9 5 9-5z'/><path d='M3 8l9 5 9-5M12 13v8'/>",
  logs: "<path d='M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'/>",
  console: "<path d='M4 17l6-6-6-6M12 19h8'/>",
  search: "<circle cx='11' cy='11' r='7'/><path d='M21 21l-4.3-4.3'/>",
  menu: "<path d='M4 6h16M4 12h16M4 18h16'/>",
  more: "<circle cx='5' cy='12' r='1'/><circle cx='12' cy='12' r='1'/><circle cx='19' cy='12' r='1'/>",
  'chevron-right': "<path d='M9 18l6-6-6-6'/>",
  'chevron-down': "<path d='M6 9l6 6 6-6'/>",
  alert:
    "<path d='M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'/><path d='M12 9v4M12 17h.01'/>",
  check: "<circle cx='12' cy='12' r='10'/><path d='M9 12l2 2 4-4'/>",
  x: "<circle cx='12' cy='12' r='10'/><path d='M15 9l-6 6M9 9l6 6'/>",
  close: "<path d='M18 6 6 18M6 6l12 12'/>",
  info: "<circle cx='12' cy='12' r='10'/><path d='M12 16v-4M12 8h.01'/>",
  sun: "<circle cx='12' cy='12' r='4'/><path d='M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'/>",
  moon: "<path d='M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z'/>",
  user: "<circle cx='12' cy='8' r='4'/><path d='M4 21a8 8 0 0 1 16 0'/>",
  refresh: "<path d='M21 12a9 9 0 1 1-3-6.7L21 8'/><path d='M21 3v5h-5'/>",
  zap: "<path d='M13 2 3 14h9l-1 8 10-12h-9z'/>",
  lock: "<rect x='3' y='11' width='18' height='11' rx='2'/><path d='M7 11V7a5 5 0 0 1 10 0v4'/>",
  globe:
    "<circle cx='12' cy='12' r='10'/><path d='M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20'/>",
  link: "<path d='M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1'/><path d='M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1'/>",
  unlink:
    "<path d='M18.8 13.2 20.5 11.5a5 5 0 0 0-7-7L11.8 6.2M5.2 10.8 3.5 12.5a5 5 0 0 0 7 7l1.7-1.7M8 2v3M2 8h3M16 22v-3M22 16h-3'/>",
  bulb: "<path d='M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z'/>",
  plus: "<path d='M12 5v14M5 12h14'/>",
  play: "<path d='M6 4l14 8-14 8z'/>",
  eye: "<path d='M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z'/><circle cx='12' cy='12' r='3'/>",
  history: "<path d='M3 12a9 9 0 1 0 3-6.7L3 8'/><path d='M3 3v5h5M12 7v5l3 2'/>",
  download: "<path d='M12 3v12M7 10l5 5 5-5M5 21h14'/>",
  upload: "<path d='M12 21V9M7 14l5-5 5 5M5 3h14'/>",
  filter: "<path d='M22 3H2l8 9.5V19l4 2v-8.5z'/>",
  pin: "<path d='M12 17v5M9 10.8V4h6v6.8l3 3.2H6z'/>",
  key: "<circle cx='7.5' cy='15.5' r='5.5'/><path d='M21 2l-9.6 9.6M15.5 7.5l3 3L22 7l-3-3'/>",
  board:
    "<rect x='2' y='4' width='20' height='16' rx='2'/><path d='M6 8h.01M10 8h.01M6 16h12M14 8h4v4h-4z'/>",
  copy: "<rect x='9' y='9' width='13' height='13' rx='2'/><path d='M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'/>",
  edit: "<path d='M12 20h9'/><path d='M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'/>",
  back: "<path d='M19 12H5M12 19l-7-7 7-7'/>",
  pause:
    "<rect x='6' y='4' width='4' height='16' rx='1'/><rect x='14' y='4' width='4' height='16' rx='1'/>",
  bell: "<path d='M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9'/><path d='M10.3 21a1.9 1.9 0 0 0 3.4 0'/>",
  grid: "<rect x='3' y='3' width='7' height='7' rx='1'/><rect x='14' y='3' width='7' height='7' rx='1'/><rect x='3' y='14' width='7' height='7' rx='1'/><rect x='14' y='14' width='7' height='7' rx='1'/>",
  gear: "<path d='M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z'/><path d='M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'/><path d='M12 2v2M12 22v-2M17 20.66l-1-1.73M11 10.27 7 3.34M20.66 17l-1.73-1M3.34 7l1.73 1M14 12h8M2 12h2M20.66 7l-1.73 1M3.34 17l1.73-1M17 3.34l-1 1.73M11 13.73l-4 6.93'/>",
  logout: "<path d='M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9'/>",
  braces:
    "<path d='M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5a2 2 0 0 0 2 2h1M16 21h1a2 2 0 0 0 2-2v-5a2 2 0 0 1 2-2 2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1'/>",

  'lucide:arrow-down': "<path d='M12 5v14m7-7l-7 7l-7-7'/>",
  'lucide:arrow-left': "<path d='m12 19l-7-7l7-7m7 7H5'/>",
  'lucide:arrow-right': "<path d='M5 12h14m-7-7l7 7l-7 7'/>",
  'lucide:arrow-up': "<path d='m5 12l7-7l7 7m-7 7V5'/>",
  'lucide:arrow-up-right': "<path d='M7 7h10v10M7 17L17 7'/>",
  'lucide:check': "<path d='M20 6L9 17l-5-5'/>",
  'lucide:chevron-down': "<path d='m6 9l6 6l6-6'/>",
  'lucide:chevron-left': "<path d='m15 18l-6-6l6-6'/>",
  'lucide:chevron-right': "<path d='m9 18l6-6l-6-6'/>",
  'lucide:chevron-up': "<path d='m18 15l-6-6l-6 6'/>",
  'lucide:chevrons-left': "<path d='m11 17l-5-5l5-5m7 10l-5-5l5-5'/>",
  'lucide:chevrons-right': "<path d='m6 17l5-5l-5-5m7 10l5-5l-5-5'/>",
  'lucide:circle-alert': "<circle cx='12' cy='12' r='10'/><path d='M12 8v4m0 4h.01'/>",
  'lucide:circle-check': "<circle cx='12' cy='12' r='10'/><path d='m16 9l-5.5 5.5L8 12'/>",
  'lucide:circle-x': "<circle cx='12' cy='12' r='10'/><path d='m15 9l-6 6m0-6l6 6'/>",
  'lucide:copy':
    "<rect width='14' height='14' x='8' y='8' rx='2' ry='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/>",
  'lucide:copy-check':
    "<path d='m12 15l2 2l4-4'/><rect width='14' height='14' x='8' y='8' rx='2' ry='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/>",
  'lucide:ellipsis':
    "<circle cx='12' cy='12' r='1'/><circle cx='19' cy='12' r='1'/><circle cx='5' cy='12' r='1'/>",
  'lucide:eye':
    "<path d='M2.062 12.348a1 1 0 0 1 0-.696a10.75 10.75 0 0 1 19.876 0a1 1 0 0 1 0 .696a10.75 10.75 0 0 1-19.876 0'/><circle cx='12' cy='12' r='3'/>",
  'lucide:eye-off':
    "<path d='M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575a1 1 0 0 1 0 .696a10.8 10.8 0 0 1-1.444 2.49m-6.41-.679a3 3 0 0 1-4.242-4.242'/><path d='M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151a1 1 0 0 1 0-.696a10.75 10.75 0 0 1 4.446-5.143M2 2l20 20'/>",
  'lucide:file':
    "<path d='M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z'/><path d='M14 2v5a1 1 0 0 0 1 1h5'/>",
  'lucide:folder':
    "<path d='M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'/>",
  'lucide:folder-open':
    "<path d='m6 14l1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2'/>",
  'lucide:grip-vertical':
    "<circle cx='9' cy='12' r='1'/><circle cx='9' cy='5' r='1'/><circle cx='9' cy='19' r='1'/><circle cx='15' cy='12' r='1'/><circle cx='15' cy='5' r='1'/><circle cx='15' cy='19' r='1'/>",
  'lucide:hash': "<path d='M4 9h16M4 15h16M10 3L8 21m8-18l-2 18'/>",
  'lucide:info': "<circle cx='12' cy='12' r='10'/><path d='M12 16v-4m0-4h.01'/>",
  'lucide:lightbulb':
    "<path d='M15 14c.2-1 .7-1.7 1.5-2.5c1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5c.7.7 1.3 1.5 1.5 2.5m0 4h6m-5 4h4'/>",
  'lucide:loader-circle': "<path d='M21 12a9 9 0 1 1-6.219-8.56'/>",
  'lucide:menu': "<path d='M4 5h16M4 12h16M4 19h16'/>",
  'lucide:minus': "<path d='M5 12h14'/>",
  'lucide:monitor': "<rect width='20' height='14' x='2' y='3' rx='2'/><path d='M8 21h8m-4-4v4'/>",
  'lucide:moon':
    "<path d='M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401'/>",
  'lucide:panel-left-close':
    "<rect width='18' height='18' x='3' y='3' rx='2'/><path d='M9 3v18m7-6l-3-3l3-3'/>",
  'lucide:panel-left-open':
    "<rect width='18' height='18' x='3' y='3' rx='2'/><path d='M9 3v18m5-12l3 3l-3 3'/>",
  'lucide:pencil':
    "<path d='M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4'/>",
  'lucide:plus': "<path d='M5 12h14m-7-7v14'/>",
  'lucide:rotate-ccw':
    "<path d='M3 12a9 9 0 1 0 9-9a9.75 9.75 0 0 0-6.74 2.74L3 8'/><path d='M3 3v5h5'/>",
  'lucide:search': "<path d='m21 21l-4.34-4.34'/><circle cx='11' cy='11' r='8'/>",
  'lucide:square': "<rect width='18' height='18' x='3' y='3' rx='2'/>",
  'lucide:star':
    "<path d='M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z'/>",
  'lucide:sun':
    "<circle cx='12' cy='12' r='4'/><path d='M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'/>",
  'lucide:trash':
    "<path d='M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'/>",
  'lucide:triangle-alert':
    "<path d='m21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4m0 4h.01'/>",
  'lucide:upload': "<path d='M12 3v12m5-7l-5-5l-5 5m14 7v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/>",
  'lucide:x': "<path d='M18 6L6 18M6 6l12 12'/>",
};
