/** Build the plugin package into dist/. Only dist/ is ever removed: a linked
 * dist/ and a misplaced dist/data/ are refused, and sibling data/ is not touched. */
import { build as bundle } from 'esbuild';
import { copyFile, lstat, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

async function entry(file) {
	try { return await lstat(file); }
	catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function build({ root = projectRoot, out = path.join(root, 'dist') } = {}) {
	const existing = await entry(out);
	if (existing?.isSymbolicLink()) throw new Error('Refusing to build into a linked dist directory.');
	if (existing && await entry(path.join(out, 'data'))) {
		throw new Error('Refusing to build over plugin data in dist/data. Move it to a safe place first.');
	}
	await rm(out, { recursive: true, force: true });
	await mkdir(out, { recursive: true });
	// esbuild names each module in a comment, relative to its working directory.
	// Pin that to the project so the bundles never carry a path of this machine.
	// esbuild accepts only an absolute working directory.
	const shared = { absWorkingDir: path.resolve(root), bundle: true, logLevel: 'silent' };
	await Promise.all([
		bundle({
			...shared, entryPoints: [path.join(root, 'src/frontend/main.js')], outfile: path.join(out, 'main.js'),
			format: 'esm', platform: 'browser', target: 'es2022',
		}),
		bundle({
			...shared, entryPoints: [path.join(root, 'src/backend/index.js')], outfile: path.join(out, 'backend.cjs'),
			format: 'cjs', platform: 'node', target: 'node22',
		}),
		...['manifest.json', 'LICENSE', 'README.md'].map(file => copyFile(path.join(root, file), path.join(out, file))),
		copyFile(path.join(root, 'src/styles.css'), path.join(out, 'styles.css')),
	]);
	return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	try { console.log(`Built ${await build()}`); }
	catch (error) { console.error(`[build] ${error.message}`); process.exitCode = 1; }
}
