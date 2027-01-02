<script setup lang="ts">
import { RouterView } from 'vue-router';

import MessagePage from './MessagePage.vue';

defineProps<{
  /** Why the Inspector did not start. */
  failure: string | undefined;
}>();
</script>

<template>
  <UApp>
    <main v-if="failure !== undefined" class="min-h-dvh bg-muted p-5">
      <MessagePage :text="`The Inspector did not start: ${failure}`" />
    </main>
    <RouterView v-else />
  </UApp>
</template>
