<script setup lang="ts">
import { menuGroupLabels } from './menu-group-labels.js';
import type { MenuGroup, MenuItem } from './menu.js';
import MenuItemLink from './MenuItemLink.vue';
import type { NodeFacts } from './node-facts.js';
import NodeBadge from './NodeBadge.vue';

// The sidebar, and below 1024 px the icon rail (34-02-01 §3).
defineProps<{
  menu: readonly MenuGroup[];
  current: MenuItem | undefined;
  node: NodeFacts;
  isLive: boolean;
}>();
</script>

<template>
  <div
    class="sticky top-0 hidden h-dvh w-16 shrink-0 flex-col gap-2 border-e border-default bg-default px-2 py-3 md:flex lg:w-55"
  >
    <div class="flex items-center justify-center gap-2 p-1 lg:justify-start lg:px-2">
      <span class="size-5.5 shrink-0 rounded-md bg-primary" />
      <span class="hidden font-semibold lg:block">Kapsle</span>
      <UBadge class="hidden lg:flex" color="neutral" variant="outline">Inspector</UBadge>
    </div>
    <NodeBadge :node="node" :is-live="isLive" />
    <nav aria-label="Main menu" class="min-h-0 flex-1 overflow-y-auto">
      <template v-for="{ id, items } in menu" :key="id">
        <template v-if="menuGroupLabels[id] !== undefined">
          <p class="mx-2 mt-2.5 mb-1 hidden text-2xs font-semibold text-muted uppercase lg:block">
            {{ menuGroupLabels[id] }}
          </p>
          <hr class="my-2 border-default lg:hidden" />
        </template>
        <ul class="grid grid-cols-1 gap-0.5" :aria-label="menuGroupLabels[id]">
          <li v-for="item in items" :key="item.to">
            <UTooltip
              :text="item.label"
              :content="{ side: 'right' }"
              :ui="{ content: 'lg:hidden' }"
            >
              <MenuItemLink :item="item" :is-current="item.to === current?.to" place="sidebar" />
            </UTooltip>
          </li>
        </ul>
      </template>
    </nav>
  </div>
</template>
