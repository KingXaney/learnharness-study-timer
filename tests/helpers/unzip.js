/** A strict reader for the archives scripts/zip.mjs writes: one volume, stored
 * entries, no comments and no extra fields. It checks every field it relies on
 * and returns the entries in archive order. For tests only. */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

const LOCAL = 0x04034b50, RECORD = 0x02014b50, END = 0x06054b50;

export function readStoredZip(zip) {
	const end = zip.length - 22;
	assert.ok(end >= 0 && zip.readUInt32LE(end) === END, 'the archive ends with its end record');
	assert.equal(zip.readUInt16LE(end + 4), 0, 'one volume');
	assert.equal(zip.readUInt16LE(end + 6), 0, 'one volume');
	const count = zip.readUInt16LE(end + 10);
	assert.equal(zip.readUInt16LE(end + 8), count, 'both entry counts agree');
	const start = zip.readUInt32LE(end + 16);
	assert.equal(start + zip.readUInt32LE(end + 12), end, 'the directory ends where the end record starts');
	assert.equal(zip.readUInt16LE(end + 20), 0, 'no archive comment');

	const entries = [];
	let record = start, next = 0;
	for (let index = 0; index < count; index++) {
		assert.equal(zip.readUInt32LE(record), RECORD, 'a directory record');
		const length = zip.readUInt16LE(record + 28);
		const name = zip.toString('latin1', record + 46, record + 46 + length);
		const offset = zip.readUInt32LE(record + 42), size = zip.readUInt32LE(record + 24);
		assert.equal(zip.readUInt16LE(record + 8), 0, `${name}: no flags`);
		assert.equal(zip.readUInt16LE(record + 10), 0, `${name}: stored, not compressed`);
		assert.equal(zip.readUInt32LE(record + 20), size, `${name}: both sizes agree`);
		assert.equal(zip.readUInt16LE(record + 30), 0, `${name}: no extra field`);
		assert.equal(zip.readUInt16LE(record + 32), 0, `${name}: no comment`);
		assert.equal(offset, next, `${name}: follows the entry before it without a gap`);

		// The header in front of the data repeats the directory record.
		assert.equal(zip.readUInt32LE(offset), LOCAL, `${name}: a local header`);
		assert.ok(zip.subarray(offset + 6, offset + 26).equals(zip.subarray(record + 8, record + 28)), `${name}: header and record agree`);
		assert.equal(zip.readUInt16LE(offset + 26), length, `${name}: both name lengths agree`);
		assert.equal(zip.readUInt16LE(offset + 28), 0, `${name}: no extra field in the header`);
		assert.equal(zip.toString('latin1', offset + 30, offset + 30 + length), name, `${name}: both names agree`);

		const from = offset + 30 + length, data = zip.subarray(from, from + size);
		assert.equal(data.length, size, `${name}: all of its bytes are there`);
		// Node's own CRC-32, where this Node has one, not the one under test.
		if (typeof zlib.crc32 === 'function') assert.equal(zlib.crc32(data), zip.readUInt32LE(record + 16), `${name}: checksum`);

		const date = zip.readUInt16LE(record + 14);
		entries.push({
			name, data,
			unix: zip.readUInt16LE(record + 4) >>> 8 === 3,
			mode: zip.readUInt32LE(record + 38) >>> 16,
			date: { year: 1980 + (date >>> 9), month: (date >>> 5) & 15, day: date & 31 },
			time: zip.readUInt16LE(record + 12),
		});
		next = from + size;
		record += 46 + length;
	}
	assert.equal(next, start, 'the directory starts right after the last entry');
	assert.equal(record, end, 'nothing follows the last directory record');
	return entries;
}
