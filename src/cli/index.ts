#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveTargetConfig } from '../config/defineConfig.js';
import { runBundleGate } from './bundleGate.js';
import { initGameFromTemplate } from './initTemplate.js';
import { loadRgcConfig } from './loadConfig.js';
import { packTargetOutput } from './packager.js';

function parseArgs(argv: string[]): { cmd: string; positionals: string[]; flags: Record<string, string | boolean> } {
  const [cmd = 'help', ...rest] = argv;
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = rest[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(arg);
    }
  }
  return { cmd, positionals, flags };
}

function findViteBin(startDir: string): string | null {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 8; i++) {
    const candidate = path.join(dir, 'node_modules', 'vite', 'bin', 'vite.js');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function runVite(rootDir: string, subArgs: string[], targetName: string): void {
  const viteJs = findViteBin(rootDir);
  const env = {
    ...process.env,
    RGC_TARGET: targetName,
  };
  const res = viteJs
    ? spawnSync(process.execPath, [viteJs, ...subArgs], { cwd: rootDir, stdio: 'inherit', env })
    : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', ...subArgs], {
        cwd: rootDir,
        stdio: 'inherit',
        shell: process.platform === 'win32',
        env,
      });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function printHelp(): void {
  console.log(`
@rgc/game-kit CLI — Multi-platform & Multi-cloud Game Toolchain

Usage:
  rgc init <dir> [--name <gameId>] [--title <displayName>] [--kit <dep>]
  rgc dev [--target <name>]
  rgc build [--target <name>] [--skip-gate]
  rgc pack [--target <name>] [--skip-build]
  rgc check [--target <name>]
  rgc doctor
`);
}

async function main(): Promise<void> {
  const { cmd, positionals, flags } = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'init') {
    const dir = positionals[0];
    if (!dir) {
      throw new Error('Usage: rgc init <dir> [--name <gameId>] [--title <displayName>]');
    }
    const gameId =
      typeof flags.name === 'string'
        ? flags.name
        : path.basename(path.resolve(dir)).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    const displayName = typeof flags.title === 'string' ? flags.title : gameId;
    const kitDep = typeof flags.kit === 'string' ? flags.kit : undefined;

    const created = initGameFromTemplate({
      targetDir: dir,
      gameId,
      displayName,
      kitDependency: kitDep,
    });
    console.log(`Created RGC game project "${gameId}" at: ${created}`);
    console.log('Next steps:\n  cd ' + dir + '\n  npm install\n  npm run dev');
    return;
  }

  const { configPath, config } = await loadRgcConfig(rootDir);
  const requestedTarget = typeof flags.target === 'string' ? flags.target : undefined;

  if (cmd === 'doctor') {
    console.log(`[rgc doctor] Config: ${configPath}`);
    console.log(`  gameId: ${config.gameId} (${config.displayName ?? config.gameId})`);
    for (const name of Object.keys(config.targets)) {
      const r = resolveTargetConfig(config, name);
      const cloudDesc = r.cloud.isComposite
        ? `composite(save=${r.cloud.save}, rc=${r.cloud.remoteConfig}, lb=${r.cloud.leaderboard}, tel=${r.cloud.telemetry})`
        : r.cloud.providers[0];
      console.log(
        `  - target "${name}": shell=${r.shell}, platform=${r.platform}, cloud=${cloudDesc}, maxMB=${r.gate.maxBundleMB}`,
      );
    }
    return;
  }

  const resolved = resolveTargetConfig(config, requestedTarget);
  const distDir = path.join(rootDir, 'dist');

  if (cmd === 'dev') {
    console.log(
      `[rgc dev] target="${resolved.targetName}" (shell=${resolved.shell}, platform=${resolved.platform}, cloud=${resolved.cloud.providers.join('+')})`,
    );
    runVite(rootDir, [], resolved.targetName);
    return;
  }

  if (cmd === 'build') {
    console.log(
      `[rgc build] target="${resolved.targetName}" (shell=${resolved.shell}, platform=${resolved.platform}, cloud=${resolved.cloud.providers.join('+')})`,
    );
    runVite(rootDir, ['build'], resolved.targetName);
    if (!flags['skip-gate']) {
      const report = runBundleGate(distDir, resolved);
      printGateReport(report);
      if (!report.ok) process.exit(1);
    }
    return;
  }

  if (cmd === 'check') {
    const report = runBundleGate(distDir, resolved);
    printGateReport(report);
    if (!report.ok) process.exit(1);
    return;
  }

  if (cmd === 'pack') {
    if (!flags['skip-build']) {
      console.log(
        `[rgc pack] Building target="${resolved.targetName}" (shell=${resolved.shell}, platform=${resolved.platform}, cloud=${resolved.cloud.providers.join('+')})`,
      );
      runVite(rootDir, ['build'], resolved.targetName);
    }
    const report = runBundleGate(distDir, resolved);
    printGateReport(report);
    if (!report.ok) process.exit(1);

    const packed = packTargetOutput(rootDir, distDir, resolved);
    console.log(
      `\n[rgc pack] Packaged "${packed.target}" (${packed.platform}): ${packed.outputPath} (${(packed.sizeBytes / 1024).toFixed(2)} KB)`,
    );
    for (const note of packed.notes) {
      console.log(`  • ${note}`);
    }
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run "rgc --help" to see available commands.`);
}

function printGateReport(report: ReturnType<typeof runBundleGate>): void {
  console.log(
    `[rgc gate] files=${report.fileCount}, size=${report.totalMB.toFixed(2)} MB / ${report.maxBundleMB} MB`,
  );
  for (const w of report.warnings) {
    console.warn(`  ⚠ ${w}`);
  }
  if (!report.ok) {
    console.error('❌ RGC PROD BUNDLE GATE FAILED:');
    for (const v of report.violations) {
      console.error(`  - ${v}`);
    }
  } else {
    console.log('✅ RGC PROD BUNDLE GATE PASSED (0 DEV leakage, 0 unselected platform leakage).');
  }
}

main().catch((err) => {
  console.error(`[rgc] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
