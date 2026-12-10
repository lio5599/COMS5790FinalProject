// Reads files out of a .zip archive. A .docx file is a zip archive of XML
// files, so this is all we need to open one.
//
// It uses the browser's built-in DecompressionStream (also in Node 22, which
// runs the tests), so no library is needed. It only handles what .docx files
// use: "stored" and "deflate" entries, no passwords, and no ZIP64 (archives
// over 4 GB).
//
// Zip layout, read from the end: an "end of central directory" record points
// to the central directory, which lists every file with its size and where
// its data starts.

export class ZipError extends Error {}

export interface ZipEntry {
  name: string;
  flags: number;
  /** 0 = stored (not compressed), 8 = deflate. */
  method: number;
  compressedSize: number;
  localOffset: number;
}

const END_RECORD = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

/** Lists the files in a zip archive by name. Throws ZipError if the bytes aren't a zip archive. */
export function listZip(bytes: Uint8Array<ArrayBuffer>): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // The end record is the last 22 bytes, unless the archive has a comment
  // (up to 65,535 bytes) after it.
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 0xffff; i--) {
    if (view.getUint32(i, true) === END_RECORD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new ZipError("it isn't a zip archive");

  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError("it uses ZIP64, which isn't supported");

  const names = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== DIRECTORY_ENTRY) {
      throw new ZipError("its list of files is damaged");
    }
    const nameLength = view.getUint16(p + 28, true);
    const name = names.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    entries.set(name, {
      name,
      flags: view.getUint16(p + 8, true),
      method: view.getUint16(p + 10, true),
      compressedSize: view.getUint32(p + 20, true),
      localOffset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return entries;
}

/** Returns one file's contents, decompressed. Throws ZipError if it can't. */
export async function readZipEntry(bytes: Uint8Array<ArrayBuffer>, entry: ZipEntry): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.flags & 1) throw new ZipError("it is password-protected");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.localOffset;
  if (p + 30 > bytes.length || view.getUint32(p, true) !== LOCAL_HEADER) {
    throw new ZipError(`"${entry.name}" inside it is damaged`);
  }
  // The data starts after this file's own header, name and extra field.
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new ZipError(`"${entry.name}" inside it is cut off`);

  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new ZipError(`"${entry.name}" inside it uses an unsupported compression method`);
  try {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new ZipError(`"${entry.name}" inside it is damaged`);
  }
}
