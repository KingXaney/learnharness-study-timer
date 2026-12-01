/** Write the release archive: release/<id>-<version>.zip.
 * It holds the plugin exactly as scripts/install-plugin-local.mjs places it in
 * a plugins directory, under <id>/dist/, so extracting the archive there is a
 * manual install. Run the build first: this script never builds or changes dist/. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installPluginLocal } from './install-plugin-local.mjs';
import { zipStored } from './zip.mjs';

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function filesUnder(directory, prefix) {
	return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
		const name = `${prefix}${entry.name}`, location = path.join(directory, entry.name);
		return entry.isDirectory() ? filesUnder(location, `${name}/`) : [{ name, data: fs.readFileSync(location) }];
	});
}

export function packagePlugin({ root = projectRoot, out = path.join(root, 'release') } = {}) {
	// Let the install helper decide what belongs in a package. It checks the
	// manifest and its entry files and refuses links, plugin data and credential files.
	const plugins = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-package-'));
	try {
		const { id, directory } = installPluginLocal({ project: root, pluginsDirectory: plugins });
		const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
		// A release is tagged with the manifest version; keep npm's copy in step.
		const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
		if (version !== manifest.version) {
			throw new Error(`package.json is version ${version} but manifest.json is version ${manifest.version}`);
		}
		for (const built of [manifest.main, manifest.backend, manifest.styles]) {
			if (built && fs.statSync(path.join(directory, built)).size === 0) throw new Error(`Built file ${built} is empty`);
		}

		const files = filesUnder(directory, `${id}/dist/`);
		const archive = zipStored(files);
		const file = path.join(out, `${id}-${manifest.version}.zip`);
		fs.mkdirSync(out, { recursive: true });
		fs.writeFileSync(file, archive);
		return {
			file, id, version: manifest.version,
			files: files.map(entry => entry.name).sort(),
			bytes: archive.length,
			sha256: createHash('sha256').update(archive).digest('hex'),
		};
	} finally { fs.rmSync(plugins, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	try {
		const result = packagePlugin();
		console.log(`[package] ${result.file}`);
		console.log(`[package] ${result.files.length} files, ${result.bytes} bytes`);
		console.log(`[package] sha256 ${result.sha256}`);
	} catch (error) { console.error(`[package] ${error.message}`); process.exitCode = 1; }
}
