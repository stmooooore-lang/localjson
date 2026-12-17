#!/usr/bin/env node
/**
 * bin/make-screenshots.mjs — capture every missing blog screenshot locally.
 *
 * CI does not install a browser (npm ci and Playwright together are what made
 * the weekly generator fail 9 consecutive times), so screenshots are made by
 * hand with this one command and committed as ordinary PNGs:
 *
 *     node bin/make-screenshots.mjs          # every missing PNG, newest first
 *     node bin/make-screenshots.mjs --check  # only report, exit 1 if missing
 *
 * It reads the {{SCREENSHOT:name}} placeholders out of blog/posts/*.md - the
 * same syntax bin/build-blog.mjs resolves - so by definition it makes exactly
 * the images the published pages ask for, and nothing else.
 *
 * Requires: node_modules (playwright). Run `npm ci` once in this repo, then
 * `npx playwright install --with-deps chromium` if the browser is not cached.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSTS_DIR = path.join(ROOT, 'blog', 'posts');
const ASSETS_DIR = path.join(ROOT, 'blog', 'assets');

const SCREENSHOT_RE = /\{\{SCREENSHOT:([a-z0-9-]+)\}\}/g;

function namesFromMarkdown() {
    const names = new Map(); // name -> [slugs]
    for (const file of fs.readdirSync(POSTS_DIR).filter(f => f.endsWith('.md')).sort()) {
        const slug = file.replace(/\.md$/, '');
        const text = fs.readFileSync(path.join(POSTS_DIR, file), 'utf8');
        for (const m of text.matchAll(SCREENSHOT_RE)) {
            const name = m[1];
            if (!names.has(name)) names.set(name, []);
            names.get(name).push(slug);
        }
    }
    return names;
}

const checkOnly = process.argv.includes('--check');

const names = namesFromMarkdown();
if (names.size === 0) {
    console.log('[make-screenshots] no {{SCREENSHOT:...}} placeholders in blog/posts/');
    process.exit(0);
}

const missing = [...names.keys()].filter(name => !fs.existsSync(path.join(ASSETS_DIR, `${name}.png`)));

if (checkOnly) {
    for (const name of missing) {
        console.error(`[make-screenshots] MISSING blog/assets/${name}.png (used by ${names.get(name).join(', ')})`);
    }
    console.log(`[make-screenshots] ${names.size - missing.length}/${names.size} present`);
    process.exit(missing.length ? 1 : 0);
}

if (missing.length === 0) {
    console.log(`[make-screenshots] all ${names.size} screenshots present`);
    process.exit(0);
}

fs.mkdirSync(ASSETS_DIR, { recursive: true });
let failed = 0;
for (const name of missing) {
    // Delegate to bin/make-screenshot.mjs: it already loads the live site, fills
    // the JSON input, runs the analysis and captures the settled grid, so the
    // PNG this tool makes is byte-for-byte the same artefact the blog expects.
    try {
        execFileSync(process.execPath, [path.join(ROOT, 'bin', 'make-screenshot.mjs'), name], {
            cwd: ROOT,
            stdio: 'inherit',
        });
    } catch (err) {
        failed += 1;
        console.error(`[make-screenshots] FAILED ${name}: ${err && err.message ? err.message.split('\n')[0] : err}`);
    }
}

console.log(`[make-screenshots] done: ${missing.length - failed} saved, ${failed} failed`);
process.exit(failed ? 1 : 0);
