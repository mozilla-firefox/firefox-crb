/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Reading and writing of zip records, following
//! https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
//!
//! Malformed records are reported as `InvalidData` errors, values that can't
//! be represented as `InvalidInput` errors, and archives beyond the limits of
//! the format as `FileTooLarge` errors.

use std::io::{self, Read, Seek, SeekFrom, Write};

const LOCAL_HEADER_SIGNATURE: u32 = 0x04034b50;
pub const LOCAL_HEADER_SIZE: u64 = 30;
const CDS_HEADER_SIGNATURE: u32 = 0x02014b50;
const CDS_HEADER_SIZE: u64 = 46;
const EOCDR_SIGNATURE: u32 = 0x06054b50;
const EOCDR_SIZE: u64 = 22;

const EXTENDED_TIMESTAMP_TAG: u16 = 0x5455;
const EXTENDED_TIMESTAMP_MODTIME: u8 = 0x01;
const PADDING_TAG: u16 = 0xffff;

const FLAGS_IS_UTF8: u16 = 0x800;

/// Generated on Unix by v2.3, matching infozip.
const VERSION_MADE: u16 = 0x0300 + 23;
const VERSION_NEEDED: u16 = 20;

const MAX16: u64 = 0xffff;
const MAX32: u64 = 0xffff_ffff;

/// The largest size or offset that can be recorded. The maximum values of the
/// 16 and 32 bit fields are reserved to signal ZIP64 records.
pub const MAX_SIZE: u64 = MAX32 - 1;
/// The largest number of entries that can be recorded.
pub const MAX_ENTRIES: u64 = MAX16 - 1;

pub const METHOD_STORE: u16 = 0;
pub const METHOD_DEFLATE: u16 = 8;

/// High word is S_IFREG, low word is the DOS file attribute.
pub const ATTRS_FILE: u32 = 0x8000_0000;
/// High word is S_IFDIR, low word is the DOS directory attribute.
pub const ATTRS_DIRECTORY: u32 = 0x4000_0010;
pub const PERMISSIONS_FILE: u32 = 0o644;
pub const PERMISSIONS_DIR: u32 = 0o755;

fn corrupted() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}

fn invalid_input() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidInput)
}

fn too_large() -> io::Error {
    io::Error::from(io::ErrorKind::FileTooLarge)
}

/// Combines file type attributes with unix style permissions.
pub fn zip_attrs(permissions: u32, attrs: u32) -> u32 {
    ((permissions & 0xfff) << 16) | attrs
}

/// Whether stored entries can be aligned to `align` bytes.
pub fn is_valid_alignment(align: u16) -> bool {
    (2..=32768).contains(&align) && align.is_power_of_two()
}

fn put16(buf: &mut Vec<u8>, v: u16) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn put32(buf: &mut Vec<u8>, v: u32) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn put_size(buf: &mut Vec<u8>, v: u64) -> io::Result<()> {
    if v > MAX_SIZE {
        return Err(too_large());
    }
    put32(buf, v as u32);
    Ok(())
}

fn get16(buf: &[u8], pos: usize) -> u16 {
    u16::from_le_bytes([buf[pos], buf[pos + 1]])
}

fn get32(buf: &[u8], pos: usize) -> u32 {
    u32::from_le_bytes(buf[pos..pos + 4].try_into().unwrap())
}

/// Iterates over the `(tag, start, end)` blocks of an extra field, where
/// `start..end` is the whole block including its 4 byte header.
fn extra_blocks(extra: &[u8]) -> impl Iterator<Item = (u16, usize, usize)> + '_ {
    let mut pos = 0;
    std::iter::from_fn(move || {
        if pos + 4 > extra.len() {
            return None;
        }
        let tag = get16(extra, pos);
        let end = pos + 4 + usize::from(get16(extra, pos + 2));
        if end > extra.len() {
            return None;
        }
        let block = (tag, pos, end);
        pos = end;
        Some(block)
    })
}

fn read_exact_at(file: &mut (impl Read + Seek), offset: u64, buf: &mut [u8]) -> io::Result<()> {
    file.seek(SeekFrom::Start(offset))?;
    file.read_exact(buf)
}

/// The modification time of an entry.
#[derive(Clone, Copy)]
pub struct ModTime {
    /// Local MS-DOS time and date fields.
    pub dos_time: u16,
    pub dos_date: u16,
    /// Seconds since the epoch, for the extended timestamp field.
    pub unix_seconds: u32,
}

/// An entry of the central directory, with the information needed to write its
/// local file header.
pub struct Header {
    pub name: Vec<u8>,
    pub comment: Vec<u8>,
    /// Central directory extra field.
    pub extra: Vec<u8>,
    /// Local extra field. `None` until it has been read for entries loaded
    /// from an existing archive.
    pub local_extra: Option<Vec<u8>>,
    pub crc: u32,
    pub csize: u64,
    pub usize: u64,
    pub eattr: u32,
    pub offset: u64,
    pub version_made: u16,
    pub version_needed: u16,
    pub flags: u16,
    pub method: u16,
    pub time: u16,
    pub date: u16,
    pub disk: u16,
    pub iattr: u16,
}

