import { defineComponent, h, ref, useTemplateRef, watch, type DefineSetupFnComponent } from 'vue';

import { ActionButton } from './action-button.js';
import { copyText } from './copy-text.js';
import { useText } from './use-text.js';

/** The props of {@link CodeBlock}. */
export interface CodeBlockProps {
  /** Shown and copied as it is. */
  readonly text: string;
}

/** JSON or a message, read-only, with a button that copies it (34-02-02 §9.4). */
export const CodeBlock: DefineSetupFnComponent<CodeBlockProps> = defineComponent(
  (props: CodeBlockProps) => {
    const text = useText();
    const shown = useTemplateRef<HTMLElement>('shown');
    const isCopied = ref(false);
    const reset = (): void => {
      isCopied.value = false;
    };
    watch(() => props.text, reset);
    const copy = async (): Promise<void> => {
      if (shown.value !== null) isCopied.value = await copyText(props.text, shown.value);
    };

    return () =>
      h('div', { class: 'relative' }, [
        h(
          'pre',
          {
            ref: 'shown',
            class: 'overflow-auto rounded-md bg-elevated py-2.5 ps-3 pe-10 font-mono text-mono',
          },
          props.text,
        ),
        h(ActionButton, {
          class: 'absolute top-1.5 end-1.5',
          look: 'ghost',
          size: 'xs',
          iconOnly: true,
          label: text(isCopied.value ? { en: 'Copied' } : { en: 'Copy' }),
          icon: isCopied.value ? 'check' : 'copy',
          onClick: () => void copy(),
          // the next time it is a button to copy again
          onPointerleave: reset,
          onFocusout: reset,
        }),
      ]);
  },
  { name: 'CodeBlock', props: { text: { required: true } } },
);
