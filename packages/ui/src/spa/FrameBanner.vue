<script setup lang="ts">
import { bannerLooks } from './banner-looks.js';
import type { ShownBanner } from './shown-banner.js';

defineProps<{
  banner: ShownBanner;
  /** Without it an action of the page is disabled; a link of the host is not. */
  isLive: boolean;
}>();
</script>

<template>
  <div class="bg-default" role="status">
    <div
      class="flex items-center gap-2 border-b px-3 py-1.5 text-dense md:px-5"
      :class="bannerLooks[banner.tone].classes"
    >
      <UIcon :name="bannerLooks[banner.tone].icon" class="size-4 shrink-0" />
      <span class="min-w-0">{{ banner.text }}</span>
      <UButton
        v-if="banner.action?.kind === 'link'"
        class="ms-auto shrink-0"
        color="neutral"
        variant="outline"
        size="xs"
        :to="banner.action.to"
      >
        {{ banner.action.label }}
      </UButton>
      <UButton
        v-else-if="banner.action?.kind === 'run'"
        class="ms-auto shrink-0"
        color="neutral"
        variant="outline"
        size="xs"
        :disabled="!isLive"
        v-bind="banner.action.icon === undefined ? {} : { icon: banner.action.icon }"
        @click="banner.action.run()"
      >
        {{ banner.action.label }}
      </UButton>
    </div>
  </div>
</template>