impl Header {
    pub fn new(name: &[u8], mod_time: ModTime, attrs: u32, offset: u64) -> io::Result<Header> {
        if name.len() as u64 > MAX16 {
            return Err(invalid_input());
        }

        let mut extra = Vec::with_capacity(9);
        put16(&mut extra, EXTENDED_TIMESTAMP_TAG);
        put16(&mut extra, 5);
        extra.push(EXTENDED_TIMESTAMP_MODTIME);
        put32(&mut extra, mod_time.unix_seconds);

        Ok(Header {
            name: name.to_vec(),
            comment: Vec::new(),
            local_extra: Some(extra.clone()),
            extra,
            crc: 0,
            csize: 0,
            usize: 0,
            eattr: attrs,
            offset,
            version_made: VERSION_MADE,
            version_needed: VERSION_NEEDED,
            // Claim a UTF-8 path in case it needs it.
            flags: FLAGS_IS_UTF8,
            method: METHOD_STORE,
            time: mod_time.dos_time,
            date: mod_time.dos_date,
            disk: 0,
            iattr: 0,
        })
    }

    pub fn is_directory(&self) -> bool {
        self.name.last() == Some(&b'/')
    }

    /// Returns the data of the extra field block with the given tag from the
    /// central directory extra field.
    pub fn extra_field(&self, tag: u16) -> Option<&[u8]> {
        extra_blocks(&self.extra)
            .find(|(t, _, _)| *t == tag)
            .map(|(_, start, end)| &self.extra[start + 4..end])
    }

    /// The modification time stored in the extended timestamp field, in
    /// seconds since the epoch.
    pub fn extended_mod_time(&self) -> Option<u32> {
        let field = self.extra_field(EXTENDED_TIMESTAMP_TAG)?;
        if field.len() >= 5 && field[0] & EXTENDED_TIMESTAMP_MODTIME != 0 {
            Some(get32(field, 1))
        } else {
            None
        }
    }

    fn local_extra_len(&self) -> u64 {
        self.local_extra.as_ref().map_or(0, Vec::len) as u64
    }

    pub fn file_header_len(&self) -> u64 {
        LOCAL_HEADER_SIZE + self.name.len() as u64 + self.local_extra_len()
    }

    pub fn write_file_header(&self, out: &mut impl Write) -> io::Result<()> {
        let local_extra = self
            .local_extra
            .as_deref()
            .ok_or_else(|| io::Error::other("local header not loaded"))?;
        let extra_len = self.local_extra_len();
        if extra_len > MAX16 {
            return Err(invalid_input());
        }

        let mut buf = Vec::with_capacity(self.file_header_len() as usize);
        put32(&mut buf, LOCAL_HEADER_SIGNATURE);
        put16(&mut buf, self.version_needed);
        put16(&mut buf, self.flags);
        put16(&mut buf, self.method);
        put16(&mut buf, self.time);
        put16(&mut buf, self.date);
        put32(&mut buf, self.crc);
        put_size(&mut buf, self.csize)?;
        put_size(&mut buf, self.usize)?;
        put16(&mut buf, self.name.len() as u16);
        put16(&mut buf, extra_len as u16);
        buf.extend_from_slice(&self.name);
        buf.extend_from_slice(local_extra);
        out.write_all(&buf)
    }

    /// Reads the local extra field of an entry loaded from an existing archive.
    /// Fails for local headers that can't be rewritten safely.
    pub fn load_local_extra(&mut self, file: &mut (impl Read + Seek)) -> io::Result<()> {
        if self.local_extra.is_some() {
            return Ok(());
        }
        let mut buf = [0u8; LOCAL_HEADER_SIZE as usize];
        read_exact_at(file, self.offset, &mut buf)?;
        if get32(&buf, 0) != LOCAL_HEADER_SIGNATURE
            || usize::from(get16(&buf, 26)) != self.name.len()
        {
            return Err(corrupted());
        }
        let mut extra = vec![0u8; usize::from(get16(&buf, 28))];
        file.seek(SeekFrom::Current(self.name.len() as i64))?;
        file.read_exact(&mut extra)?;
        self.local_extra = Some(extra);
        Ok(())
    }

    pub fn write_cds_header(&self, out: &mut impl Write) -> io::Result<u64> {
        let extra_len = self.extra.len() as u64;
        if extra_len > MAX16 || self.comment.len() as u64 > MAX16 {
            return Err(invalid_input());
        }

        let mut buf = Vec::with_capacity(
            CDS_HEADER_SIZE as usize + self.name.len() + extra_len as usize + self.comment.len(),
        );
        put32(&mut buf, CDS_HEADER_SIGNATURE);
        put16(&mut buf, self.version_made);
        put16(&mut buf, self.version_needed);
        put16(&mut buf, self.flags);
        put16(&mut buf, self.method);
        put16(&mut buf, self.time);
        put16(&mut buf, self.date);
        put32(&mut buf, self.crc);
        put_size(&mut buf, self.csize)?;
        put_size(&mut buf, self.usize)?;
        put16(&mut buf, self.name.len() as u16);
        put16(&mut buf, extra_len as u16);
        put16(&mut buf, self.comment.len() as u16);
        put16(&mut buf, self.disk);
        put16(&mut buf, self.iattr);
        put32(&mut buf, self.eattr);
        put_size(&mut buf, self.offset)?;
        buf.extend_from_slice(&self.name);
        buf.extend_from_slice(&self.extra);
        buf.extend_from_slice(&self.comment);
        out.write_all(&buf)?;
        Ok(buf.len() as u64)
    }

