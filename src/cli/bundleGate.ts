import fs from 'node:fs';
import path from 'node:path';
import type { PlatformId, ResolvedRgcTarget } from '../config/types.js';

export const DEFAULT_FORBIDDEN_DEV_TOKENS = [
  'DevVfxLab',
  'DevBalanceLab',
  'DevAudioProfiles',
  'BalanceSimulator',
  'dev-vfx-lab',
  'dev-lab-fab',
  'dev-bal-telemetry-dock',
  '实机特效图书馆',
  '无尽多波压测报告',
  '视觉版本混搭器',
  'registerDevPixelfxPack',
];

const ADAPTER_SIGNATURES: Record<PlatformId, string> = {
  web: 'WebPlatformAdapter',
  taptap: 'TapTapPlatformAdapter',
  wechat: 'WeChatPlatformAdapter',
  capacitor: 'CapacitorPlatformAdapter',
};

export interface BundleGateReport {
  ok: boolean;
  distDir: string;
  fileCount: number;
  totalBytes: number;
  totalMB: number;
  maxBundleMB: number;
  violations: string[];
  warnings: string[];
}

function walkFiles(dir: string, root: string, out: Array<{ full: string; rel: string; size: number }> = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, root, out);
    } else if (entry.isFile()) {
      const st = fs.statSync(full);
      out.push({ full, rel: path.relative(root, full).replace(/\\/g, '/'), size: st.size });
    }
  }
  return out;
}

/**
 * Production bundle quality gate:
 * 1. Verifies dist/ exists and stays within target.gate.maxBundleMB
 * 2. Scans JS/CSS/HTML for leaked DEV lab tokens or forbidden files
 * 3. Verifies compile-time platform isolation (no unselected platform adapter leaked)
 * 4. Verifies `./` relative asset paths when required (TapTap H5 / WeChat)
 */
export function runBundleGate(distDir: string, target: ResolvedRgcTarget): BundleGateReport {
  const violations: string[] = [];
  const warnings: string[] = [];

  if (!fs.existsSync(distDir)) {
    return {
      ok: false,
      distDir,
      fileCount: 0,
      totalBytes: 0,
      totalMB: 0,
      maxBundleMB: target.gate.maxBundleMB,
      violations: [`Build output directory does not exist: ${distDir}`],
      warnings,
    };
  }

  const excludedPrefixes = target.gate.excludeDirs.map((d) => `${d.replace(/^\/+|\/+$/g, '')}/`);
  const allFiles = walkFiles(distDir, distDir).filter(
    (f) => !excludedPrefixes.some((prefix) => f.rel.startsWith(prefix)),
  );

  let totalBytes = 0;
  const forbiddenTokens = [...DEFAULT_FORBIDDEN_DEV_TOKENS, ...target.gate.extraForbiddenTokens];

  // Unselected platform adapters that must have been tree-shaken out
  const forbiddenAdapters = (Object.entries(ADAPTER_SIGNATURES) as Array<[PlatformId, string]>)
    .filter(([pid]) => pid !== target.platform)
    .map(([, sig]) => sig);

  for (const f of allFiles) {
    totalBytes += f.size;

    if (/DevVfxLab|DevBalanceLab|DevAudioProfiles|pixelfx/i.test(f.rel)) {
      violations.push(`Forbidden DEV asset emitted in dist/: ${f.rel}`);
    }
    for (const token of target.gate.extraForbiddenTokens) {
      if (f.rel.toLowerCase().includes(token.toLowerCase())) {
        violations.push(`Forbidden asset "${token}" emitted in dist/: ${f.rel}`);
      }
    }

    if (/\.(js|mjs|css|html)$/i.test(f.rel)) {
      const text = fs.readFileSync(f.full, 'utf8');
      for (const token of forbiddenTokens) {
        if (text.includes(token)) {
          violations.push(`Forbidden DEV token "${token}" found in dist/${f.rel}`);
        }
      }
      if (/\.(js|mjs)$/i.test(f.rel)) {
        for (const sig of forbiddenAdapters) {
          if (text.includes(sig)) {
            violations.push(
              `Unselected platform adapter "${sig}" leaked into "${target.targetName}" bundle (dist/${f.rel})`,
            );
          }
        }
      }
    }
  }

  if (target.gate.requireRelativeBase) {
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      const html = fs.readFileSync(indexHtml, 'utf8');
      if (html.includes('src="/assets/') || html.includes('href="/assets/')) {
        violations.push(
          'dist/index.html contains absolute "/assets/" paths. Ensure `base: "./"` is set (auto-configured by rgcGameVitePlugin).',
        );
      }
    }
  }

  const totalMB = totalBytes / (1024 * 1024);
  if (totalMB > target.gate.maxBundleMB) {
    violations.push(
      `Bundle size ${totalMB.toFixed(2)} MB exceeds "${target.targetName}" budget of ${target.gate.maxBundleMB} MB`,
    );
  } else if (totalMB > target.gate.maxBundleMB * 0.85) {
    warnings.push(
      `Bundle size ${totalMB.toFixed(2)} MB is approaching "${target.targetName}" budget (${target.gate.maxBundleMB} MB)`,
    );
  }

  return {
    ok: violations.length === 0,
    distDir,
    fileCount: allFiles.length,
    totalBytes,
    totalMB,
    maxBundleMB: target.gate.maxBundleMB,
    violations,
    warnings,
  };
}
