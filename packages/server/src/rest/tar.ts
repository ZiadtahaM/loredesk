import { gzipSync } from "node:zlib";

const BLOCK_SIZE = 512;

function writeString(buf: Uint8Array, offset: number, length: number, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  const count = Math.min(bytes.length, length);
  buf.set(bytes.subarray(0, count), offset);
}

function writeOctal(buf: Uint8Array, offset: number, length: number, value: number): void {
  const str = Math.max(0, Math.trunc(value))
    .toString(8)
    .padStart(length - 1, "0");
  writeString(buf, offset, length - 1, str);
  buf[offset + length - 1] = 0;
}

function splitUstarPath(path: string): { prefix: string; name: string } {
  const normalized = path.replace(/^\/+/, "");
  if (Buffer.byteLength(normalized, "utf8") <= 100) {
    return { prefix: "", name: normalized };
  }
  const slash = normalized.lastIndexOf("/");
  if (slash > 0) {
    const prefix = normalized.slice(0, slash);
    const name = normalized.slice(slash + 1);
    if (Buffer.byteLength(prefix, "utf8") <= 155 && Buffer.byteLength(name, "utf8") <= 100) {
      return { prefix, name };
    }
  }
  throw new Error(`Path too long for ustar tar header: ${normalized}`);
}

function createHeaderBlock(path: string, size: number, mtimeSeconds: number): Uint8Array {
  const header = new Uint8Array(BLOCK_SIZE);
  const { prefix, name } = splitUstarPath(path);

  writeString(header, 0, 100, name);
  writeOctal(header, 100, 8, 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, mtimeSeconds);
  // Checksum field is filled with spaces while computing checksum
  header.fill(0x20, 148, 156);
  header[156] = 0x30; // '0' = regular file
  writeString(header, 257, 6, "ustar\0");
  writeString(header, 263, 2, "00");
  if (prefix !== "") {
    writeString(header, 345, 155, prefix);
  }

  let checksum = 0;
  for (let i = 0; i < BLOCK_SIZE; i++) {
    checksum += header[i] ?? 0;
  }
  const checksumStr = checksum.toString(8).padStart(6, "0");
  writeString(header, 148, 6, checksumStr);
  header[154] = 0;
  header[155] = 0x20;

  return header;
}

/**
 * Packs a map of relative UTF-8 files into a gzipped POSIX ustar `.tar.gz` archive.
 * Uses Node's built-in `node:zlib` with zero external tar dependencies.
 */
export function createTarGz(files: ReadonlyMap<string, string>, mtimeIso?: string): Uint8Array {
  const mtimeSeconds =
    mtimeIso !== undefined && !Number.isNaN(Date.parse(mtimeIso))
      ? Math.floor(Date.parse(mtimeIso) / 1000)
      : Math.floor(Date.now() / 1000);

  const chunks: Uint8Array[] = [];
  const sortedPaths = [...files.keys()].sort((a, b) => a.localeCompare(b));

  for (const relPath of sortedPaths) {
    const content = files.get(relPath);
    if (content === undefined) continue;
    const data = Buffer.from(content, "utf8");
    chunks.push(createHeaderBlock(relPath, data.byteLength, mtimeSeconds));
    chunks.push(data);
    const remainder = data.byteLength % BLOCK_SIZE;
    if (remainder !== 0) {
      chunks.push(new Uint8Array(BLOCK_SIZE - remainder));
    }
  }

  // Two 512-byte zero blocks terminate a tar archive.
  chunks.push(new Uint8Array(BLOCK_SIZE * 2));

  const tar = Buffer.concat(chunks);
  return gzipSync(tar);
}
