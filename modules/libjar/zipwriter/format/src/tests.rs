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
/// space, so that entries can be laid out without storing their data.
#[derive(Default)]
struct SparseFile {
    pages: HashMap<u64, Vec<u8>>,
    len: u64,
    pos: u64,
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
        self.file.seek(SeekFrom::Start(offset)).unwrap();
        header.write_file_header(&mut self.file).unwrap();
        self.file.write_all(data).unwrap();
        self.file.len = offset + header.file_header_len() + size;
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

#[test]
fn classic_archive() {
    let mut archive = Archive::default();
    archive.add("hello.txt", b"hello", 5, HELLO_CRC);
    archive.finish(b"comment");

    let (directory, headers) = archive.read_back();
    assert_eq!(directory.entries, 1);
    assert_eq!(directory.comment, b"comment");
    assert_eq!(headers[0].name, b"hello.txt");
    assert_eq!(headers[0].extended_mod_time(), Some(MOD_TIME.unix_seconds));

    let mut zip = zip::ZipArchive::new(archive.file).unwrap();
    let mut data = String::new();
    zip.by_index(0).unwrap().read_to_string(&mut data).unwrap();
    assert_eq!(data, "hello");
}

#[test]
fn classic_limits() {
    let too_large = |result: io::Result<u64>| {
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::FileTooLarge);
    };
    let attrs = zip_attrs(PERMISSIONS_FILE, ATTRS_FILE);
    let mut header = Header::new(b"big.bin", MOD_TIME, attrs, MAX_SIZE).unwrap();
    header.usize = MAX_SIZE;
    header.csize = MAX_SIZE;
    header.write_file_header(&mut io::sink()).unwrap();
    header.write_cds_header(&mut io::sink()).unwrap();
    for (usize, csize, offset) in [
        (FOUR_GIB - 1, 0, 0),
        (0, FOUR_GIB - 1, 0),
        (0, 0, FOUR_GIB - 1),
    ] {
        header.usize = usize;
        header.csize = csize;
        header.offset = offset;
        too_large(header.write_cds_header(&mut io::sink()));
    }

    write_end_of_directory(&mut io::sink(), MAX_ENTRIES, MAX_SIZE, MAX_SIZE, b"").unwrap();
    for (count, cd_offset, cd_size) in [
        (MAX_ENTRIES + 1, 0, 0),
        (0, MAX_SIZE + 1, 0),
        (0, 0, MAX_SIZE + 1),
    ] {
        too_large(write_end_of_directory(
            &mut io::sink(),
            count,
            cd_offset,
            cd_size,
            b"",
        ));
    }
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
