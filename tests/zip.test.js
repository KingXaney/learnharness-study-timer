import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32, zipStored } from '../scripts/zip.mjs';
import { readStoredZip } from './helpers/unzip.js';

const bytes = text => Buffer.from(text, 'utf8');

const files = () => [
	{ name: 'plugin/dist/main.js', data: bytes('export {};\n') },
	{ name: 'plugin/dist/assets/chime.txt', data: bytes('ding') },
	{ name: 'plugin/dist/empty.css', data: bytes('') },
	{ name: 'plugin/dist/Zeta.md', data: Buffer.from([0, 255, 10, 13]) },
];

test('crc32 gives the standard check values', () => {
	assert.equal(crc32(bytes('')), 0);
	assert.equal(crc32(bytes('123456789')), 0xcbf43926);
	assert.equal(crc32(bytes('The quick brown fox jumps over the lazy dog')), 0x414fa339);
	assert.equal(crc32(Buffer.from([0])), 0xd202ef8d);
	assert.equal(crc32(Buffer.from([255])), 0xff000000);
});

test('an archive gives back its files, sorted by path', () => {
	const entries = readStoredZip(zipStored(files()));
	assert.deepEqual(entries.map(entry => entry.name), [
		'plugin/dist/Zeta.md', 'plugin/dist/assets/chime.txt', 'plugin/dist/empty.css', 'plugin/dist/main.js',
	]);
	assert.deepEqual(entries.map(entry => [...entry.data]), [
		[0, 255, 10, 13], [...bytes('ding')], [], [...bytes('export {};\n')],
	]);
});

test('every file is a plain file with one fixed date', () => {
	for (const entry of readStoredZip(zipStored(files()))) {
		assert.equal(entry.unix, true, entry.name);
		assert.equal(entry.mode, 0o100644, entry.name);
		assert.deepEqual(entry.date, { year: 1980, month: 2, day: 1 }, entry.name);
		assert.equal(entry.time, 0, entry.name);
	}
});

test('the same files give the same bytes in any order', () => {
	assert.ok(zipStored(files()).equals(zipStored(files().reverse())));
});

test('typed arrays are accepted as file contents', () => {
	const [entry] = readStoredZip(zipStored([{ name: 'a.bin', data: new Uint8Array([1, 2, 3]) }]));
	assert.deepEqual([...entry.data], [1, 2, 3]);
});

test('paths outside the supported set are refused', () => {
	const unsupported = [
		'', '/etc/passwd', '../outside.js', 'a/../b.js', 'a\\b.js', 'a//b.js', 'a/',
		'.hidden', 'a/.git/config', '-rf', 'a/_private.js', 'trailing./x', 'ends-with-dot.', 'con.txt', 'a/NUL',
		'café.js', 'white space.js', `${'x'.repeat(128)}.js`, Array(30).fill('abcdefgh').join('/'),
	];
	for (const name of unsupported) {
		assert.throws(() => zipStored([{ name, data: bytes('x') }]), /Unsupported archive path/, JSON.stringify(name));
	}
});

test('a part and a path may be exactly as long as the limits', () => {
	const part = 'x'.repeat(127);
	const longest = [part, 'y'.repeat(112)].join('/');
	assert.equal(longest.length, 240);
	assert.deepEqual(readStoredZip(zipStored([{ name: longest, data: bytes('x') }])).map(entry => entry.name), [longest]);

	for (const name of [`${part}x`, `${longest}y`]) {
		assert.throws(() => zipStored([{ name, data: bytes('x') }]), /Unsupported archive path/, `${name.length} characters`);
	}
});

test('two paths that differ only in case are refused', () => {
	assert.throws(
		() => zipStored([{ name: 'p/Main.js', data: bytes('a') }, { name: 'p/main.js', data: bytes('b') }]),
		/Duplicate archive path/,
	);
});

test('a path that is both a file and a folder is refused', () => {
	// The last two pairs clash only where the file system ignores case.
	for (const names of [['p/a', 'p/a/b.js'], ['p/a/b.js', 'p/a'], ['p/A', 'p/a/b.js'], ['p/a/b/c.js', 'P']]) {
		assert.throws(
			() => zipStored(names.map(name => ({ name, data: bytes('x') }))),
			/both a file and a folder/, names.join(' and '),
		);
	}
	// A folder shared by two files is fine.
	assert.equal(readStoredZip(zipStored([{ name: 'p/a/b.js', data: bytes('x') }, { name: 'p/a/c.js', data: bytes('y') }])).length, 2);
});

test('file contents must be bytes', () => {
	assert.throws(() => zipStored([{ name: 'a.txt', data: 'text' }]), TypeError);
});
