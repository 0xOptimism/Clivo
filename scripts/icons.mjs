import { execFileSync } from 'node:child_process';
import { mkdir, copyFile } from 'node:fs/promises';

const source = 'assets/clivo.png';
function resize(size, target) {
  execFileSync('/usr/bin/sips', ['-z', String(size), String(size), source, '--out', target], {
    stdio: 'pipe',
  });
}

export async function buildIcons() {
  await mkdir('extension/icons', { recursive: true });
  for (const size of [16, 32, 48, 128]) resize(size, `extension/icons/${size}.png`);
  await copyFile('extension/icons/128.png', 'dist/renderer/clivo.png');
}

export async function buildMacIcon() {
  const iconset = 'dist/Clivo.iconset';
  await mkdir(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    resize(size, `${iconset}/icon_${size}x${size}.png`);
    resize(size * 2, `${iconset}/icon_${size}x${size}@2x.png`);
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', 'dist/Clivo.icns']);
}
