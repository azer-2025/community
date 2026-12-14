import { copyFile } from 'node:fs/promises';
import { build, loadEnv } from 'vite';

const env = loadEnv('native', process.cwd());
const origin = new URL(env.VITE_NATIVE_API_ORIGIN || 'about:blank');
if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
  throw new Error('Set VITE_NATIVE_API_ORIGIN to the resident API HTTPS origin');
}

await build({ mode: 'native', build: { outDir: 'native-dist/r', emptyOutDir: true } });
await copyFile('native-dist/r/index.html', 'native-dist/index.html');
