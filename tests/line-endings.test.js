/** The release archive holds LICENSE, README.md, manifest.json and styles.css as they
 * are on disk. A checkout that turns LF into CRLF, the default of Git for Windows,
 * would therefore give an archive with another checksum for the same commit. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(args) {
	return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/** Whether this folder is the top of its own Git checkout. A copy without `.git`,
 * or a copy inside some other repository, has no attributes of its own to check. */
function isOwnCheckout() {
	try {
		return git(['rev-parse', '--show-prefix']).trim() === '';
	} catch {
		return false;
	}
}

/** `git check-attr -z` prints path, attribute and value, each ended by a NUL. */
function attributes(files, names) {
	const fields = git(['check-attr', '-z', ...names, '--', ...files]).split('\0');
	const byFile = new Map(files.map(file => [file, {}]));
	for (let index = 0; index + 2 < fields.length; index += 3) byFile.get(fields[index])[fields[index + 1]] = fields[index + 2];
	return byFile;
}

test('Git checks every text file out with LF line endings, whatever the machine is set to', { skip: !isOwnCheckout() && 'not a Git checkout of this project' }, () => {
	const files = git(['ls-files', '-z']).split('\0').filter(Boolean);
	assert.ok(files.includes('manifest.json'), 'the tracked files are listed');

	// A file Git treats as binary (`-text`) is never converted. Every other file needs
	// `eol=lf`, which wins over `core.autocrlf` and `core.eol`.
	const convertible = [...attributes(files, ['text', 'eol'])]
		.filter(([, { text, eol }]) => text !== 'unset' && eol !== 'lf')
		.map(([file]) => file);
	assert.deepEqual(convertible, [], 'these files can be checked out with CRLF line endings');
});
