/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::collections::HashMap;
use std::io::{self, Read, Seek, SeekFrom, Write};

use crate::format::*;

const PAGE: u64 = 4096;
const FOUR_GIB: u64 = 1 << 32;
const HELLO_CRC: u32 = 0x3610a686;
const MOD_TIME: ModTime = ModTime {
    dos_time: 0,
    dos_date: 0x3821,
    unix_seconds: 1_199_145_600,
};

/// An in-memory file where only the pages that have been written to take up
/// space, so that archives larger than 4 GiB can be laid out cheaply.
#[derive(Default)]
struct SparseFile {
    pages: HashMap<u64, Vec<u8>>,
    len: u64,
    pos: u64,
}

impl SparseFile {
    fn contents(&mut self) -> Vec<u8> {
        let mut data = Vec::new();
        self.seek(SeekFrom::Start(0)).unwrap();
        self.read_to_end(&mut data).unwrap();
        data
    }
}

impl Read for SparseFile {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = (buf.len() as u64).min(self.len.saturating_sub(self.pos)) as usize;
        for (i, byte) in buf[..n].iter_mut().enumerate() {
            let at = self.pos + i as u64;
            *byte = self
                .pages
                .get(&(at / PAGE))
                .map_or(0, |page| page[(at % PAGE) as usize]);
        }
        self.pos += n as u64;
        Ok(n)
    }
}

impl Write for SparseFile {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        for (i, &byte) in buf.iter().enumerate() {
            let at = self.pos + i as u64;
            self.pages
                .entry(at / PAGE)
                .or_insert_with(|| vec![0; PAGE as usize])[(at % PAGE) as usize] = byte;
        }
        self.pos += buf.len() as u64;
        self.len = self.len.max(self.pos);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Seek for SparseFile {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        let pos = match pos {
            SeekFrom::Start(pos) => Some(pos),
            SeekFrom::End(delta) => self.len.checked_add_signed(delta),
            SeekFrom::Current(delta) => self.pos.checked_add_signed(delta),
        };
        self.pos = pos.ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
        Ok(self.pos)
    }
}

#[derive(Default)]
struct Archive {
    file: SparseFile,
    headers: Vec<Header>,
}

impl Archive {
    /// Appends a stored entry of `size` bytes, starting with `data` and
    /// followed by zeroes.
    fn add(&mut self, name: &str, data: &[u8], size: u64, crc: u32) {
        let offset = self.file.len;
        let attrs = zip_attrs(PERMISSIONS_FILE, ATTRS_FILE);
        let mut header = Header::new(name.as_bytes(), MOD_TIME, attrs, offset).unwrap();
        header.crc = crc;
        header.usize = size;
        header.csize = size;
        header.local_zip64 = header.sizes_need_zip64();
        self.file.seek(SeekFrom::Start(offset)).unwrap();
        header.write_file_header(&mut self.file).unwrap();
        self.file.write_all(data).unwrap();
        self.file.len = offset + header.file_header_len() + size;
        self.headers.push(header);
    }

    /// Same as `add`, but for an entry whose size isn't known until its data
    /// has been written.
    fn add_reserved(&mut self, name: &str, data: &[u8], size: u64, crc: u32) {
        let offset = self.file.len;
        let attrs = zip_attrs(PERMISSIONS_FILE, ATTRS_FILE);
        let mut header = Header::new(name.as_bytes(), MOD_TIME, attrs, offset).unwrap();
        header.reserve_zip64 = true;
        self.file.seek(SeekFrom::Start(offset)).unwrap();
        header.write_file_header(&mut self.file).unwrap();
        let reserved_len = header.file_header_len();

        header.crc = crc;
        header.usize = size;
        header.csize = size;
        header.use_reserved_zip64().unwrap();
        assert_eq!(header.file_header_len(), reserved_len);
        self.file.seek(SeekFrom::Start(offset)).unwrap();
        header.write_file_header(&mut self.file).unwrap();
        self.file.write_all(data).unwrap();
        self.file.len = offset + reserved_len + size;
        self.headers.push(header);
    }

    fn finish(&mut self, comment: &[u8]) {
        let cd_offset = self.file.len;
        self.file.seek(SeekFrom::Start(cd_offset)).unwrap();
        let mut cd_size = 0;
        for header in &self.headers {
            cd_size += header.write_cds_header(&mut self.file).unwrap();
        }
        let count = self.headers.len() as u64;
        write_end_of_directory(&mut self.file, count, cd_offset, cd_size, comment).unwrap();
    }

    fn read_back(&mut self) -> (Directory, Vec<Header>) {
        let size = self.file.len;
        let directory = read_directory(&mut self.file, size).unwrap();
        self.file
            .seek(SeekFrom::Start(directory.cds_offset))
            .unwrap();
        let headers = (0..directory.entries)
            .map(|_| Header::read_cds_header(&mut self.file).unwrap())
            .collect();
        (directory, headers)
    }
}

