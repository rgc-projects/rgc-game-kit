import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RgcGameConfig } from '../config/types.js';

const CONFIG_CANDIDATES = ['rgc.config.ts', 'rgc.config.mjs', 'rgc.config.js', 'rgc.config.json'];

export interface LoadedConfigResult {
  configPath: string;
  config: RgcGameConfig;
}

/**
 * Loads `rgc.config.{ts,mjs,js,json}` from a game root directory.
 * For `.ts` files, uses Vite's bundled `esbuild` to transpile cleanly in memory.
 */
export async function loadRgcConfig(rootDir: string): Promise<LoadedConfigResult> {
  let configPath: string | null = null;
  for (const name of CONFIG_CANDIDATES) {
    const candidate = path.join(rootDir, name);
    if (fs.existsSync(candidate)) {
      configPath = candidate;
      break;
    }
  }

  if (!configPath) {
    throw new Error(
      `No rgc.config.{ts,mjs,js,json} found in ${rootDir}. Run "rgc init" or create rgc.config.ts.`,
    );
  }

  if (configPath.endsWith('.json')) {
    const raw = fs.readFileSync(configPath, 'utf8');
    return { configPath, config: JSON.parse(raw) as RgcGameConfig };
  }

  if (configPath.endsWith('.mjs') || configPath.endsWith('.js')) {
    const mod = (await import(pathToFileURL(configPath).href)) as { default?: RgcGameConfig };
    if (!mod.default) {
      throw new Error(`${configPath} must export default an RgcGameConfig object.`);
    }
    return { configPath, config: mod.default };
  }

  // TypeScript config: transpile with esbuild into a temporary .mjs inside node_modules/.rgc-tmp or os tmp
  const tsSource = fs.readFileSync(configPath, 'utf8');
  const esbuild = await tryImportEsbuild(rootDir);
  let jsCode: string;

  if (esbuild) {
    const transformed = await esbuild.transform(tsSource, {
      loader: 'ts',
      format: 'esm',
      target: 'node18',
    });
    jsCode = transformed.code;
  } else {
    // Minimal strip fallback when esbuild isn't installed in a minimal project
    jsCode = tsSource
      .replace(/import\s+type\s+[^;]+;?/g, '')
      .replace(/export\s+default\s+defineRgcConfig\s*\(/g, 'export default (');
  }

  // Strip defineRgcConfig import so temp module executes cleanly from any directory
  jsCode = jsCode.replace(
    /import\s*\{[^}]*defineRgcConfig[^}]*\}\s*from\s*['"][^'"]+['"];?/g,
    'const defineRgcConfig = (c) => c;',
  );

  const tmpDir = path.join(rootDir, '.rgc-tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmpFile = path.join(tmpDir, `rgc.config.${Date.now()}.mjs`);
  try {
    fs.writeFileSync(tmpFile, jsCode, 'utf8');
    const mod = (await import(pathToFileURL(tmpFile).href)) as { default?: RgcGameConfig };
    if (!mod.default) {
      throw new Error(`${configPath} must export default an RgcGameConfig object.`);
    }
    return { configPath, config: mod.default };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function tryImportEsbuild(
  rootDir: string,
): Promise<{ transform: (code: string, opts: Record<string, unknown>) => Promise<{ code: string }> } | null> {
  const candidates = [
    path.join(rootDir, 'node_modules', 'esbuild', 'lib', 'main.js'),
    'esbuild',
  ];
  for (const id of candidates) {
    try {
      const target = id.endsWith('.js') ? pathToFileURL(id).href : id;
      const mod = (await import(target)) as {
        transform?: (code: string, opts: Record<string, unknown>) => Promise<{ code: string }>;
        default?: { transform?: (code: string, opts: Record<string, unknown>) => Promise<{ code: string }> };
      };
      const api = mod.transform ? mod : mod.default;
      if (api?.transform) return api as { transform: (code: string, opts: Record<string, unknown>) => Promise<{ code: string }> };
    } catch {
      // try next candidate
    }
  }
  return null;
}
