import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const webPublicImages = join(rootDir, 'apps', 'web', 'public', 'images');
const webIcon = join(rootDir, 'apps', 'web', 'src', 'app', 'icon.svg');
const showcasePublic = join(rootDir, 'showcase', 'public');
const distDir = join(rootDir, 'showcase', 'dist');

if (!existsSync(webPublicImages)) {
  throw new Error(`Missing storefront images directory: ${webPublicImages}`);
}

if (!existsSync(showcasePublic)) {
  throw new Error(`Missing showcase public directory: ${showcasePublic}`);
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

// 1. Copy showcase static files
cpSync(showcasePublic, distDir, { recursive: true });

// 2. Copy curated OFFHOUR garment & editorial images from apps/web
cpSync(webPublicImages, join(distDir, 'images'), { recursive: true });

// 3. Copy SVG favicon if present
if (existsSync(webIcon)) {
  cpSync(webIcon, join(distDir, 'icon.svg'));
}

// 4. Print build summary
function walk(dir, prefix = '') {
  const entries = readdirSync(dir).sort();
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) {
      files.push(...walk(full, rel));
    } else {
      files.push({ rel, bytes: statSync(full).size });
    }
  }
  return files;
}

const outputFiles = walk(distDir);
console.log(`Built OFFHOUR static showcase -> showcase/dist (${outputFiles.length} files):`);
for (const f of outputFiles) {
  console.log(`  - ${f.rel} (${(f.bytes / 1024).toFixed(1)} KB)`);
}