fn contains(haystack: &[u8], needle: u32) -> bool {
    haystack
        .windows(4)
        .any(|window| window == needle.to_le_bytes())
}

#[test]
fn classic_archive() {
    let mut archive = Archive::default();
    archive.add("hello.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"comment");
    let contents = archive.file.contents();
    assert!(!contains(&contents, 0x06064b50), "No ZIP64 record");
    assert!(!contains(&contents, 0x07064b50), "No ZIP64 locator");

    let (directory, headers) = archive.read_back();
    assert_eq!(directory.entries, 1);
    assert_eq!(directory.comment, b"comment");
    assert_eq!(headers[0].name, b"hello.txt");
    assert_eq!(headers[0].extended_mod_time(), Some(MOD_TIME.unix_seconds));
    assert!(headers[0].extra_field(0x0001).is_none());

    let mut zip = zip::ZipArchive::new(archive.file).unwrap();
    let mut data = String::new();
    zip.by_index(0).unwrap().read_to_string(&mut data).unwrap();
    assert_eq!(data, "hello");
}

#[test]
fn entries_past_4gib() {
    let big = 5 * (1 << 30);
    let mut archive = Archive::default();
    archive.add("big.bin", &[], big, 0);
    archive.add("after.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"comment");
    let after = archive.headers[1].offset;
    assert!(after > FOUR_GIB);

    let (directory, headers) = archive.read_back();
    assert_eq!(directory.entries, 2);
    assert_eq!(
        directory.cds_offset,
        after + archive.headers[1].file_header_len() + 5
    );
    assert_eq!(directory.comment, b"comment");
    assert_eq!(headers[0].offset, 0);
    assert_eq!(headers[0].usize, big);
    assert_eq!(headers[0].csize, big);
    assert_eq!(headers[1].offset, after);
    assert_eq!(headers[1].usize, 5);
    assert!(
        headers[1].extra_field(0x0001).is_none(),
        "ZIP64 field is stripped"
    );

    // An independent implementation must agree.
    let mut zip = zip::ZipArchive::new(archive.file).unwrap();
    assert_eq!(zip.len(), 2);
    let entry = zip.by_index_raw(0).unwrap();
    assert_eq!(entry.name(), "big.bin");
    assert_eq!(entry.size(), big);
    assert_eq!(entry.compressed_size(), big);
    assert_eq!(entry.header_start(), 0);
    drop(entry);
    let mut entry = zip.by_index(1).unwrap();
    assert_eq!(entry.name(), "after.txt");
    assert_eq!(entry.header_start(), after);
    let mut data = String::new();
    entry.read_to_string(&mut data).unwrap();
    assert_eq!(data, "hello");
}

#[test]
fn many_entries() {
    const COUNT: usize = 0x10005;
    let mut archive = Archive::default();
    for i in 0..COUNT {
        archive.add(&format!("d{i}/"), &[], 0, 0);
    }
    archive.finish(b"");

    let (directory, headers) = archive.read_back();
    assert_eq!(directory.entries, COUNT as u64);
    assert_eq!(headers.len(), COUNT);
    assert_eq!(
        headers[COUNT - 1].name,
        format!("d{}/", COUNT - 1).as_bytes()
    );

    let zip = zip::ZipArchive::new(archive.file).unwrap();
    assert_eq!(zip.len(), COUNT);
}

#[test]
fn load_local_zip64_extra() {
    let mut archive = Archive::default();
    archive.add("big.bin", &[], FOUR_GIB, 0);
    archive.finish(b"");
    let written_extra = archive.headers[0].local_extra.clone();
    let written_len = archive.headers[0].file_header_len();
    let (_, mut headers) = archive.read_back();
    let header = &mut headers[0];
    assert!(header.local_extra.is_none());

    header.load_local_extra(&mut archive.file).unwrap();
    assert!(header.local_zip64);
    assert_eq!(header.local_extra, written_extra);
    assert_eq!(header.file_header_len(), written_len);
}

#[test]
fn load_corrupt_local_header() {
    let mut archive = Archive::default();
    archive.add("hello.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"");
    archive.file.seek(SeekFrom::Start(0)).unwrap();
    archive.file.write_all(&[0; 4]).unwrap();

    let (_, mut headers) = archive.read_back();
    let error = headers[0].load_local_extra(&mut archive.file).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::InvalidData);
}

#[test]
fn reserved_zip64_room() {
    let big = 5 * (1 << 30);
    let mut archive = Archive::default();
    archive.add_reserved("small.txt", b"hello", 5, HELLO_CRC);
    archive.add_reserved("big.bin", &[], big, 0);
    archive.add("after.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"");
    assert!(archive.headers[0].reserve_zip64);
    assert!(!archive.headers[0].local_zip64);
    assert!(!archive.headers[1].reserve_zip64);
    assert!(archive.headers[1].local_zip64);

    let (_, mut headers) = archive.read_back();
    headers[0].load_local_extra(&mut archive.file).unwrap();
    assert!(!headers[0].local_zip64, "Unused room is left as padding");
    assert_eq!(
        headers[0].file_header_len(),
        archive.headers[0].file_header_len()
    );
    headers[1].load_local_extra(&mut archive.file).unwrap();
    assert!(headers[1].local_zip64);
    assert_eq!(headers[1].usize, big);

    let mut zip = zip::ZipArchive::new(archive.file).unwrap();
    assert_eq!(zip.len(), 3);
    for index in [0, 2] {
        let mut data = String::new();
        zip.by_index(index)
            .unwrap()
            .read_to_string(&mut data)
            .unwrap();
        assert_eq!(data, "hello");
    }
    assert_eq!(zip.by_index_raw(1).unwrap().size(), big);
}

#[test]
fn large_sizes_without_room() {
    let attrs = zip_attrs(PERMISSIONS_FILE, ATTRS_FILE);
    let mut header = Header::new(b"big.bin", MOD_TIME, attrs, 0).unwrap();
    header.usize = FOUR_GIB;
    header.csize = FOUR_GIB;
    let error = header.use_reserved_zip64().unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::FileTooLarge);
    let error = header.write_file_header(&mut Vec::<u8>::new()).unwrap_err();
    assert_eq!(
        error.kind(),
        io::ErrorKind::InvalidInput,
        "Sizes never wrap"
    );
}

/// Builds an archive that needs ZIP64 end of central directory records, and
/// returns it with the offsets of its ZIP64 record and locator.
fn zip64_archive() -> (Archive, u64, u64) {
    let mut archive = Archive::default();
    archive.add("big.bin", &[], FOUR_GIB, 0);
    archive.add("after.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"");
    let locator = archive.file.len - 22 - 20;
    (archive, locator - 56, locator)
}

fn read_directory_error(archive: &mut Archive) -> io::ErrorKind {
    let size = archive.file.len;
    read_directory(&mut archive.file, size)
        .err()
        .unwrap()
        .kind()
}

#[test]
fn zip64_record_past_locator() {
    let (mut archive, _, locator) = zip64_archive();
    archive.file.seek(SeekFrom::Start(locator + 8)).unwrap();
    archive.file.write_all(&locator.to_le_bytes()).unwrap();
    assert_eq!(
        read_directory_error(&mut archive),
        io::ErrorKind::InvalidData
    );
}

#[test]
fn zip64_directory_past_record() {
    let (mut archive, record, _) = zip64_archive();
    archive.file.seek(SeekFrom::Start(record + 48)).unwrap();
    archive
        .file
        .write_all(&(i64::MAX as u64).to_le_bytes())
        .unwrap();
    assert_eq!(
        read_directory_error(&mut archive),
        io::ErrorKind::InvalidData
    );
}

#[test]
fn zip64_too_many_entries() {
    let (mut archive, record, _) = zip64_archive();
    archive.file.seek(SeekFrom::Start(record + 32)).unwrap();
    archive.file.write_all(&u64::MAX.to_le_bytes()).unwrap();
    assert_eq!(
        read_directory_error(&mut archive),
        io::ErrorKind::InvalidData
    );
}

#[test]
fn classic_directory_past_end() {
    let mut archive = Archive::default();
    archive.add("hello.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"");
    let eocd = archive.file.len - 22;
    archive.file.seek(SeekFrom::Start(eocd + 16)).unwrap();
    archive
        .file
        .write_all(&0xfff0_0000u32.to_le_bytes())
        .unwrap();
    assert_eq!(
        read_directory_error(&mut archive),
        io::ErrorKind::InvalidData
    );
}

// A classic archive can end with bytes that look like a ZIP64 locator.
#[test]
fn classic_archive_with_locator_signature() {
    let mut archive = Archive::default();
    archive.add("hello.txt", b"hello", 5, HELLO_CRC);
    let mut comment = 0x07064b50u32.to_le_bytes().to_vec();
    comment.resize(20, 0xff);
    archive.headers[0].comment = comment.clone();
    archive.finish(b"");

    let (directory, headers) = archive.read_back();
    assert_eq!(directory.entries, 1);
    assert_eq!(headers[0].comment, comment);
}

#[test]
fn read_garbage_directory() {
    let mut file = SparseFile::default();
    file.write_all(&[0x42; 100]).unwrap();
    let error = read_directory(&mut file, 100).err().unwrap();
    assert_eq!(error.kind(), io::ErrorKind::InvalidData);
}

#[test]
fn pad_extra_field() {
    let attrs = zip_attrs(PERMISSIONS_FILE, ATTRS_FILE);
    for align in [4, 4096] {
        for offset in 0..8 {
            let mut header = Header::new(b"a", MOD_TIME, attrs, offset).unwrap();
            let len = header.file_header_len();
            header.pad_extra_field(align).unwrap();
            let padded = header.file_header_len();
            assert_eq!((offset + padded) % u64::from(align), 0);
            assert!(padded == len || padded - len >= 4);

            header.pad_extra_field(align).unwrap();
            assert_eq!(header.file_header_len(), padded, "Already aligned");
        }
    }
}
