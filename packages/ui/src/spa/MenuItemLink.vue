<script setup lang="ts">
import { RouterLink } from 'vue-router';

import type { MenuItem } from './menu.js';

// The attributes of the parent land on the link: the tooltip of the rail needs that.
defineProps<{
  item: MenuItem;
  isCurrent: boolean;
  /** In the sidebar below 1024 px, the rail, only the icon is seen. */
  place: 'sidebar' | 'sheet';
}>();
</script>

<template>
  <RouterLink
    :to="item.to"
    :aria-current="isCurrent ? 'page' : undefined"
    class="relative flex items-center gap-2.5 rounded-md px-2 hover:bg-elevated hover:text-default"
    :class="[
      isCurrent ? 'bg-elevated font-medium text-default' : 'text-muted',
      place === 'sheet' ? 'min-h-11' : 'min-h-8 justify-center lg:justify-start',
    ]"
  >
    <UIcon :name="item.icon" class="size-4 shrink-0" />
    <span :class="place === 'sheet' ? 'truncate' : 'sr-only lg:not-sr-only lg:truncate'">
      {{ item.label }}
    </span>
    <template v-if="item.isFailed">
      <UIcon
        name="alert"
        class="size-3.5 shrink-0 text-error"
        :class="place === 'sheet' ? 'ms-auto' : 'absolute end-1 top-1 lg:static lg:ms-auto'"
      />
      <span class="sr-only">failed to load</span>
    </template>
  </RouterLink>
</template>
