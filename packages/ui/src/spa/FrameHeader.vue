<script setup lang="ts">
import { ref } from 'vue';

import BottomSheet from './BottomSheet.vue';
import type { FrameContent, ShownAction } from './frame-content.js';

defineProps<{
  header: FrameContent['header'];
  /** Without it the actions are disabled. */
  isLive: boolean;
}>();

const isMenuOpen = ref(false);

function pick(action: ShownAction): void {
  isMenuOpen.value = false;
  action.run();
}
</script>

<template>
  <header
    class="flex h-12 items-center gap-2 border-b border-default bg-default px-3 md:h-13 md:px-5"
  >
    <UButton
      v-if="header.back !== undefined"
      class="md:hidden"
      color="neutral"
      variant="ghost"
      size="sm"
      icon="back"
      aria-label="Back"
      :to="header.back"
    />
    <template v-if="header.crumbs.length > 0">
      <!-- the title is the current page, so no crumb is -->
      <UBreadcrumb
        class="hidden md:block"
        :items="header.crumbs.map((crumb) => ({ ...crumb, active: false }))"
        :ui="{ link: 'text-dense' }"
      />
      <UIcon name="chevron-right" class="hidden size-4 shrink-0 text-dimmed md:block" />
    </template>
    <h1 v-if="header.title !== undefined" class="min-w-0 truncate text-lg font-semibold">
      {{ header.title }}
    </h1>
    <template v-if="header.actions.length > 0">
      <div class="ms-auto hidden shrink-0 items-center gap-2 md:flex">
        <UButton
          v-for="action in header.actions"
          :key="action.id"
          size="sm"
          :color="action.primary ? 'primary' : 'neutral'"
          :variant="action.primary ? 'solid' : 'outline'"
          :disabled="!isLive"
          v-bind="action.icon === undefined ? {} : { icon: action.icon }"
          @click="action.run()"
        >
          {{ action.label }}
        </UButton>
      </div>
      <UButton
        class="ms-auto md:hidden"
        color="neutral"
        variant="ghost"
        size="sm"
        icon="more"
        aria-label="Page actions"
        aria-haspopup="dialog"
        :disabled="!isLive"
        @click="isMenuOpen = true"
      />
      <BottomSheet v-model:open="isMenuOpen" title="Page actions">
        <UButton
          v-for="action in header.actions"
          :key="action.id"
          class="min-h-11"
          block
          :color="action.primary ? 'primary' : 'neutral'"
          :variant="action.primary ? 'solid' : 'ghost'"
          :disabled="!isLive"
          v-bind="action.icon === undefined ? {} : { icon: action.icon }"
          @click="pick(action)"
        >
          {{ action.label }}
        </UButton>
      </BottomSheet>
    </template>
  </header>
</template>
