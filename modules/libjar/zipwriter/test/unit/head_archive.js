/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* import-globals-from head_zipwriter.js */

const ZIP_EOCDR_SIGNATURE = 0x06054b50;
const ZIP64_EOCDR_SIGNATURE = 0x06064b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP_CDS_SIGNATURE = 0x02014b50;
const ZIP_FILE_HEADER_SIGNATURE = 0x04034b50;
const ZIP64_EXTRA_TAG = 0x0001;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_EOCDR_SIZE = 56;

const FOUR_GIB = 2 ** 32;
const time = 1199145600000; // Jan 1st 2008

// Reads `length` bytes at `offset` of the archive, returning accessors that
// take absolute file positions so that large archives never need to be loaded
// in memory.
async function readRange(offset, length) {
  let bytes = await IOUtils.read(tmpFile.path, { offset, maxBytes: length });
  let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = (pos, size) => {
    let rel = pos - offset;
    if (rel < 0 || rel + size > bytes.byteLength) {
      throw new Error(`Read of ${size} bytes at ${pos} is out of range`);
    }
    return rel;
  };
  return {
    u16: pos => view.getUint16(at(pos, 2), true),
    u32: pos => view.getUint32(at(pos, 4), true),
    u64: pos =>
      view.getUint32(at(pos, 8), true) +
      view.getUint32(at(pos, 8) + 4, true) * FOUR_GIB,
    bytes: (pos, size) => bytes.subarray(at(pos, size), at(pos, size) + size),
    string: (pos, size) =>
      String.fromCharCode(
        ...bytes.subarray(at(pos, size), at(pos, size) + size)
      ),
  };
}

// Returns the end of central directory information, resolving ZIP64 records.
async function readEOCD() {
  let size = (await IOUtils.stat(tmpFile.path)).size;
  let tailStart = Math.max(0, size - ZIP_EOCDR_HEADER_SIZE - 0xffff);
  let tail = await readRange(tailStart, size - tailStart);
  let eocd = size - ZIP_EOCDR_HEADER_SIZE;
  while (eocd > tailStart && tail.u32(eocd) != ZIP_EOCDR_SIGNATURE) {
    eocd--;
  }
  Assert.equal(tail.u32(eocd), ZIP_EOCDR_SIGNATURE);
  Assert.equal(eocd + ZIP_EOCDR_HEADER_SIZE + tail.u16(eocd + 20), size);
  let result = {
    count: tail.u16(eocd + 10),
    cdSize: tail.u32(eocd + 12),
    cdOffset: tail.u32(eocd + 16),
    zip64: false,
  };
  let locator = eocd - ZIP64_LOCATOR_SIZE;
  if (locator < 0) {
    return result;
  }
  let locatorView = await readRange(locator, ZIP64_LOCATOR_SIZE);
  if (locatorView.u32(locator) != ZIP64_LOCATOR_SIGNATURE) {
    return result;
  }
  let recordOffset = locatorView.u64(locator + 8);
  Assert.equal(recordOffset, locator - ZIP64_EOCDR_SIZE);
  let record = await readRange(recordOffset, ZIP64_EOCDR_SIZE);
  Assert.equal(record.u32(recordOffset), ZIP64_EOCDR_SIGNATURE);
  Assert.equal(record.u64(recordOffset + 4), ZIP64_EOCDR_SIZE - 12);
  result.eocdCount = result.count;
  result.eocdCdOffset = result.cdOffset;
  result.count = record.u64(recordOffset + 32);
  Assert.equal(record.u64(recordOffset + 24), result.count);
  result.cdSize = record.u64(recordOffset + 40);
  result.cdOffset = record.u64(recordOffset + 48);
  result.zip64 = true;
  return result;
}

function findExtra(view, start, length, tag) {
  let pos = start;
  while (pos + 4 <= start + length) {
    let id = view.u16(pos);
    let size = view.u16(pos + 2);
    if (id == tag) {
      return { pos: pos + 4, size };
    }
    pos += 4 + size;
  }
  return null;
}

