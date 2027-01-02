<script setup lang="ts">
import type { Component } from 'vue';
import { RouterView } from 'vue-router';

import MessagePage from './MessagePage.vue';

defineProps<{
  /** Drawn around the pages. */
  frame: Component;
  /** Why the Inspector did not start. */
  failure: string | undefined;
}>();
</script>

<template>
  <UApp>
    <main v-if="failure !== undefined" class="min-h-dvh bg-muted p-5">
      <MessagePage :text="`The Inspector did not start: ${failure}`" />
    </main>
    <component :is="frame" v-else>
      <RouterView />
    </component>
  </UApp>
</template>
