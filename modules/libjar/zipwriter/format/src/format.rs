/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Reading and writing of zip records, following
//! https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
//!
//! ZIP64 records are only emitted when a value doesn't fit in the classic
//! format, so small archives are laid out exactly as they always have been.
//!
//! Malformed records are reported as `InvalidData` errors, and values that
//! can't be represented as `InvalidInput` errors.

use std::io::{self, Read, Seek, SeekFrom, Write};

const LOCAL_HEADER_SIGNATURE: u32 = 0x04034b50;
pub const LOCAL_HEADER_SIZE: u64 = 30;
const CDS_HEADER_SIGNATURE: u32 = 0x02014b50;
const CDS_HEADER_SIZE: u64 = 46;
const EOCDR_SIGNATURE: u32 = 0x06054b50;
const EOCDR_SIZE: u64 = 22;
const ZIP64_EOCDR_SIGNATURE: u32 = 0x06064b50;
const ZIP64_EOCDR_SIZE: u64 = 56;
const ZIP64_LOCATOR_SIGNATURE: u32 = 0x07064b50;
const ZIP64_LOCATOR_SIZE: u64 = 20;

const ZIP64_EXTRA_TAG: u16 = 0x0001;
/// Size of the local ZIP64 extra field, which always holds both sizes.
const ZIP64_LOCAL_EXTRA_SIZE: usize = 20;
const EXTENDED_TIMESTAMP_TAG: u16 = 0x5455;
const EXTENDED_TIMESTAMP_MODTIME: u8 = 0x01;
const PADDING_TAG: u16 = 0xffff;

const FLAGS_IS_UTF8: u16 = 0x800;

/// Generated on Unix by v2.3, matching infozip.
const VERSION_MADE: u16 = 0x0300 + 23;
const VERSION_NEEDED: u16 = 20;
const VERSION_NEEDED_ZIP64: u16 = 45;

const MAX16: u64 = 0xffff;
const MAX32: u64 = 0xffff_ffff;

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

/// Combines file type attributes with unix style permissions.
pub fn zip_attrs(permissions: u32, attrs: u32) -> u32 {
    ((permissions & 0xfff) << 16) | attrs
}