    pub fn read_cds_header(input: &mut impl Read) -> io::Result<Header> {
        let mut buf = [0u8; CDS_HEADER_SIZE as usize];
        input.read_exact(&mut buf)?;
        if get32(&buf, 0) != CDS_HEADER_SIGNATURE {
            return Err(corrupted());
        }

        let mut read_field = |len: u16| -> io::Result<Vec<u8>> {
            let mut field = vec![0u8; usize::from(len)];
            input.read_exact(&mut field)?;
            Ok(field)
        };
        let name = read_field(get16(&buf, 28))?;
        let extra = read_field(get16(&buf, 30))?;
        let comment = read_field(get16(&buf, 32))?;

        Ok(Header {
            name,
            comment,
            extra,
            local_extra: None,
            version_made: get16(&buf, 4),
            version_needed: get16(&buf, 6),
            flags: get16(&buf, 8),
            method: get16(&buf, 10),
            time: get16(&buf, 12),
            date: get16(&buf, 14),
            crc: get32(&buf, 16),
            csize: u64::from(get32(&buf, 20)),
            usize: u64::from(get32(&buf, 24)),
            disk: get16(&buf, 34),
            iattr: get16(&buf, 36),
            eattr: get32(&buf, 38),
            offset: u64::from(get32(&buf, 42)),
        })
    }

    /// Pads the local extra field so that the entry data starts on a multiple
    /// of `align`, which must be a valid alignment.
    pub fn pad_extra_field(&mut self, align: u16) -> io::Result<()> {
        debug_assert!(is_valid_alignment(align));
        let align = u64::from(align);
        let data_offset = self.offset + self.file_header_len();
        let mut pad = (align - data_offset % align) % align;
        if pad == 0 {
            return Ok(());
        }
        // Leave enough room for a valid extra field block header.
        while pad < 4 {
            pad += align;
        }
        if self.local_extra_len() + pad > MAX16 {
            return Err(invalid_input());
        }
        let extra = self.local_extra.as_mut().ok_or_else(invalid_input)?;
        put16(extra, PADDING_TAG);
        put16(extra, (pad - 4) as u16);
        extra.resize(extra.len() + (pad - 4) as usize, 0);
        Ok(())
    }
}

/// The location of the central directory, as found from the end of central
/// directory record.
pub struct Directory {
    pub cds_offset: u64,
    pub entries: u64,
    pub comment: Vec<u8>,
}

/// Locates the end of central directory record of a `size` bytes archive.
pub fn read_directory(file: &mut (impl Read + Seek), size: u64) -> io::Result<Directory> {
    if size <= EOCDR_SIZE {
        return Err(corrupted());
    }

    // The record is followed by a comment of at most 64KiB.
    let tail_len = size.min(EOCDR_SIZE + MAX16);
    let tail_start = size - tail_len;
    let mut tail = vec![0u8; tail_len as usize];
    read_exact_at(file, tail_start, &mut tail)?;

    let pos = (0..=tail.len() - EOCDR_SIZE as usize)
        .rev()
        .find(|&pos| get32(&tail, pos) == EOCDR_SIGNATURE)
        .ok_or_else(corrupted)?;
    let eocd = &tail[pos..];
    let comment_len = usize::from(get16(eocd, 20));
    let comment = eocd
        .get(EOCDR_SIZE as usize..EOCDR_SIZE as usize + comment_len)
        .ok_or_else(corrupted)?
        .to_vec();
    Ok(Directory {
        cds_offset: u64::from(get32(eocd, 16)),
        entries: u64::from(get16(eocd, 10)),
        comment,
    })
}

/// Writes the end of central directory record for a central directory of
/// `count` entries and `cd_size` bytes starting at `cd_offset`.
pub fn write_end_of_directory(
    out: &mut impl Write,
    count: u64,
    cd_offset: u64,
    cd_size: u64,
    comment: &[u8],
) -> io::Result<u64> {
    if count > MAX_ENTRIES {
        return Err(too_large());
    }

    let mut buf = Vec::new();
    put32(&mut buf, EOCDR_SIGNATURE);
    put16(&mut buf, 0);
    put16(&mut buf, 0);
    put16(&mut buf, count as u16);
    put16(&mut buf, count as u16);
    put_size(&mut buf, cd_size)?;
    put_size(&mut buf, cd_offset)?;
    put16(&mut buf, comment.len() as u16);
    buf.extend_from_slice(comment);
    out.write_all(&buf)?;
    Ok(buf.len() as u64)
}
