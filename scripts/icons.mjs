import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';

function resize(source, size, target) {
  execFileSync('/usr/bin/sips', ['-z', String(size), String(size), source, '--out', target], {
    stdio: 'pipe',
  });
}

export async function buildIcons() {
  await mkdir('extension/icons', { recursive: true });
  for (const size of [16, 32, 48, 128])
    resize('assets/clivo.png', size, `extension/icons/${size}.png`);
}

export async function buildMacIcon() {
  const source = 'assets/melie/icon.png';
  const iconset = 'dist/Clivo.iconset';
  await mkdir(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    resize(source, size, `${iconset}/icon_${size}x${size}.png`);
    resize(source, size * 2, `${iconset}/icon_${size}x${size}@2x.png`);
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', 'dist/Clivo.icns']);
}
