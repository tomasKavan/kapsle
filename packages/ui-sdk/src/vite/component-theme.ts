import { TONE_COLORS } from './theme-css.js';

/** Classes by the part of a component they are for. */
type Parts = Readonly<Record<string, string>>;

/** What the config of Nuxt UI takes for one component. It adds to the component's own classes. */
interface ComponentTheme {
  readonly slots?: Parts;
  readonly variants?: Readonly<Record<string, Readonly<Record<string, Parts>>>>;
  readonly compoundVariants?: readonly CompoundVariant[];
}

/** Classes for a combination of variants; every other key is a variant. */
interface CompoundVariant {
  readonly class: Parts;
  readonly [variant: string]: string | boolean | readonly string[] | Parts;
}

const TONES: readonly string[] = [...TONE_COLORS, 'neutral'];
/** The variants with a tint as background. */
const TINTED = ['soft', 'subtle'];

const ICON = 'size-4';
const SMALL_ICON = 'size-3.5';
/** In the middle of the first line, which is 20 high. */
const LINE_ICON = 'size-4 mt-0.5';

const FLOATING: ComponentTheme = { slots: { content: 'rounded-xl' } };
const TITLED: ComponentTheme = { slots: { title: 'text-base' } };

/** The same text on a phone, where Nuxt UI takes a larger one (34-02-02 §7). */
const FORM_CONTROL = {
  variants: {
    size: {
      md: { base: 'text-sm/5', leadingIcon: ICON, trailingIcon: ICON },
      sm: { base: 'text-dense/4' },
      xs: { base: 'text-xs/4' },
    },
  },
  compoundVariants: [
    { size: 'sm', fixed: false, class: { base: 'md:text-dense/4' } },
    // the room for an icon of 16
    { size: 'md', leading: true, class: { base: 'ps-8' } },
    { size: 'md', trailing: true, class: { base: 'pe-8' } },
  ],
} satisfies ComponentTheme;

const MENU_LABEL = 'text-2xs uppercase text-muted';

const SELECT: ComponentTheme = {
  ...FORM_CONTROL,
  ...FLOATING,
  variants: {
    size: {
      md: {
        ...FORM_CONTROL.variants.size.md,
        label: MENU_LABEL,
        itemLeadingIcon: LINE_ICON,
        itemLeadingChip: LINE_ICON,
        itemTrailingIcon: LINE_ICON,
      },
      sm: { ...FORM_CONTROL.variants.size.sm, label: MENU_LABEL },
      xs: { ...FORM_CONTROL.variants.size.xs, label: MENU_LABEL },
    },
  },
};

const MENU: ComponentTheme = {
  ...FLOATING,
  variants: {
    size: {
      md: { label: MENU_LABEL, itemLeadingIcon: LINE_ICON, itemTrailingIcon: LINE_ICON },
      sm: { label: MENU_LABEL },
      xs: { label: MENU_LABEL },
    },
  },
};

/**
 * The components of 34-02-02 §9 where the classes of Nuxt UI differ from §2–§7, by their key in its
 * config. What the design gives no number for is that of the kit, `components.css`.
 */
export const COMPONENT_THEME: Readonly<Record<string, ComponentTheme>> = {
  button: {
    variants: {
      size: {
        md: { base: 'px-3', leadingIcon: ICON, trailingIcon: ICON },
        sm: { base: 'text-dense/4', leadingIcon: SMALL_ICON, trailingIcon: SMALL_ICON },
        xs: { leadingIcon: SMALL_ICON, trailingIcon: SMALL_ICON },
      },
    },
    compoundVariants: [
      // the icon and twice the padding: 32, 28, 24
      { size: 'md', square: true, class: { base: 'p-2' } },
      { size: 'sm', square: true, class: { base: 'p-1.75' } },
      { size: 'xs', square: true, class: { base: 'p-1.25' } },
      ...TONE_COLORS.map((tone) => ({
        color: tone,
        variant: TINTED,
        class: { base: `text-soft-${tone}` },
      })),
    ],
  },
  badge: {
    variants: {
      size: {
        xl: { base: 'rounded-sm' },
        lg: { base: 'rounded-sm', leadingIcon: ICON, trailingIcon: ICON },
        md: {
          base: 'rounded-sm px-1.75 py-0.5',
          leadingIcon: SMALL_ICON,
          trailingIcon: SMALL_ICON,
        },
        // no text below 12 (§2)
        sm: { base: 'text-xs/3' },
        xs: { base: 'text-xs/3' },
      },
    },
    compoundVariants: TONES.map((tone) => ({
      color: tone,
      variant: TINTED,
      class: { base: `bg-${tone}/10 text-soft-${tone}` },
    })),
  },
  alert: {
    slots: {
      root: 'px-3 py-2.5',
      title: 'font-semibold',
      description: 'text-dense',
      icon: ICON,
    },
    variants: { orientation: { vertical: { icon: 'mt-0.5' } } },
    compoundVariants: TONES.map((tone) => ({
      color: tone,
      variant: TINTED,
      class: {
        root: `bg-${tone}/10 text-default`,
        description: 'text-muted opacity-100',
        icon: `text-${tone}`,
      },
    })),
  },
  toast: {
    slots: {
      root: 'rounded-xl px-3 py-2.5',
      title: 'font-semibold',
      description: 'text-dense',
      icon: ICON,
    },
    variants: { orientation: { vertical: { icon: 'mt-0.5' } } },
  },
  input: FORM_CONTROL,
  textarea: FORM_CONTROL,
  select: SELECT,
  selectMenu: SELECT,
  formField: {
    slots: { description: 'text-xs', hint: 'text-xs', help: 'text-xs', error: 'text-xs' },
  },
  // its thumb does not float
  switch: { slots: { thumb: 'shadow-xs' } },
  tabs: { variants: { size: { md: { leadingIcon: ICON } } } },
  breadcrumb: { slots: { linkLeadingIcon: ICON, separatorIcon: ICON } },
  table: {
    slots: {
      base: 'tabular-nums',
      // the height is a minimum in a table; a button of 24 fits
      th: 'h-8 px-3 py-1 text-xs font-medium text-muted',
      td: 'h-9 px-3 py-1 text-default',
    },
  },
  card: TITLED,
  modal: {
    ...TITLED,
    variants: { fullscreen: { false: { content: 'rounded-xl' } } },
  },
  slideover: {
    ...TITLED,
    variants: { inset: { true: { content: 'rounded-xl' } } },
  },
  drawer: {
    slots: { title: 'text-base', content: 'shadow-lg' },
    variants: { inset: { true: { content: 'rounded-xl' } } },
    compoundVariants: [{ direction: 'bottom', inset: false, class: { content: 'rounded-t-2xl' } }],
  },
  popover: FLOATING,
  dropdownMenu: MENU,
  tooltip: { slots: { content: 'shadow-lg' } },
};

/** Every class of {@link COMPONENT_THEME}: Tailwind makes only the classes it is told of. */
export function componentClasses(): readonly string[] {
  const parts = Object.values(COMPONENT_THEME).flatMap((component): Parts[] => [
    component.slots ?? {},
    ...Object.values(component.variants ?? {}).flatMap((values) => Object.values(values)),
    ...(component.compoundVariants ?? []).map((variant) => variant.class),
  ]);
  const classes = parts.flatMap((part) => Object.values(part)).flatMap((text) => text.split(' '));
  return [...new Set(classes)];
}
