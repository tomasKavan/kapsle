<script setup lang="ts">
defineProps<{ text: string }>();
</script>

<template>
  <p class="text-muted">{{ text }}</p>
</template>
