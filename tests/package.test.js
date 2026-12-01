import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from '../scripts/build.mjs';
import { packagePlugin } from '../scripts/package.mjs';
import { readStoredZip } from './helpers/unzip.js';

const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const archiveName = `study-timer-${manifest.version}.zip`;

function temporaryDirectory(t) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-package-'));
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	return directory;
}

/** A project folder with a fresh build in dist/ and a package.json. */
async function builtProject(t, { version = manifest.version } = {}) {
	const root = temporaryDirectory(t);
	await build({ out: path.join(root, 'dist') });
	fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
	return root;
}

function builtFiles(root, folder = 'dist') {
	return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap(entry => entry.isDirectory()
		? builtFiles(root, `${folder}/${entry.name}`)
		: [`${folder}/${entry.name}`]);
}

const noArchive = root => assert.equal(fs.existsSync(path.join(root, 'release')), false, 'no release folder is left behind');

test('package writes the built files under study-timer/dist/', async t => {
	const root = await builtProject(t);
	const result = packagePlugin({ root });

	assert.equal(result.file, path.join(root, 'release', archiveName));
	assert.equal(result.id, 'study-timer');
	assert.equal(result.version, manifest.version);
	assert.deepEqual(fs.readdirSync(path.join(root, 'release')), [archiveName], 'the archive is the only file in the release folder');

	const archive = fs.readFileSync(result.file);
	const entries = readStoredZip(archive);
	const built = builtFiles(root).sort();
	assert.deepEqual(built, ['LICENSE', 'README.md', 'backend.cjs', 'main.js', 'manifest.json', 'styles.css'].map(name => `dist/${name}`));
	assert.deepEqual(entries.map(entry => entry.name), built.map(name => `study-timer/${name}`));
	assert.deepEqual(result.files, entries.map(entry => entry.name));
	for (const [index, entry] of entries.entries()) {
		assert.ok(entry.data.equals(fs.readFileSync(path.join(root, built[index]))), `${entry.name} holds the built bytes`);
	}
	assert.equal(result.bytes, archive.length);
	assert.equal(result.sha256, createHash('sha256').update(archive).digest('hex'));
});

test('files in subfolders keep their place', async t => {
	const root = await builtProject(t);
	fs.mkdirSync(path.join(root, 'dist', 'assets', 'sounds'), { recursive: true });
	fs.writeFileSync(path.join(root, 'dist', 'assets', 'sounds', 'chime.txt'), 'ding');

	const names = readStoredZip(fs.readFileSync(packagePlugin({ root }).file)).map(entry => entry.name);
	assert.ok(names.includes('study-timer/dist/assets/sounds/chime.txt'), names.join(', '));
});

test('two builds of the same source give the same archive', async t => {
	const first = packagePlugin({ root: await builtProject(t) });
	const second = packagePlugin({ root: await builtProject(t) });
	assert.ok(fs.readFileSync(first.file).equals(fs.readFileSync(second.file)));
	assert.equal(first.sha256, second.sha256);
});

test('packaging again replaces the archive', async t => {
	const root = await builtProject(t);
	const first = packagePlugin({ root });
	fs.appendFileSync(path.join(root, 'dist', 'styles.css'), '\n/* changed */\n');
	const second = packagePlugin({ root });

	assert.equal(second.file, first.file);
	assert.notEqual(second.sha256, first.sha256);
	assert.equal(second.sha256, createHash('sha256').update(fs.readFileSync(second.file)).digest('hex'));
	assert.deepEqual(fs.readdirSync(path.join(root, 'release')), [archiveName]);
});

test('the archive can go to another folder', async t => {
	const root = await builtProject(t);
	const out = path.join(temporaryDirectory(t), 'artifacts');
	assert.equal(packagePlugin({ root, out }).file, path.join(out, archiveName));
	noArchive(root);
});

test('a version that differs from package.json is refused', async t => {
	const root = await builtProject(t, { version: '9.9.9' });
	assert.throws(() => packagePlugin({ root }), new RegExp(`package\\.json is version 9\\.9\\.9.*manifest\\.json is version ${manifest.version.replaceAll('.', '\\.')}`));
	noArchive(root);
});

test('an empty built file is refused', async t => {
	const root = await builtProject(t);
	fs.writeFileSync(path.join(root, 'dist', 'main.js'), '');
	assert.throws(() => packagePlugin({ root }), /main\.js is empty/);
	noArchive(root);
});

test('plugin data inside dist is refused', async t => {
	const root = await builtProject(t);
	fs.mkdirSync(path.join(root, 'dist', 'data'));
	fs.writeFileSync(path.join(root, 'dist', 'data', 'log.jsonl'), 'private');
	assert.throws(() => packagePlugin({ root }), /non-distributable/);
	noArchive(root);
});

test('a project that was not built is refused', t => {
	const root = temporaryDirectory(t);
	fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: manifest.version }));
	assert.throws(() => packagePlugin({ root }), /Missing package path.*dist/);
	noArchive(root);
});

test('a built file name the archive cannot hold is refused with what to use instead', async t => {
	const root = await builtProject(t);
	fs.writeFileSync(path.join(root, 'dist', 'white space.txt'), 'x');
	assert.throws(() => packagePlugin({ root }), /Unsupported archive path: "study-timer\/dist\/white space\.txt".*letters, digits/);
	noArchive(root);
});

test('packaging leaves dist/ as it was', async t => {
	const root = await builtProject(t);
	const snapshot = () => builtFiles(root).sort().map(name => [name, fs.readFileSync(path.join(root, name)).toString('base64')]);
	const before = snapshot();
	packagePlugin({ root });
	assert.deepEqual(snapshot(), before);
});

test('no working folder is left behind, whether packaging works or not', async t => {
	const root = await builtProject(t);
	const scratch = temporaryDirectory(t);
	// os.tmpdir() reads these each time it is called.
	const names = ['TMPDIR', 'TEMP', 'TMP'];
	const saved = names.map(name => process.env[name]);
	for (const name of names) process.env[name] = scratch;
	try {
		packagePlugin({ root });
		fs.writeFileSync(path.join(root, 'dist', 'main.js'), '');
		assert.throws(() => packagePlugin({ root }), /is empty/);
		assert.deepEqual(fs.readdirSync(scratch), []);
	} finally {
		for (const [index, name] of names.entries()) {
			if (saved[index] === undefined) delete process.env[name];
			else process.env[name] = saved[index];
		}
	}
});

test('unzip extracts the archive into the layout the plugins directory needs', async t => {
	const root = await builtProject(t);
	const { file } = packagePlugin({ root });
	const plugins = temporaryDirectory(t);
	const run = spawnSync('unzip', ['-q', file, '-d', plugins], { encoding: 'utf8' });
	if (run.error?.code === 'ENOENT') return t.skip('no unzip command on this system');
	assert.equal(run.status, 0, run.stdout + run.stderr);

	for (const name of builtFiles(root)) {
		assert.ok(
			fs.readFileSync(path.join(plugins, 'study-timer', name)).equals(fs.readFileSync(path.join(root, name))),
			`${name} is extracted unchanged`,
		);
	}
	assert.deepEqual(fs.readdirSync(plugins), ['study-timer']);
	assert.deepEqual(fs.readdirSync(path.join(plugins, 'study-timer')), ['dist']);
});
