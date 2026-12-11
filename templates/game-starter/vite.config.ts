import { defineConfig } from 'vite';
import { rgcGameVitePlugin } from '@rgc/game-kit/vite';
import rgcConfig from './rgc.config';

export default defineConfig({
  plugins: [rgcGameVitePlugin(rgcConfig)],
});
