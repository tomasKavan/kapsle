import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';

/** The props of {@link CodeBlock}. */
export interface CodeBlockProps {
  /** Shown and copied as it is. */
  readonly text: string;
}

/** JSON or a message, read-only, with a button that copies it (34-02-02 §9.4). */
export const CodeBlock: DefineSetupFnComponent<CodeBlockProps> = defineComponent(
  (props: CodeBlockProps) => notImplemented('CodeBlock', props),
  { name: 'CodeBlock', props: { text: { required: true } } },
);
