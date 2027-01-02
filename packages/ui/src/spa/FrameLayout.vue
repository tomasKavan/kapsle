<script setup lang="ts">
import type { FrameContent } from './frame-content.js';
import FrameBanner from './FrameBanner.vue';
import FrameHeader from './FrameHeader.vue';
import MainMenu from './MainMenu.vue';
import PhoneBar from './PhoneBar.vue';

// The frame of 34-02-01 §2. The slot is the content of the app.
defineProps<{ content: FrameContent }>();
</script>

<template>
  <!-- `isolate`: what floats is drawn outside of it and stays above -->
  <div class="isolate flex min-h-dvh bg-muted">
    <MainMenu
      :menu="content.menu"
      :current="content.current"
      :node="content.node"
      :is-live="content.isLive"
    />
    <div class="flex min-w-0 flex-1 flex-col">
      <div class="sticky top-0 z-10">
        <!-- `can-run` also without a connection: Retry is needed exactly then -->
        <FrameBanner v-if="content.hostBanner !== undefined" :banner="content.hostBanner" can-run />
        <FrameHeader :header="content.header" :is-live="content.isLive" />
      </div>
      <FrameBanner
        v-if="content.pageBanner !== undefined"
        :banner="content.pageBanner"
        :can-run="content.isLive"
      />
      <main class="w-full max-w-350 flex-1 p-3 pb-[calc(76px+env(safe-area-inset-bottom))] md:p-5">
        <!-- disables every control in it, also a plain one of a plugin (34 §3) -->
        <fieldset class="contents" :disabled="!content.isLive">
          <slot />
        </fieldset>
      </main>
    </div>
    <PhoneBar :entries="content.phoneBar" :current="content.current" />
  </div>
</template>
