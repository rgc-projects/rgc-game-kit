import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface InitGameOptions {
  targetDir: string;
  gameId: string;
  displayName: string;
  kitDependency?: string;
}

function copyTemplateDir(srcDir: string, dstDir: string, replacements: Record<string, string>): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const outName = entry.name === '_gitignore' ? '.gitignore' : entry.name;
    const dstPath = path.join(dstDir, outName);
    if (entry.isDirectory()) {
      copyTemplateDir(srcPath, dstPath, replacements);
    } else if (entry.isFile()) {
      let content = fs.readFileSync(srcPath, 'utf8');
      for (const [token, value] of Object.entries(replacements)) {
        content = content.split(token).join(value);
      }
      fs.writeFileSync(dstPath, content, 'utf8');
    }
  }
}

export function initGameFromTemplate(options: InitGameOptions): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const kitRoot = path.resolve(thisDir, '..', '..');
  const templateDir = path.join(kitRoot, 'templates', 'game-starter');
  if (!fs.existsSync(templateDir)) {
    throw new Error(`Starter template directory not found at ${templateDir}`);
  }

  const absTarget = path.resolve(options.targetDir);
  if (fs.existsSync(absTarget) && fs.readdirSync(absTarget).length > 0) {
    throw new Error(`Target directory is not empty: ${absTarget}`);
  }

  const kitDep =
    options.kitDependency ??
    `file:${path.relative(absTarget, kitRoot).replace(/\\/g, '/')}`;

  copyTemplateDir(templateDir, absTarget, {
    __GAME_ID__: options.gameId,
    __DISPLAY_NAME__: options.displayName,
    __KIT_DEP__: kitDep,
  });

  return absTarget;
}
