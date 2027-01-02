import type { Semantics, Value } from '@kapsle/client';
import { defineComponent, h, shallowRef, watch, type DefineSetupFnComponent } from 'vue';

import { useIsLive } from '../kit/use-is-live.js';
import { useText } from '../kit/use-text.js';
import { drawSelect } from './draw-select.js';
import { refOptions } from './ref-options.js';
import type { RefAnswer, RefSource } from './ref-source.js';

/** 34-02-02 §9.3: past 10 options a select has a search. */
const MOST_WITHOUT_SEARCH = 10;

/** The props of {@link RefSelect}. */
export interface RefSelectProps {
  readonly source: RefSource;
  /** What the ref names. */
  readonly target: NonNullable<Semantics['ref']>;
  readonly value: Value | undefined;
  /** The name of the input when no label on the page gives it. */
  readonly name?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly loading?: boolean | undefined;
}

/** The select of a ref, filled from `$refs` (09 §3.13). When that fails it shows why. */
export const RefSelect: DefineSetupFnComponent<RefSelectProps, { pick: (value: Value) => void }> =
  defineComponent(
    (props: RefSelectProps, { emit }) => {
      const text = useText();
      const isLive = useIsLive();
      const answer = shallowRef<RefAnswer>();
      watch(
        [() => props.source, () => props.target, isLive] as const,
        ([source, target, live], [sourceBefore, targetBefore], onCleanup) => {
          if (source !== sourceBefore || target !== targetBefore) answer.value = undefined;
          // a page may be drawn before its connection opens, and a call would fail at once
          if (!live || answer.value?.ok === true) return;
          let isCurrent = true;
          onCleanup(() => {
            isCurrent = false;
          });
          void source.choices(target).then((now) => {
            if (isCurrent) answer.value = now;
          });
        },
        { immediate: true },
      );

      return () => {
        const options = refOptions(answer.value, props.value);
        return h('div', { class: 'grid min-w-0 flex-1 gap-1' }, [
          drawSelect({
            options,
            value: props.value,
            search: options.length > MOST_WITHOUT_SEARCH,
            name: props.name,
            disabled: props.disabled === true,
            loading: props.loading === true || answer.value === undefined,
            text,
            onPick: (value) => {
              emit('pick', value);
            },
          }),
          answer.value?.ok === false
            ? h('p', { role: 'status', class: 'text-xs text-muted' }, [
                `${text({ en: 'The choices are not available' })}: ${text(answer.value.reason)}`,
              ])
            : undefined,
        ]);
      };
    },
    {
      name: 'RefSelect',
      props: {
        source: { required: true },
        target: { required: true },
        value: {},
        name: {},
        disabled: { type: Boolean },
        loading: { type: Boolean },
      },
      emits: ['pick'],
    },
  );
