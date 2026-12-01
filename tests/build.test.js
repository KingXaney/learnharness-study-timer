import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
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

test('build output does not depend on the folder it is started from', async t => {
	const directory = temporaryDirectory(t);
	const here = path.join(directory, 'here', 'dist');
	const elsewhere = path.join(directory, 'elsewhere', 'dist');
	await build({ out: here });
	// esbuild does not follow a later process.chdir(), so the second build runs
	// in a process of its own that starts in the other folder.
	const script = `import { build } from ${JSON.stringify(new URL('../scripts/build.mjs', import.meta.url).href)};`
		+ ` await build({ out: ${JSON.stringify(elsewhere)} });`;
	const run = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { cwd: directory, encoding: 'utf8' });
	assert.equal(run.status, 0, run.stderr);

	for (const file of ['main.js', 'backend.cjs']) {
		assert.ok(
			fs.readFileSync(path.join(here, file)).equals(fs.readFileSync(path.join(elsewhere, file))),
			`${file} is the same when the build starts in another folder`,
		);
	}
	// Module comments name files inside the project, never a path on this machine.
	assert.match(fs.readFileSync(path.join(elsewhere, 'backend.cjs'), 'utf8'), /^\/\/ src\/backend\/index\.js$/m);
});

test('a relative project folder gives the same build', async t => {
	const directory = temporaryDirectory(t);
	const root = fileURLToPath(new URL('..', import.meta.url));
	const fromAbsolute = path.join(directory, 'absolute', 'dist');
	const fromRelative = path.join(directory, 'relative', 'dist');
	await build({ root, out: fromAbsolute });
	await build({ root: path.relative(process.cwd(), root) || '.', out: fromRelative });

	const files = fs.readdirSync(fromAbsolute).sort();
	assert.deepEqual(fs.readdirSync(fromRelative).sort(), files);
	for (const file of files) {
		assert.ok(fs.readFileSync(path.join(fromAbsolute, file)).equals(fs.readFileSync(path.join(fromRelative, file))), `${file} is the same`);
	}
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

test('the local-install helper accepts the built package', async t => {
	const { installPluginLocal } = await import('../scripts/install-plugin-local.mjs');
	const directory = temporaryDirectory(t);
	const project = path.join(directory, 'project');
	const pluginsDirectory = path.join(directory, 'plugins');
	fs.mkdirSync(project);
	fs.mkdirSync(pluginsDirectory);
	await build({ out: path.join(project, 'dist') });

	const result = installPluginLocal({ project, pluginsDirectory });
	assert.equal(result.id, 'study-timer');
	assert.equal(result.copied, true);
	const installed = path.join(fs.realpathSync(pluginsDirectory), 'study-timer', 'dist');
	assert.equal(result.directory, installed);
	for (const file of ['manifest.json', 'main.js', 'backend.cjs', 'styles.css']) {
		assert.ok(fs.statSync(path.join(installed, file)).isFile(), `${file} is installed`);
	}
});
