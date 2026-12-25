<template>
  <div class="flex items-center gap-1">
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button type="button" variant="ghost" size="icon" :aria-label="messages.preferences.language" :title="messages.preferences.language">
          <LanguagesIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" :side-offset="8" class="w-36">
        <DropdownMenuLabel>{{ messages.preferences.language }}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem @select="setLocale('zh-CN')">简体中文</DropdownMenuItem>
          <DropdownMenuItem @select="setLocale('zh-TW')">繁體中文</DropdownMenuItem>
          <DropdownMenuItem @select="setLocale('en-US')">English</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    <Button type="button" variant="ghost" size="icon" :aria-label="theme === 'light' ? messages.preferences.dark : messages.preferences.light" :title="theme === 'light' ? messages.preferences.dark : messages.preferences.light" @click="setTheme(theme === 'light' ? 'dark' : 'light')">
      <SunIcon v-if="theme === 'light'" />
      <MoonIcon v-else />
    </Button>
  </div>
</template>

<script setup lang="ts">
import { LanguagesIcon, MoonIcon, SunIcon } from "@lucide/vue";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useStorefrontPreferences } from "@/lib/storefront-preferences";

const { messages, setLocale, setTheme, theme } = useStorefrontPreferences();
</script>
