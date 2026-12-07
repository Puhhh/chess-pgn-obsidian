import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Obsidian supplies the runtime in-app; npm exposes only its API types.
    alias: { obsidian: fileURLToPath(new URL('./tests/helpers/obsidian.ts', import.meta.url)) },
  },
});
