import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from '../scripts/build.mjs';

const require = createRequire(import.meta.url);

function temporaryDirectory(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-build-'));
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	return directory;
}

test('build writes a complete package', async t => {
	const out = path.join(temporaryDirectory(t), 'dist');
	assert.equal(await build({ out }), out);

	const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
	assert.equal(manifest.apiVersion, 1);
	assert.equal(manifest.id, 'study-timer');
	assert.deepEqual([manifest.main, manifest.backend, manifest.styles], ['main.js', 'backend.cjs', 'styles.css']);
	for (const file of ['main.js', 'backend.cjs', 'styles.css', 'LICENSE', 'README.md']) {
		assert.ok(fs.statSync(path.join(out, file)).isFile(), `${file} is built`);
	}

	const backend = require(path.join(out, 'backend.cjs'));
	assert.equal(typeof backend.activate, 'function', 'backend exports activate');

	const source = fs.readFileSync(path.join(out, 'main.js'), 'utf8');
	const frontend = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
	assert.equal(typeof frontend.activate, 'function', 'frontend exports activate');
});

test('build replaces stale output', async t => {
	const out = path.join(temporaryDirectory(t), 'dist');
	fs.mkdirSync(out, { recursive: true });
	fs.writeFileSync(path.join(out, 'stale.js'), '');
	await build({ out });
	assert.equal(fs.existsSync(path.join(out, 'stale.js')), false);
});

test('build refuses to delete misplaced plugin data', async t => {
	const out = path.join(temporaryDirectory(t), 'dist');
	fs.mkdirSync(path.join(out, 'data'), { recursive: true });
	fs.writeFileSync(path.join(out, 'data', 'log.jsonl'), 'keep me');
	await assert.rejects(build({ out }), /plugin data/);
	assert.equal(fs.readFileSync(path.join(out, 'data', 'log.jsonl'), 'utf8'), 'keep me');
});

test('build refuses a linked output directory', async t => {
	const directory = temporaryDirectory(t);
	const real = path.join(directory, 'elsewhere');
	fs.mkdirSync(real);
	fs.writeFileSync(path.join(real, 'precious.txt'), 'keep me');
	const out = path.join(directory, 'dist');
	fs.symlinkSync(real, out);
	await assert.rejects(build({ out }), /linked/);
	assert.equal(fs.readFileSync(path.join(real, 'precious.txt'), 'utf8'), 'keep me');
});
