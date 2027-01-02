<script setup lang="ts">
import type { NodeFacts } from './node-facts.js';

defineProps<{ node: NodeFacts; isLive: boolean }>();
</script>

<template>
  <UTooltip
    :text="[node.name, node.model].filter((it) => it !== undefined).join(' · ')"
    :content="{ side: 'right' }"
    :ui="{ content: 'lg:hidden' }"
  >
    <div
      class="flex min-h-8 items-center justify-center gap-2 rounded-md px-2 text-dense lg:justify-start"
      :class="node.name === undefined ? '' : 'lg:border lg:border-default'"
    >
      <span
        role="img"
        class="flex shrink-0"
        :aria-label="isLive ? 'Connected' : 'Not connected'"
        :title="isLive ? 'Connected' : 'Not connected'"
      >
        <UChip standalone inset size="lg" :ui="{ base: isLive ? 'bg-primary' : 'bg-neutral' }" />
      </span>
      <span v-if="node.name !== undefined" class="hidden min-w-0 truncate lg:block">
        <span class="font-semibold">{{ node.name }}</span>
        <span v-if="node.model !== undefined" class="text-muted"> · {{ node.model }}</span>
      </span>
    </div>
  </UTooltip>
</template>
