<script setup lang="ts">
// A menu of a phone (34-02-01 §3).
defineProps<{ title: string }>();
const isOpen = defineModel<boolean>('open', { required: true });
</script>

<template>
  <UDrawer v-model:open="isOpen" :title="title" :ui="{ container: 'gap-2 p-3' }">
    <template #body>
      <slot />
    </template>
  </UDrawer>
</template>
