// `keptOutside` equals the one of the `defines` entry (04 §5.1).
export default {
  kind: 'fixture-outside',
  meta: { label: { en: 'Fixture kept outside' } },
  keptOutside: true,
  guard: (mod) => mod,
};
