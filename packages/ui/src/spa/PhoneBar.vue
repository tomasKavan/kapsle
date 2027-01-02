<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';

import BottomSheet from './BottomSheet.vue';
import { currentEntry } from './current-entry.js';
import { menuGroupLabels } from './menu-group-labels.js';
import type { MenuItem } from './menu.js';
import MenuItemLink from './MenuItemLink.vue';
import type { PhoneBarEntry } from './phone-bar.js';

const props = defineProps<{
  entries: readonly PhoneBarEntry[];
  current: MenuItem | undefined;
}>();

const SHEETS = { apps: { label: 'Apps', icon: 'grid' }, more: { label: 'More', icon: 'more' } };
const ENTRY = 'grid w-full cursor-pointer place-items-center content-center gap-0.5 px-1 text-2xs';

const marked = computed(() => currentEntry(props.entries, props.current));
const opened = ref<keyof typeof SHEETS>();
</script>

<template>
  <nav
    aria-label="Main menu"
    class="fixed inset-x-0 bottom-0 z-20 grid h-[calc(60px+env(safe-area-inset-bottom))] auto-cols-fr grid-flow-col border-t border-default bg-default pb-[env(safe-area-inset-bottom)] md:hidden"
  >
    <template v-for="entry in entries" :key="entry.kind === 'item' ? entry.item.to : entry.id">
      <RouterLink
        v-if="entry.kind === 'item'"
        :to="entry.item.to"
        :aria-current="entry === marked ? 'page' : undefined"
        :class="[ENTRY, entry === marked ? 'text-primary' : 'text-muted']"
      >
        <UIcon :name="entry.item.icon" class="size-5" />
        <span class="max-w-full truncate">{{ entry.item.label }}</span>
      </RouterLink>
      <template v-else>
        <button
          type="button"
          aria-haspopup="dialog"
          :aria-expanded="opened === entry.id"
          :aria-current="entry === marked ? 'true' : undefined"
          :class="[ENTRY, entry === marked ? 'text-primary' : 'text-muted']"
          @click="opened = entry.id"
        >
          <UIcon :name="SHEETS[entry.id].icon" class="size-5" />
          <span>{{ SHEETS[entry.id].label }}</span>
        </button>
        <BottomSheet
          :title="SHEETS[entry.id].label"
          :open="opened === entry.id"
          @update:open="opened = $event ? entry.id : undefined"
        >
          <template v-for="{ id, items } in entry.groups" :key="id">
            <!-- the sheet Apps has its one group as the title -->
            <p
              v-if="entry.id === 'more'"
              class="mx-2 mt-2.5 mb-1 text-2xs font-semibold text-muted uppercase"
            >
              {{ menuGroupLabels[id] }}
            </p>
            <ul :aria-label="menuGroupLabels[id]">
              <li v-for="item in items" :key="item.to">
                <MenuItemLink
                  :item="item"
                  :is-current="item.to === current?.to"
                  place="sheet"
                  @click="opened = undefined"
                />
              </li>
            </ul>
          </template>
        </BottomSheet>
      </template>
    </template>
  </nav>
</template>
