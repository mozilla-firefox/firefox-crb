/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/
 */

/* import-globals-from head_zipwriter.js */

const ZIP_EOCDR_SIGNATURE = 0x06054b50;
const ZIP_CDS_SIGNATURE = 0x02014b50;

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
    string: (pos, size) =>
      String.fromCharCode(
        ...bytes.subarray(at(pos, size), at(pos, size) + size)
      ),
  };
}

// Returns the end of central directory information.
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
  return {
    count: tail.u16(eocd + 10),
    cdSize: tail.u32(eocd + 12),
    cdOffset: tail.u32(eocd + 16),
  };
}

// Parses every central directory entry.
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
    };
    let nameLength = view.u16(pos + 28);
    let extraLength = view.u16(pos + 30);
    let commentLength = view.u16(pos + 32);
    entry.name = view.string(pos + 46, nameLength);
    entries.push(entry);
    pos += 46 + nameLength + extraLength + commentLength;
  }
  Assert.equal(pos, eocd.cdOffset + eocd.cdSize);
  return { eocd, entries };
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
