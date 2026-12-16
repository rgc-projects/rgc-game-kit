import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defineRgcConfig, resolveTargetConfig } from '../src/config/index.js';
import { runBundleGate } from '../src/cli/bundleGate.js';
import { generateVirtualSdkSource } from '../src/vite/index.js';

const SAMPLE_CONFIG = defineRgcConfig({
  gameId: 'test-game',
  displayName: 'Test Game',
  defaultTarget: 'web',
  targets: {
    web: { platform: 'web', cloud: 'local' },
    taptap: { platform: 'taptap', cloud: 'taptap-cloud', gate: { maxBundleMB: 5 } },
    wechat: { platform: 'wechat', cloud: 'wechat-cloud', gate: { maxBundleMB: 4 } },
    taptapHybrid: {
      platform: 'taptap',
      cloud: { save: 'taptap-cloud', remoteConfig: 'custom-http', telemetry: 'custom-http' },
      cloudOptions: { custom: { endpoint: 'https://api.rgc.test' } },
    },
  },
});

describe('Vite virtual module codegen & production bundle gate', () => {
  it('keeps domain merge hooks and remote providers out of the local target config', () => {
    const code = generateVirtualSdkSource(resolveTargetConfig(SAMPLE_CONFIG, 'web'));
    expect(code).toContain('@rgc/game-kit/cloud/local');
    expect(code).not.toMatch(/cloud\/(custom|taptap|wechat|composite)|validateRemote|resolveConflict|localGeneration/);
  });

  it('emits ONLY selected platform & cloud imports for strict tree-shaking', () => {
    const tapTarget = resolveTargetConfig(SAMPLE_CONFIG, 'taptap');
    const tapCode = generateVirtualSdkSource(tapTarget);
    expect(tapCode).toContain('@rgc/game-kit/adapter/taptap');
    expect(tapCode).toContain('@rgc/game-kit/cloud/taptap');
    expect(tapCode).not.toContain('@rgc/game-kit/adapter/wechat');
    expect(tapCode).not.toContain('@rgc/game-kit/adapter/web');
    expect(tapCode).not.toContain('@rgc/game-kit/cloud/wechat');
    expect(tapCode).not.toContain('@rgc/game-kit/cloud/composite');

    const hybridTarget = resolveTargetConfig(SAMPLE_CONFIG, 'taptapHybrid');
    const hybridCode = generateVirtualSdkSource(hybridTarget);
    expect(hybridCode).toContain('@rgc/game-kit/adapter/taptap');
    expect(hybridCode).toContain('@rgc/game-kit/cloud/taptap');
    expect(hybridCode).toContain('@rgc/game-kit/cloud/custom');
    expect(hybridCode).toContain('@rgc/game-kit/cloud/composite');
    expect(hybridCode).not.toContain('@rgc/game-kit/cloud/wechat');
  });

  it('runBundleGate catches DEV token leaks, unselected adapter leaks, and absolute H5 asset paths', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rgc-gate-test-'));
    try {
      const distDir = path.join(tmpDir, 'dist');
      fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });

      const tapTarget = resolveTargetConfig(SAMPLE_CONFIG, 'taptap');

      // Clean bundle passes
      fs.writeFileSync(path.join(distDir, 'index.html'), '<script src="./assets/index.js"></script>');
      fs.writeFileSync(path.join(distDir, 'assets', 'index.js'), 'export const x = "TapTapPlatformAdapter";');
      expect(runBundleGate(distDir, tapTarget).ok).toBe(true);

      // Leaked DEV lab + WeChat adapter + absolute /assets/ path MUST fail
      fs.writeFileSync(path.join(distDir, 'index.html'), '<script src="/assets/index.js"></script>');
      fs.writeFileSync(
        path.join(distDir, 'assets', 'index.js'),
        'const a = "DevVfxLab"; const b = "WeChatPlatformAdapter";',
      );
      const report = runBundleGate(distDir, tapTarget);
      expect(report.ok).toBe(false);
      expect(report.violations.some((v) => v.includes('DevVfxLab'))).toBe(true);
      expect(report.violations.some((v) => v.includes('WeChatPlatformAdapter'))).toBe(true);
      expect(report.violations.some((v) => v.includes('absolute "/assets/"'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
