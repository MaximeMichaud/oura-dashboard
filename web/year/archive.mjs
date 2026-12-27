// Takes sleepmodel.csv out of an Oura Membership Hub ZIP without leaving the browser.
// It reads the ZIP directory and that one entry. The rest of the export is never read.
// The page also inlines this file as a classic script, so keep a single top-level declaration.
export const OuraArchive = (() => {
  const TARGET = "sleepmodel.csv";
  const MIB = 1024 * 1024;
  const MAX_CSV = 64 * MIB;
  const MAX_DIRECTORY = 8 * MIB;
  const END_SIZE = 22;
  const MAX_COMMENT = 0xffff;
  // Deflate expands up to 1032 times and WebKit inflates a whole piece before it can be stopped.
  // Small pieces keep that overshoot to about 4 MiB.
  const PIECE = 4096;

  // Error messages are shown to the person. They never quote a name found in the archive.
  const BY_HAND = "unzip the download on your computer and choose only sleepmodel.csv from its App Data folder.";
  const NOT_ZIP = `This file is not a ZIP. Choose the ZIP downloaded from Oura Membership Hub, or ${BY_HAND}`;
  const DAMAGED = `This ZIP is incomplete or damaged. Download it again from Oura Membership Hub, or ${BY_HAND}`;
  const UNSUPPORTED = `This page cannot open this type of ZIP. Instead, ${BY_HAND}`;
  const ENCRYPTED = `This ZIP is protected by a password. Instead, ${BY_HAND}`;
  const OLD_BROWSER = `This browser cannot open compressed ZIP files. Update the browser, or ${BY_HAND}`;
  const MISSING =
    "This ZIP has no sleepmodel.csv. Choose the complete ZIP downloaded from Oura Membership Hub.";
  const DUPLICATE =
    "This ZIP has more than one sleepmodel.csv. Unzip it on your computer and choose the one to use.";
  const TOO_LARGE = "sleepmodel.csv is over 64 MiB, the most this page can open.";
  const UNREADABLE = "The browser could not read this file. Check that it is still there and choose it again.";

  const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
    return n;
  });

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  async function bytes(file, start, end) {
    let buffer;
    try {
      buffer = await file.slice(start, end).arrayBuffer();
    } catch {
      throw new Error(UNREADABLE);
    }
    check(buffer.byteLength === end - start, UNREADABLE);
    return new DataView(buffer);
  }

  // The end record is the last 22 bytes unless a comment follows it, so widen the search gradually.
  async function findDirectory(file) {
    const furthest = Math.min(file.size, END_SIZE + MAX_COMMENT);
    for (let length = END_SIZE; ; length = Math.min(furthest, length * 2)) {
      const start = file.size - length;
      const tail = await bytes(file, start, file.size);
      for (let at = length - END_SIZE; at >= 0; at--) {
        if (tail.getUint32(at, true) !== 0x06054b50) continue;
        if (at + END_SIZE + tail.getUint16(at + 20, true) !== length) continue;
        const count = tail.getUint16(at + 10, true);
        const size = tail.getUint32(at + 12, true);
        const offset = tail.getUint32(at + 16, true);
        const zip64 = count === 0xffff || size === 0xffffffff || offset === 0xffffffff;
        const split = tail.getUint32(at + 4, true) !== 0 || tail.getUint16(at + 8, true) !== count;
        check(!zip64 && !split && size <= MAX_DIRECTORY, UNSUPPORTED);
        check(offset + size <= start + at, DAMAGED);
        return { count, offset, size };
      }
      check(length < furthest, DAMAGED);
    }
  }

  function isTarget(name) {
    // Some tools write "./" prefixes or Windows separators. macOS adds __MACOSX/._ copies.
    const path = name.toLowerCase().split(/[\\/]/).filter((part) => part !== ".");
    return path.at(-1) === TARGET && !path.some((part) => part === "__macosx" || part.startsWith("."));
  }

  async function findEntry(file, { count, offset, size }) {
    const directory = await bytes(file, offset, offset + size);
    const decoder = new TextDecoder();
    let entry = null;
    let at = 0;
    for (let i = 0; i < count; i++) {
      check(at + 46 <= size && directory.getUint32(at, true) === 0x02014b50, DAMAGED);
      const nameEnd = at + 46 + directory.getUint16(at + 28, true);
      const next = nameEnd + directory.getUint16(at + 30, true) + directory.getUint16(at + 32, true);
      check(next <= size, DAMAGED);
      const name = new Uint8Array(directory.buffer, at + 46, nameEnd - at - 46);
      if (isTarget(decoder.decode(name))) {
        check(!entry, DUPLICATE);
        entry = {
          name,
          encrypted: (directory.getUint16(at + 8, true) & 1) === 1,
          method: directory.getUint16(at + 10, true),
          crc: directory.getUint32(at + 16, true),
          packed: directory.getUint32(at + 20, true),
          size: directory.getUint32(at + 24, true),
          offset: directory.getUint32(at + 42, true),
          limit: offset,
        };
      }
      at = next;
    }
    check(at === size, DAMAGED);
    check(entry, MISSING);
    return entry;
  }

  // The local header repeats the name. A mismatch means the directory points at something else.
  async function findData(file, entry) {
    const nameEnd = 30 + entry.name.length;
    check(entry.offset + nameEnd <= entry.limit, DAMAGED);
    const header = await bytes(file, entry.offset, entry.offset + nameEnd);
    check(
      header.getUint32(0, true) === 0x04034b50 &&
        header.getUint16(8, true) === entry.method &&
        header.getUint16(26, true) === entry.name.length &&
        entry.name.every((byte, i) => byte === header.getUint8(30 + i)),
      DAMAGED,
    );
    const start = entry.offset + nameEnd + header.getUint16(28, true);
    check(start + entry.packed <= entry.limit, DAMAGED);
    return file.slice(start, start + entry.packed);
  }

  function inflate(data) {
    let inflater;
    try {
      inflater = new DecompressionStream("deflate-raw");
    } catch {
      throw new Error(OLD_BROWSER);
    }
    const pieces = new TransformStream({
      transform(chunk, controller) {
        for (let at = 0; at < chunk.length; at += PIECE) controller.enqueue(chunk.subarray(at, at + PIECE));
      },
    });
    return data.stream().pipeThrough(pieces).pipeThrough(inflater);
  }

  async function extract(file, entry) {
    const data = await findData(file, entry);
    const reader = (entry.method === 8 ? inflate(data) : data.stream()).getReader();
    const chunks = [];
    let size = 0;
    let crc = -1;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        // The declared size is already known to be under the limit.
        if (size > entry.size) break;
        for (const byte of value) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
        chunks.push(value);
      }
    } catch {
      size = -1;
    }
    reader.cancel().catch(() => {});
    if (size !== entry.size || (crc ^ -1) >>> 0 !== entry.crc) {
      // Browsers report bad data and a file removed midway with the same error. Reading the
      // signature again tells them apart.
      await bytes(file, 0, 2);
      throw new Error(DAMAGED);
    }
    return new Blob(chunks, { type: "text/csv" });
  }

  async function read(file) {
    check(typeof file?.slice === "function" && file.size >= END_SIZE, NOT_ZIP);
    check((await bytes(file, 0, 2)).getUint16(0) === 0x504b, NOT_ZIP);
    const entry = await findEntry(file, await findDirectory(file));
    check(!entry.encrypted, ENCRYPTED);
    check(entry.method === 0 || entry.method === 8, UNSUPPORTED);
    check(entry.packed !== 0xffffffff && entry.size !== 0xffffffff && entry.offset !== 0xffffffff, UNSUPPORTED);
    check(entry.size <= MAX_CSV, TOO_LARGE);
    check(entry.method === 8 || entry.packed === entry.size, DAMAGED);
    return extract(file, entry);
  }

  return { read };
})();
