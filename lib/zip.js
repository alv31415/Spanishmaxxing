// Reads one file out of a ZIP, the format the word lists are published in (lib/spanishforge.js).
//
// Node can undo the compression (zlib) but does not know how a ZIP is laid out, and one small reader
// is less to maintain than another package. A ZIP is a row of compressed files, followed by a table
// of contents, followed by a short end note saying where that table starts. So it is read backwards:
//   end note -> table of contents -> the entry with the wanted name -> its bytes
//
// The ZIP came from the internet, so nothing it says is believed: every position is checked against
// the real size, unpacking stops at `maxSize` (a tiny ZIP can be made to unpack into gigabytes), and
// the result must match the checksum stored beside it.
import { crc32, inflateRawSync } from 'node:zlib';

const IN_TABLE = 0x02014b50, FILE_START = 0x04034b50; // the number each of these records begins with

/** The contents of the file called `name` inside the ZIP, as a Buffer. Throws an Error if anything is not as it should be. */
export function fileFromZip(zip, name, maxSize) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); // the four bytes every end note begins with
  if (end < 0 || end + 22 > zip.length) throw new Error('not a ZIP file');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16); // where the table of contents starts
  for (let i = 0; i < count; i++) {
    // reading past the end of a Buffer throws a RangeError by itself, so a false position cannot slip through
    if (zip.readUInt32LE(at) !== IN_TABLE) throw new Error('damaged table of contents');
    const method = zip.readUInt16LE(at + 10), checksum = zip.readUInt32LE(at + 16), packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28), start = zip.readUInt32LE(at + 42);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) !== name) {
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32); // skip its extra fields and comment
      continue;
    }
    // the file itself has a header of its own, with a name and extra fields of possibly another length
    if (zip.readUInt32LE(start) !== FILE_START) throw new Error('damaged file header');
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    if (from + packed > zip.length) throw new Error('the file is cut short');
    const bytes = zip.subarray(from, from + packed);
    if (method !== 0 && method !== 8) throw new Error('unknown kind of compression');
    if (method === 0 && packed > maxSize) throw new Error('too large');
    const data = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: maxSize }); // 0: stored as it is, 8: deflate
    if (crc32(data) !== checksum) throw new Error('the checksum does not match');
    return data;
  }
  throw new Error(`no ${name} in the ZIP`);
}