// Parses every central directory entry, resolving ZIP64 extra fields.
async function readCentralDirectory() {
  let eocd = await readEOCD();
  let view = await readRange(eocd.cdOffset, eocd.cdSize);
  let entries = [];
  let pos = eocd.cdOffset;
  for (let i = 0; i < eocd.count; i++) {
    if (view.u32(pos) != ZIP_CDS_SIGNATURE) {
      Assert.ok(false, "Bad central directory signature for entry " + i);
    }
    let entry = {
      versionNeeded: view.u16(pos + 6),
      method: view.u16(pos + 10),
      crc: view.u32(pos + 16),
      csize: view.u32(pos + 20),
      usize: view.u32(pos + 24),
      offset: view.u32(pos + 42),
      zip64Fields: [],
    };
    let nameLength = view.u16(pos + 28);
    let extraLength = view.u16(pos + 30);
    let commentLength = view.u16(pos + 32);
    entry.name = view.string(pos + 46, nameLength);
    let extra = findExtra(
      view,
      pos + 46 + nameLength,
      extraLength,
      ZIP64_EXTRA_TAG
    );
    entry.zip64 = !!extra;
    if (extra) {
      let field = extra.pos;
      for (let key of ["usize", "csize", "offset"]) {
        if (entry[key] == 0xffffffff) {
          entry[key] = view.u64(field);
          entry.zip64Fields.push(key);
          field += 8;
        }
      }
      if (field != extra.pos + extra.size) {
        Assert.ok(false, "Bad ZIP64 extra field size for " + entry.name);
      }
    }
    entries.push(entry);
    pos += 46 + nameLength + extraLength + commentLength;
  }
  Assert.equal(pos, eocd.cdOffset + eocd.cdSize);
  return { eocd, entries };
}

async function readLocalHeader(offset) {
  let fixed = await readRange(offset, ZIP_FILE_HEADER_SIZE);
  Assert.equal(fixed.u32(offset), ZIP_FILE_HEADER_SIGNATURE);
  let nameLength = fixed.u16(offset + 26);
  let extraLength = fixed.u16(offset + 28);
  let view = await readRange(
    offset,
    ZIP_FILE_HEADER_SIZE + nameLength + extraLength
  );
  let header = {
    versionNeeded: view.u16(offset + 4),
    crc: view.u32(offset + 14),
    csize: view.u32(offset + 18),
    usize: view.u32(offset + 22),
    name: view.string(offset + 30, nameLength),
  };
  let extra = findExtra(
    view,
    offset + 30 + nameLength,
    extraLength,
    ZIP64_EXTRA_TAG
  );
  header.zip64 = !!extra;
  if (extra) {
    Assert.equal(header.usize, 0xffffffff);
    Assert.equal(header.csize, 0xffffffff);
    Assert.equal(extra.size, 16);
    header.usize = view.u64(extra.pos);
    header.csize = view.u64(extra.pos + 8);
  }
  header.dataOffset = offset + 30 + nameLength + extraLength;
  return header;
}

function addString(name, data, queue = false) {
  let stream = Cc["@mozilla.org/io/string-input-stream;1"].createInstance(
    Ci.nsIStringInputStream
  );
  stream.setByteStringData(data);
  zipW.addEntryStream(
    name,
    time * PR_USEC_PER_MSEC,
    Ci.nsIZipWriter.COMPRESSION_NONE,
    stream,
    queue
  );
}

function processQueue() {
  return new Promise((resolve, reject) => {
    zipW.processQueue(
      {
        onStartRequest() {},
        onStopRequest(request, status) {
          if (Components.isSuccessCode(status)) {
            resolve();
          } else {
            reject(new Error("Queue failed: " + status));
          }
        },
      },
      null
    );
  });
}

function readEntry(name) {
  let zipR = new ZipReader(tmpFile);
  try {
    let stream = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
      Ci.nsIScriptableInputStream
    );
    stream.init(zipR.getInputStream(name));
    let data = stream.readBytes(stream.available());
    stream.close();
    return data;
  } finally {
    zipR.close();
  }
}

// Creates a sparse file of the given size that is all zeroes except its last
// byte, which is 1.
function createSparseFile(name, size) {
  let file = tmpDir.clone();
  file.append(name);
  let stream = Cc["@mozilla.org/network/file-output-stream;1"].createInstance(
    Ci.nsIFileOutputStream
  );
  stream.init(file, PR_WRONLY | PR_CREATE_FILE | PR_TRUNCATE, 0o644, 0);
  stream
    .QueryInterface(Ci.nsISeekableStream)
    .seek(Ci.nsISeekableStream.NS_SEEK_SET, size - 1);
  stream.write("\x01", 1);
  stream.close();
  Assert.equal(file.fileSize, size);
  return file;
}
