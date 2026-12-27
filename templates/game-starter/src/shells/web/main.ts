import { createAdLoadingOverlay } from '@rgc/game-kit/sdk';
import { sdk, targetMeta } from 'virtual:rgc-sdk';
import { GameEngine } from '../../core/GameEngine';
import { createDefaultSave, migrateGameSave } from '../../core/save';

async function bootstrap(): Promise<void> {
  await sdk.init();

  // Built-in input-blocking loading mask + audio/pause hooks for rewarded ads
  const adLoadingOverlay = createAdLoadingOverlay();
  sdk.ads.setHooks({
    onLoadingChange: (loading) => adLoadingOverlay.setVisible(loading),
    onBeforeShow: () => {
      // Pause gameplay & mute audio before entering native ad playback
    },
    onAfterClose: () => {
      // Resume AudioContext (suspended/interrupted) & restore BGM/SFX after ad closes
    },
  });
  sdk.ads.preload();

  const localStore = sdk.storage.createLocalStore({
    saveCodePrefix: 'RGC1',
    createDefault: createDefaultSave,
    migrate: migrateGameSave,
  });

  let save = localStore.load();
  const cloudSync = sdk.storage.createCloudSync({
    schemaVersion: 1,
    readLocal: () => save,
    writeLocal: (next) => {
      save = next;
      localStore.save(next);
    },
    isFreshEmpty: (s) => s.totalRuns === 0 && s.bestScore === 0 && s.coins === 0,
    scoreProgress: (s) => s.bestScore + s.totalRuns * 10,
  });

  void cloudSync.pullAndMerge();

  const engine = new GameEngine();
  engine.startRun();

  const app = document.getElementById('app');
  if (app) {
    app.innerHTML = `
      <main style="font-family:system-ui,sans-serif;padding:24px;color:#f5f7ff;background:#0e1220;min-height:100dvh;">
        <h1>${targetMeta.displayName}</h1>
        <p>Target: <strong>${targetMeta.targetName}</strong> · Platform: <strong>${sdk.platform.id}</strong> · Cloud: <strong>${sdk.platform.cloudProviderId}</strong></p>
        <p style="opacity:.7;font-size:12px;">${sdk.compliance.healthNotice}</p>
      </main>
    `;
  }

  sdk.platform.signalGameReady();

  // DEV-only lab: 100% tree-shaken out of production builds!
  if (import.meta.env.DEV) {
    void import('../../dev/DevVfxLab').then(({ mountDevVfxLab }) => {
      mountDevVfxLab();
    });
  }
}

void bootstrap();
