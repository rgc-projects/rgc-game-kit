import { defineRgcConfig } from '@rgc/game-kit/config';

export default defineRgcConfig({
  gameId: '__GAME_ID__',
  displayName: '__DISPLAY_NAME__',
  defaultTarget: 'web',
  orientation: 'landscape',
  shells: {
    web: 'index.html',
    minigame: 'src/shells/minigame/game.ts',
  },
  targets: {
    web: {
      shell: 'web',
      platform: 'web',
      cloud: 'local',
      defaultRemoteConfig: { adsEnabled: true },
      gate: { maxBundleMB: 8 },
    },
    taptap: {
      shell: 'web',
      platform: 'taptap',
      cloud: 'taptap-cloud',
      appId: 'REPLACE_WITH_TAPTAP_APP_ID',
      ads: {
        rewardedDefault: 'REPLACE_WITH_TAPTAP_AD_UNIT',
      },
      defaultRemoteConfig: { adsEnabled: true },
      gate: { maxBundleMB: 5, requireRelativeBase: true, excludeDirs: ['official'] },
    },
    wechat: {
      shell: 'minigame',
      platform: 'wechat',
      cloud: 'wechat-cloud',
      appId: 'REPLACE_WITH_WX_APP_ID',
      ads: {
        rewardedDefault: 'REPLACE_WITH_WX_AD_UNIT',
      },
      defaultRemoteConfig: { adsEnabled: true },
      gate: { maxBundleMB: 4, requireRelativeBase: true },
    },
    android: {
      shell: 'web',
      platform: 'capacitor',
      cloud: 'local',
      appId: 'com.rgc.__GAME_ID__',
      defaultRemoteConfig: { adsEnabled: true },
    },
  },
});
