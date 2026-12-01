/** A small ZIP writer for release archives. Node built-ins only.
 * Files are stored without compression, sorted by path, with one fixed date
 * and mode, so an archive depends on nothing but the paths and bytes it holds:
 * the same files always give the same archive and the same checksum. */

// One part of a path: ASCII letters, digits, ".", "_" and "-", starting with a
// letter or digit, at most 127 characters.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,126}$/;
// Names Windows keeps for devices, with or without an extension.
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
// A whole path, as a sanity cap: by default Windows limits a full path, with the
// folder the archive is extracted into, to 260 characters.
const MAX_PATH_LENGTH = 240;
const DOS_DATE = (2 << 5) | 1; // 1 February 1980, the fixed date Gradle writes into reproducible archives too
const DOS_TIME = 0;
const REGULAR_FILE = 0o100644;
const UNIX = 3; // the "made by" host byte for Unix, so extractors read the file mode
const ZIP_VERSION = 20; // format version 2.0, enough for stored files

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
	let value = index;
	for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
	return value;
});

export function crc32(bytes) {
	let value = 0xffffffff;
	for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
	return (value ^ 0xffffffff) >>> 0;
}

/** A relative path of plain parts that every system can extract as it is. */
function supportedPath(name) {
	return typeof name === 'string' && name.length <= MAX_PATH_LENGTH
		&& name.split('/').every(part => SEGMENT.test(part) && !part.endsWith('.') && !RESERVED.test(part));
}

/** @param {{ name: string, data: Uint8Array }[]} files paths use "/" and are relative
 *  @returns {Buffer} the archive
 *  @throws for a path outside the supported set, for two paths that differ only in
 *  case, and for a path that is both a file and a folder */
export function zipStored(files) {
	const taken = new Set(), folders = new Set();
	const entries = files.map(({ name, data }) => {
		if (!(data instanceof Uint8Array)) throw new TypeError(`File contents must be bytes: ${name}`);
		if (!supportedPath(name)) {
			throw new Error(`Unsupported archive path: ${JSON.stringify(name)}. Use ASCII letters, digits, ".", "_" and "-", `
				+ `start each part with a letter or digit, and keep the path within ${MAX_PATH_LENGTH} characters.`);
		}
		// Some file systems ignore case, so two names that differ only in case could
		// not both be extracted. Nor could a name that is a file here and a folder there.
		const folded = name.toLowerCase();
		if (taken.has(folded)) throw new Error(`Duplicate archive path: ${name}`);
		const parents = [];
		for (let end = folded.indexOf('/'); end !== -1; end = folded.indexOf('/', end + 1)) parents.push(folded.slice(0, end));
		const both = folders.has(folded) ? folded : parents.find(parent => taken.has(parent));
		if (both !== undefined) throw new Error(`Archive path is both a file and a folder: ${both}`);
		taken.add(folded);
		for (const parent of parents) folders.add(parent);
		return { name: Buffer.from(name, 'latin1'), data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) };
	}).sort((a, b) => Buffer.compare(a.name, b.name));

	// The plain format counts files in 16 bits and bytes in 32. The writes below
	// throw a RangeError for a number that does not fit; nothing here comes near.
	const body = [], directory = [];
	let offset = 0;
	for (const { name, data } of entries) {
		const checksum = crc32(data);
		const header = Buffer.alloc(30);
		header.writeUInt32LE(0x04034b50, 0);
		header.writeUInt16LE(ZIP_VERSION, 4);
		header.writeUInt16LE(DOS_TIME, 10);
		header.writeUInt16LE(DOS_DATE, 12);
		header.writeUInt32LE(checksum, 14);
		header.writeUInt32LE(data.length, 18);
		header.writeUInt32LE(data.length, 22);
		header.writeUInt16LE(name.length, 26);
		const record = Buffer.alloc(46);
		record.writeUInt32LE(0x02014b50, 0);
		record.writeUInt16LE((UNIX << 8) | ZIP_VERSION, 4);
		header.copy(record, 6, 4, 30); // version, flags, method, time, date, checksum, sizes, name length
		record.writeUInt32LE((REGULAR_FILE << 16) >>> 0, 38);
		record.writeUInt32LE(offset, 42);
		body.push(header, name, data);
		directory.push(record, name);
		offset += header.length + name.length + data.length;
	}
	const records = Buffer.concat(directory);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(records.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...body, records, end]);
}
