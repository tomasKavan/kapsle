<script setup lang="ts">
import { ref } from 'vue';

import type { ColorMode, ColorModeChoice } from './color-mode.js';

const props = defineProps<{ colorMode: ColorMode }>();

const CHOICES: readonly { value: ColorModeChoice; label: string; icon: string }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'auto', label: 'Auto', icon: 'gear' },
];
const choice = ref(props.colorMode.choice);

function choose(next: ColorModeChoice): void {
  props.colorMode.choose(next);
  choice.value = next;
}
</script>

<template>
  <main class="min-h-dvh bg-muted p-5">
    <h1 class="mb-4 text-lg font-semibold">Kapsle</h1>
    <UFieldGroup>
      <UButton
        v-for="{ value, label, icon } in CHOICES"
        :key="value"
        color="neutral"
        :variant="value === choice ? 'soft' : 'outline'"
        :aria-pressed="value === choice"
        :icon="icon"
        @click="choose(value)"
      >
        {{ label }}
      </UButton>
    </UFieldGroup>
  </main>
</template>