/// Whether an entry of roughly `size` bytes may need 64-bit sizes, leaving
/// room for deflate expanding incompressible data.
pub fn size_needs_zip64(size: u64) -> bool {
    size.saturating_add(size >> 11).saturating_add(1 << 12) >= MAX32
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

fn put64(buf: &mut Vec<u8>, v: u64) {
    buf.extend_from_slice(&v.to_le_bytes());
}

fn clamp32(v: u64) -> u32 {
    v.min(MAX32) as u32
}

fn get16(buf: &[u8], pos: usize) -> u16 {
    u16::from_le_bytes([buf[pos], buf[pos + 1]])
}

fn get32(buf: &[u8], pos: usize) -> u32 {
    u32::from_le_bytes(buf[pos..pos + 4].try_into().unwrap())
}

fn get64(buf: &[u8], pos: usize) -> u64 {
    u64::from_le_bytes(buf[pos..pos + 8].try_into().unwrap())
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

fn remove_extra_block(extra: &mut Vec<u8>, tag: u16) -> Option<Vec<u8>> {
    let (_, start, end) = extra_blocks(extra).find(|(t, _, _)| *t == tag)?;
    let block = extra[start + 4..end].to_vec();
    extra.drain(start..end);
    Some(block)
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
    /// Central directory extra field, without any ZIP64 block.
    pub extra: Vec<u8>,
    /// Local extra field, without any ZIP64 block. `None` until it has been
    /// read for entries loaded from an existing archive.
    pub local_extra: Option<Vec<u8>>,
    /// Whether the local header carries a ZIP64 extra field.
    pub local_zip64: bool,
    /// Whether the local header holds a padding block in place of a ZIP64
    /// extra field, for entries whose size isn't known upfront.
    pub reserve_zip64: bool,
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
            local_zip64: false,
            reserve_zip64: false,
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

    pub fn sizes_need_zip64(&self) -> bool {
        self.usize >= MAX32 || self.csize >= MAX32
    }

    fn uses_zip64(&self) -> bool {
        self.local_zip64 || self.sizes_need_zip64() || self.offset >= MAX32
    }

    fn effective_version_needed(&self) -> u16 {
        if self.uses_zip64() {
            self.version_needed.max(VERSION_NEEDED_ZIP64)
        } else {
            self.version_needed
        }
    }

    fn effective_version_made(&self) -> u16 {
        if self.uses_zip64() && (self.version_made & 0xff) < VERSION_NEEDED_ZIP64 {
            (self.version_made & 0xff00) | VERSION_NEEDED_ZIP64
        } else {
            self.version_made
        }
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

    /// Turns the reserved padding into a ZIP64 extra field once the sizes are
    /// known to need one, without changing the length of the local header.
    pub fn use_reserved_zip64(&mut self) -> io::Result<()> {
        if self.sizes_need_zip64() && !self.local_zip64 {
            if !self.reserve_zip64 {
                return Err(io::Error::from(io::ErrorKind::FileTooLarge));
            }
            self.reserve_zip64 = false;
            self.local_zip64 = true;
        }
        Ok(())
    }

    fn local_extra_len(&self) -> u64 {
        debug_assert!(!(self.local_zip64 && self.reserve_zip64));
        let zip64 = if self.local_zip64 || self.reserve_zip64 {
            ZIP64_LOCAL_EXTRA_SIZE
        } else {
            0
        };
        (self.local_extra.as_ref().map_or(0, Vec::len) + zip64) as u64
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
        if extra_len > MAX16 || (self.sizes_need_zip64() && !self.local_zip64) {
            return Err(invalid_input());
        }

        let mut buf = Vec::with_capacity(self.file_header_len() as usize);
        put32(&mut buf, LOCAL_HEADER_SIGNATURE);
        put16(&mut buf, self.effective_version_needed());
        put16(&mut buf, self.flags);
        put16(&mut buf, self.method);
        put16(&mut buf, self.time);
        put16(&mut buf, self.date);
        put32(&mut buf, self.crc);
        if self.local_zip64 {
            put32(&mut buf, MAX32 as u32);
            put32(&mut buf, MAX32 as u32);
        } else {
            put32(&mut buf, self.csize as u32);
            put32(&mut buf, self.usize as u32);
        }
        put16(&mut buf, self.name.len() as u16);
        put16(&mut buf, extra_len as u16);
        buf.extend_from_slice(&self.name);
        if self.local_zip64 {
            put16(&mut buf, ZIP64_EXTRA_TAG);
            put16(&mut buf, (ZIP64_LOCAL_EXTRA_SIZE - 4) as u16);
            put64(&mut buf, self.usize);
            put64(&mut buf, self.csize);
        } else if self.reserve_zip64 {
            put16(&mut buf, PADDING_TAG);
            put16(&mut buf, (ZIP64_LOCAL_EXTRA_SIZE - 4) as u16);
            buf.resize(buf.len() + ZIP64_LOCAL_EXTRA_SIZE - 4, 0);
        }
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
        match remove_extra_block(&mut extra, ZIP64_EXTRA_TAG) {
            None => self.local_zip64 = false,
            Some(block) if block.len() == ZIP64_LOCAL_EXTRA_SIZE - 4 => self.local_zip64 = true,
            Some(_) => return Err(corrupted()),
        }
        self.local_extra = Some(extra);
        Ok(())
    }

    fn cds_zip64_extra(&self) -> Vec<u8> {
        let fields: Vec<u64> = [self.usize, self.csize, self.offset]
            .into_iter()
            .filter(|v| *v >= MAX32)
            .collect();
        let mut buf = Vec::new();
        if !fields.is_empty() {
            put16(&mut buf, ZIP64_EXTRA_TAG);
            put16(&mut buf, (fields.len() * 8) as u16);
            for field in fields {
                put64(&mut buf, field);
            }
        }
        buf
    }

    pub fn write_cds_header(&self, out: &mut impl Write) -> io::Result<u64> {
        let zip64 = self.cds_zip64_extra();
        let extra_len = (zip64.len() + self.extra.len()) as u64;
        if extra_len > MAX16 || self.comment.len() as u64 > MAX16 {
            return Err(invalid_input());
        }

        let mut buf = Vec::with_capacity(
            CDS_HEADER_SIZE as usize + self.name.len() + extra_len as usize + self.comment.len(),
        );
        put32(&mut buf, CDS_HEADER_SIGNATURE);
        put16(&mut buf, self.effective_version_made());
        put16(&mut buf, self.effective_version_needed());
        put16(&mut buf, self.flags);
        put16(&mut buf, self.method);
        put16(&mut buf, self.time);
        put16(&mut buf, self.date);
        put32(&mut buf, self.crc);
        put32(&mut buf, clamp32(self.csize));
        put32(&mut buf, clamp32(self.usize));
        put16(&mut buf, self.name.len() as u16);
        put16(&mut buf, extra_len as u16);
        put16(&mut buf, self.comment.len() as u16);
        put16(&mut buf, self.disk);
        put16(&mut buf, self.iattr);
        put32(&mut buf, self.eattr);
        put32(&mut buf, clamp32(self.offset));
        buf.extend_from_slice(&self.name);
        buf.extend_from_slice(&zip64);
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
        let mut extra = read_field(get16(&buf, 30))?;
        let comment = read_field(get16(&buf, 32))?;

        let mut header = Header {
            name,
            comment,
            extra: Vec::new(),
            local_extra: None,
            local_zip64: false,
            reserve_zip64: false,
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
        };

        if let Some(zip64) = remove_extra_block(&mut extra, ZIP64_EXTRA_TAG) {
            let mut pos = 0;
            for field in [&mut header.usize, &mut header.csize, &mut header.offset] {
                if *field == MAX32 {
                    if pos + 8 > zip64.len() {
                        return Err(corrupted());
                    }
                    *field = get64(&zip64, pos);
                    pos += 8;
                }
            }
        }
        header.extra = extra;
        Ok(header)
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
/// directory records.
pub struct Directory {
    pub cds_offset: u64,
    pub entries: u64,
    pub comment: Vec<u8>,
}

/// Locates the end of central directory record of a `size` bytes archive,
/// resolving the ZIP64 end of central directory record if present.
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
    let mut directory = Directory {
        cds_offset: u64::from(get32(eocd, 16)),
        entries: u64::from(get16(eocd, 10)),
        comment,
    };
    let mut cd_size = u64::from(get32(eocd, 12));

    // The central directory must end before the records that describe it.
    let eocd_offset = tail_start + pos as u64;
    let mut cd_limit = eocd_offset;
    // Only look for ZIP64 records when the classic ones point to them.
    let maybe_zip64 =
        directory.entries == MAX16 || cd_size == MAX32 || directory.cds_offset == MAX32;
    if maybe_zip64 && eocd_offset >= ZIP64_LOCATOR_SIZE {
        let locator_offset = eocd_offset - ZIP64_LOCATOR_SIZE;
        let mut locator = [0u8; ZIP64_LOCATOR_SIZE as usize];
        read_exact_at(file, locator_offset, &mut locator)?;
        if get32(&locator, 0) == ZIP64_LOCATOR_SIGNATURE {
            let record_offset = get64(&locator, 8);
            if record_offset
                .checked_add(ZIP64_EOCDR_SIZE)
                .is_none_or(|end| end > locator_offset)
            {
                return Err(corrupted());
            }
            let mut record = [0u8; ZIP64_EOCDR_SIZE as usize];
            read_exact_at(file, record_offset, &mut record)?;
            if get32(&record, 0) != ZIP64_EOCDR_SIGNATURE {
                return Err(corrupted());
            }
            directory.entries = get64(&record, 32);
            cd_size = get64(&record, 40);
            directory.cds_offset = get64(&record, 48);
            cd_limit = record_offset;
        }
    }

    if directory
        .cds_offset
        .checked_add(cd_size)
        .is_none_or(|end| end > cd_limit)
        || directory.entries > cd_size / CDS_HEADER_SIZE
    {
        return Err(corrupted());
    }

    Ok(directory)
}

/// Writes the end of central directory records for a central directory of
/// `count` entries and `cd_size` bytes starting at `cd_offset`.
pub fn write_end_of_directory(
    out: &mut impl Write,
    count: u64,
    cd_offset: u64,
    cd_size: u64,
    comment: &[u8],
) -> io::Result<u64> {
    let mut buf = Vec::new();
    if count >= MAX16 || cd_size >= MAX32 || cd_offset >= MAX32 {
        put32(&mut buf, ZIP64_EOCDR_SIGNATURE);
        put64(&mut buf, ZIP64_EOCDR_SIZE - 12);
        put16(&mut buf, (VERSION_MADE & 0xff00) | VERSION_NEEDED_ZIP64);
        put16(&mut buf, VERSION_NEEDED_ZIP64);
        put32(&mut buf, 0);
        put32(&mut buf, 0);
        put64(&mut buf, count);
        put64(&mut buf, count);
        put64(&mut buf, cd_size);
        put64(&mut buf, cd_offset);

        put32(&mut buf, ZIP64_LOCATOR_SIGNATURE);
        put32(&mut buf, 0);
        put64(&mut buf, cd_offset + cd_size);
        put32(&mut buf, 1);
    }

    put32(&mut buf, EOCDR_SIGNATURE);
    put16(&mut buf, 0);
    put16(&mut buf, 0);
    put16(&mut buf, count.min(MAX16) as u16);
    put16(&mut buf, count.min(MAX16) as u16);
    put32(&mut buf, clamp32(cd_size));
    put32(&mut buf, clamp32(cd_offset));
    put16(&mut buf, comment.len() as u16);
    buf.extend_from_slice(comment);
    out.write_all(&buf)?;
    Ok(buf.len() as u64)
}
