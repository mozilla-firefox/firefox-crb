/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Implementation of `nsIZipWriter`, used to create and add to zip files.
//!
//! The archives written have the following simple structure:
//!
//! ```text
//! [local file header 1]
//! [file data 1]
//! ...
//! [local file header n]
//! [file data n]
//! [central directory]
//! [zip64 end of central directory record and locator, when needed]
//! [end of central directory record]
//! ```

mod time;

use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::io::{self, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::os::raw::c_char;
use std::path::PathBuf;
use std::ptr;

use crc32fast::Hasher;
use flate2::{Compress, Compression, FlushCompress, Status};
use nserror::*;
#[cfg(windows)]
use nsstring::nsString;
use nsstring::{nsACString, nsCString};
use xpcom::interfaces::{
    nsIChannel, nsIFile, nsIFileInputStream, nsIInputStream, nsIInputStreamPump, nsIRequest,
    nsIRequestObserver, nsIStreamListener, nsISupports, nsIZipEntry,
};
use xpcom::{getter_addrefs, xpcom, xpcom_method, RefPtr, XpCom};

use zipwriter_format::copy::{copy_within, BUFFER_SIZE};
use zipwriter_format::format::{
    self, is_valid_alignment, size_needs_zip64, zip_attrs, Header, ModTime, ATTRS_DIRECTORY,
    ATTRS_FILE, METHOD_DEFLATE, METHOD_STORE, PERMISSIONS_DIR, PERMISSIONS_FILE,
};

/// How much data a queued removal moves from each event.
const REMOVAL_CHUNK: u64 = 16 * BUFFER_SIZE as u64;

const PR_RDONLY: i32 = 0x01;
const PR_WRONLY: i32 = 0x02;
const PR_CREATE_FILE: i32 = 0x08;
const PR_TRUNCATE: i32 = 0x20;
const PR_EXCL: i32 = 0x80;

const USEC_PER_MSEC: i64 = 1000;
const USEC_PER_SEC: i64 = 1_000_000;

fn io_error(error: io::Error) -> nsresult {
    match error.kind() {
        io::ErrorKind::NotFound => NS_ERROR_FILE_NOT_FOUND,
        io::ErrorKind::PermissionDenied => NS_ERROR_FILE_ACCESS_DENIED,
        io::ErrorKind::AlreadyExists => NS_ERROR_FILE_ALREADY_EXISTS,
        io::ErrorKind::UnexpectedEof | io::ErrorKind::InvalidData => NS_ERROR_FILE_CORRUPTED,
        io::ErrorKind::InvalidInput => NS_ERROR_INVALID_ARG,
        io::ErrorKind::StorageFull => NS_ERROR_FILE_NO_DEVICE_SPACE,
        io::ErrorKind::FileTooLarge => NS_ERROR_FILE_TOO_BIG,
        _ => NS_ERROR_FAILURE,
    }
}

fn zip_mod_time(time: i64) -> Result<ModTime, nsresult> {
    let (dos_time, dos_date) = time::to_dos_time(time).ok_or(NS_ERROR_INVALID_ARG)?;
    Ok(ModTime {
        dos_time,
        dos_date,
        unix_seconds: (time / USEC_PER_SEC) as u32,
    })
}

fn file_path(file: &nsIFile) -> Result<PathBuf, nsresult> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStringExt;
        let mut path = nsString::new();
        unsafe { file.GetPath(&mut *path) }.to_result()?;
        Ok(std::ffi::OsString::from_wide(&path[..]).into())
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::ffi::OsStringExt;
        extern "C" {
            fn zip_writer_get_native_path(file: *const nsIFile, path: *mut nsACString) -> nsresult;
        }
        let mut path = nsCString::new();
        unsafe { zip_writer_get_native_path(file, &mut *path) }.to_result()?;
        Ok(std::ffi::OsString::from_vec(path.to_vec()).into())
    }
}

fn file_exists(file: &nsIFile) -> Result<bool, nsresult> {
    let mut exists = false;
    unsafe { file.Exists(&mut exists) }.to_result()?;
    Ok(exists)
}

fn clone_file(file: &nsIFile) -> Result<RefPtr<nsIFile>, nsresult> {
    getter_addrefs(|p| unsafe { file.Clone(p) })
}

/// The details of a file needed to add it to the archive.
struct FileInfo {
    is_directory: bool,
    mod_time: i64,
    permissions: u32,
    size: u64,
}

fn file_info(file: &nsIFile) -> Result<FileInfo, nsresult> {
    if !file_exists(file)? {
        return Err(NS_ERROR_FILE_NOT_FOUND);
    }
    let mut is_directory = false;
    let mut mod_time = 0;
    let mut permissions = 0;
    let mut size = 0;
    unsafe {
        file.IsDirectory(&mut is_directory).to_result()?;
        file.GetLastModifiedTime(&mut mod_time).to_result()?;
        file.GetPermissions(&mut permissions).to_result()?;
        if !is_directory {
            file.GetFileSize(&mut size).to_result()?;
        }
    }
    Ok(FileInfo {
        is_directory,
        mod_time: mod_time * USEC_PER_MSEC,
        permissions,
        size: size.max(0) as u64,
    })
}

fn content_length(channel: &nsIChannel) -> Option<u64> {
    let mut length: i64 = -1;
    unsafe { channel.GetContentLength(&mut length) }
        .to_result()
        .ok()?;
    u64::try_from(length).ok()
}

fn read_stream(stream: &nsIInputStream, buf: &mut [u8]) -> Result<usize, nsresult> {
    let mut read = 0u32;
    unsafe { stream.Read(buf.as_mut_ptr() as *mut c_char, buf.len() as u32, &mut read) }
        .to_result()?;
    Ok(read as usize)
}

/// An entry whose data is currently being written to the archive.
struct PendingEntry {
    entry: RefPtr<ZipEntry>,
    compress: Option<Compress>,
    hasher: Hasher,
    usize: u64,
    csize: u64,
    buf: Vec<u8>,
}

impl PendingEntry {
    fn write(&mut self, out: &mut impl Write, mut data: &[u8]) -> io::Result<()> {
        self.hasher.update(data);
        self.usize += data.len() as u64;
        let Some(compress) = self.compress.as_mut() else {
            self.csize += data.len() as u64;
            return out.write_all(data);
        };
        while !data.is_empty() {
            let (consumed, produced) =
                Self::deflate(compress, data, &mut self.buf, FlushCompress::None)?;
            out.write_all(&self.buf[..produced])?;
            self.csize += produced as u64;
            data = &data[consumed..];
            if consumed == 0 && produced == 0 {
                return Err(io::Error::other("deflate made no progress"));
            }
        }
        Ok(())
    }

    fn finish(&mut self, out: &mut impl Write) -> io::Result<()> {
        let Some(compress) = self.compress.as_mut() else {
            return Ok(());
        };
        loop {
            let before = compress.total_out();
            let status = compress
                .compress(&[], &mut self.buf, FlushCompress::Finish)
                .map_err(io::Error::other)?;
            let produced = (compress.total_out() - before) as usize;
            out.write_all(&self.buf[..produced])?;
            self.csize += produced as u64;
            if status == Status::StreamEnd {
                return Ok(());
            }
        }
    }

    fn deflate(
        compress: &mut Compress,
        input: &[u8],
        output: &mut [u8],
        flush: FlushCompress,
    ) -> io::Result<(usize, usize)> {
        let (before_in, before_out) = (compress.total_in(), compress.total_out());
        compress
            .compress(input, output, flush)
            .map_err(io::Error::other)?;
        Ok((
            (compress.total_in() - before_in) as usize,
            (compress.total_out() - before_out) as usize,
        ))
    }
}

enum Operation {
    Add,
    Remove,
}

struct QueueItem {
    operation: Operation,
    zip_entry: Vec<u8>,
    mod_time: i64,
    compression: i32,
    permissions: u32,
    file: Option<RefPtr<nsIFile>>,
    stream: Option<RefPtr<nsIInputStream>>,
    channel: Option<RefPtr<nsIChannel>>,
}

impl QueueItem {
    fn new(operation: Operation, zip_entry: &nsACString) -> QueueItem {
        QueueItem {
            operation,
            zip_entry: zip_entry.to_vec(),
            mod_time: 0,
            compression: 0,
            permissions: PERMISSIONS_FILE,
            file: None,
            stream: None,
            channel: None,
        }
    }
}

#[derive(Default)]
struct State {
    file: Option<RefPtr<nsIFile>>,
    stream: Option<BufWriter<File>>,
    headers: Vec<RefPtr<ZipEntry>>,
    entry_hash: HashMap<Vec<u8>, usize>,
    /// Where the central directory starts, which is also the end of the data
    /// of the last complete entry.
    cds_offset: u64,
    cds_dirty: bool,
    in_queue: bool,
    /// Set while synchronously reading data for an entry, which may spin the
    /// event loop.
    busy: bool,
    comment: Vec<u8>,
    queue: VecDeque<QueueItem>,
    observer: Option<RefPtr<nsIRequestObserver>>,
    context: Option<RefPtr<nsISupports>>,
}

impl Drop for State {
    fn drop(&mut self) {
        if self.stream.is_some() && !self.in_queue {
            let _ = self.close();
        }
    }
}

impl State {
    fn check_open(&self) -> Result<(), nsresult> {
        if self.stream.is_none() {
            return Err(NS_ERROR_NOT_INITIALIZED);
        }
        Ok(())
    }

    fn check_idle(&self) -> Result<(), nsresult> {
        if self.in_queue || self.busy {
            return Err(NS_ERROR_IN_PROGRESS);
        }
        Ok(())
    }

    fn check_new_entry(&self, name: &[u8]) -> Result<(), nsresult> {
        self.check_idle()?;
        if self.entry_hash.contains_key(name) {
            return Err(NS_ERROR_FILE_ALREADY_EXISTS);
        }
        Ok(())
    }

    fn out(&mut self) -> Result<&mut BufWriter<File>, nsresult> {
        self.stream.as_mut().ok_or(NS_ERROR_NOT_INITIALIZED)
    }

    /// Runs some I/O on the archive, shutting the writer down on failure.
    fn io<T>(
        &mut self,
        f: impl FnOnce(&mut BufWriter<File>) -> io::Result<T>,
    ) -> Result<T, nsresult> {
        let result = f(self.out()?).map_err(io_error);
        if result.is_err() {
            self.cleanup();
        }
        result
    }

    /// Recovering from an error while adding a new entry is simply a case of
    /// seeking back to the central directory.
    fn seek_cds(&mut self) -> Result<(), nsresult> {
        let offset = self.cds_offset;
        self.io(|out| out.seek(SeekFrom::Start(offset)).map(|_| ()))
    }

    /// In a bad error condition this closes down the writer as best it can.
    fn cleanup(&mut self) {
        self.headers.clear();
        self.entry_hash.clear();
        self.stream = None;
        self.file = None;
    }

    fn rebuild_hash(&mut self) {
        self.entry_hash = self
            .headers
            .iter()
            .enumerate()
            .map(|(i, entry)| (entry.header.borrow().name.clone(), i))
            .collect();
    }

    fn push_header(&mut self, entry: RefPtr<ZipEntry>) {
        let name = entry.header.borrow().name.clone();
        self.entry_hash.insert(name, self.headers.len());
        self.headers.push(entry);
        self.cds_dirty = true;
    }

    fn read_file(&mut self, file: &nsIFile) -> Result<(), nsresult> {
        let mut input = File::open(file_path(file)?).map_err(io_error)?;
        let size = input.metadata().map_err(io_error)?.len();
        let directory = format::read_directory(&mut input, size).map_err(io_error)?;

        input
            .seek(SeekFrom::Start(directory.cds_offset))
            .map_err(io_error)?;
        let mut input = BufReader::new(input);
        let mut headers = Vec::new();
        for _ in 0..directory.entries {
            let header = Header::read_cds_header(&mut input).map_err(io_error)?;
            headers.push(ZipEntry::new(header));
        }
        // Moving data around relies on entries being in the order of their
        // data, which other tools don't guarantee.
        headers.sort_by_key(|entry| entry.header.borrow().offset);

        self.headers = headers;
        self.rebuild_hash();
        self.cds_offset = directory.cds_offset;
        self.comment = directory.comment;
        Ok(())
    }

    fn open(&mut self, file: &nsIFile, io_flags: i32) -> Result<(), nsresult> {
        // Need to be able to write to the file.
        if io_flags & PR_RDONLY != 0 {
            return Err(NS_ERROR_FAILURE);
        }

        let file = clone_file(file)?;
        self.file = Some(file.clone());
        let exists = file_exists(&file)?;
        if !exists && io_flags & PR_CREATE_FILE == 0 {
            return Err(NS_ERROR_FILE_NOT_FOUND);
        }

        if exists && io_flags & (PR_TRUNCATE | PR_WRONLY) == 0 {
            self.read_file(&file)?;
            self.cds_dirty = false;
        } else {
            self.cds_offset = 0;
            self.cds_dirty = true;
            self.comment.clear();
        }

        let mut options = OpenOptions::new();
        options
            .read(true)
            .write(true)
            .create(io_flags & PR_CREATE_FILE != 0)
            .truncate(io_flags & PR_TRUNCATE != 0);
        if io_flags & PR_CREATE_FILE != 0 && io_flags & PR_EXCL != 0 {
            options.create_new(true);
        }
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o664);

        let opened = file_path(&file).and_then(|path| {
            options
                .open(&path)
                .or_else(|error| match error.kind() {
                    // Archives that can't be read can still be written from
                    // scratch, just not edited in place.
                    io::ErrorKind::PermissionDenied => options.read(false).open(&path),
                    _ => Err(error),
                })
                .map_err(io_error)
        });
        let output = match opened {
            Ok(output) => output,
            Err(rv) => {
                self.headers.clear();
                self.entry_hash.clear();
                return Err(rv);
            }
        };
        self.stream = Some(BufWriter::with_capacity(BUFFER_SIZE, output));
        self.seek_cds()
    }

    fn close(&mut self) -> Result<(), nsresult> {
        self.check_open()?;
        self.check_idle()?;

        if self.cds_dirty {
            let cds_offset = self.cds_offset;
            let headers = std::mem::take(&mut self.headers);
            let comment = std::mem::take(&mut self.comment);
            let result = self.io(|out| {
                out.seek(SeekFrom::Start(cds_offset))?;
                let mut cd_size = 0;
                for entry in &headers {
                    cd_size += entry.header.borrow().write_cds_header(out)?;
                }
                let end = cds_offset
                    + cd_size
                    + format::write_end_of_directory(
                        out,
                        headers.len() as u64,
                        cds_offset,
                        cd_size,
                        &comment,
                    )?;
                out.flush()?;
                out.get_ref().set_len(end)
            });
            result?;
            self.headers = headers;
            self.comment = comment;
        }

        let result = self.io(|out| out.flush());
        self.stream = None;
        self.headers.clear();
        self.entry_hash.clear();
        self.queue.clear();
        result
    }

    /// Writes the local header of a new entry at the end of the archive and
    /// prepares for its data to be written.
    fn begin_entry(
        &mut self,
        name: &[u8],
        mod_time: i64,
        compression: i32,
        permissions: u32,
        size_hint: Option<u64>,
    ) -> Result<PendingEntry, nsresult> {
        let mut header = Header::new(
            name,
            zip_mod_time(mod_time)?,
            zip_attrs(permissions, ATTRS_FILE),
            self.cds_offset,
        )
        .map_err(io_error)?;
        let compress = if compression > 0 {
            header.method = METHOD_DEFLATE;
            let level = Compression::new(compression.min(9) as u32);
            Some(Compress::new(level, false))
        } else {
            header.method = METHOD_STORE;
            None
        };
        // Room for the 64-bit sizes has to be set aside upfront, as the local
        // header can't grow without moving the entry data.
        match size_hint {
            Some(size) => header.local_zip64 = size_needs_zip64(size),
            None => header.reserve_zip64 = true,
        }

        let offset = self.cds_offset;
        let written = self.out().and_then(|out| {
            out.seek(SeekFrom::Start(offset))
                .and_then(|_| header.write_file_header(out))
                .map_err(io_error)
        });
        if let Err(rv) = written {
            let _ = self.seek_cds();
            return Err(rv);
        }

        Ok(PendingEntry {
            entry: ZipEntry::new(header),
            compress,
            hasher: Hasher::new(),
            usize: 0,
            csize: 0,
            buf: vec![0u8; BUFFER_SIZE],
        })
    }

    fn write_entry_data(
        &mut self,
        pending: &mut PendingEntry,
        data: &[u8],
    ) -> Result<(), nsresult> {
        pending.write(self.out()?, data).map_err(io_error)
    }

    /// Completes an entry once all of its data has been written, or abandons
    /// it on failure.
    fn complete_entry(
        &mut self,
        mut pending: PendingEntry,
        status: Result<(), nsresult>,
    ) -> Result<(), nsresult> {
        let result = status.and_then(|_| self.finish_entry(&mut pending));
        match result {
            Ok(()) => {
                self.push_header(pending.entry);
                Ok(())
            }
            Err(rv) => {
                if self.stream.is_some() {
                    let _ = self.seek_cds();
                }
                Err(rv)
            }
        }
    }

    fn finish_entry(&mut self, pending: &mut PendingEntry) -> Result<(), nsresult> {
        pending.finish(self.out()?).map_err(io_error)?;
        let mut header = pending.entry.header.borrow_mut();
        header.crc = pending.hasher.clone().finalize();
        header.usize = pending.usize;
        header.csize = pending.csize;
        header.use_reserved_zip64().map_err(io_error)?;

        let end = header.offset + header.file_header_len() + header.csize;
        let header = &*header;
        self.io(|out| {
            out.seek(SeekFrom::Start(header.offset))?;
            header.write_file_header(out)?;
            out.seek(SeekFrom::Start(end)).map(|_| ())
        })?;
        self.cds_offset = end;
        Ok(())
    }

    fn add_directory(
        &mut self,
        zip_entry: &[u8],
        mod_time: i64,
        permissions: u32,
    ) -> Result<(), nsresult> {
        let mut name = zip_entry.to_vec();
        if name.last() != Some(&b'/') {
            name.push(b'/');
        }
        let header = Header::new(
            &name,
            zip_mod_time(mod_time)?,
            zip_attrs(permissions, ATTRS_DIRECTORY),
            self.cds_offset,
        )
        .map_err(io_error)?;
        if self.entry_hash.contains_key(&name) {
            return Err(NS_ERROR_FILE_ALREADY_EXISTS);
        }

        let offset = self.cds_offset;
        self.io(|out| {
            out.seek(SeekFrom::Start(offset))?;
            header.write_file_header(out)
        })?;
        self.cds_offset += header.file_header_len();
        self.push_header(ZipEntry::new(header));
        Ok(())
    }

    fn remove_entry_at(&mut self, pos: usize) -> Result<(), nsresult> {
        let mut copied = 0;
        while let Some(progress) = self.remove_entry_step(pos, copied, u64::MAX)? {
            copied = progress;
        }
        Ok(())
    }

    /// Pulls back up to `max_chunk` bytes of the data that follows the entry
    /// at `pos`, `copied` bytes of which have already been moved. Returns the
    /// new amount of data moved, or `None` once the entry has been removed.
    fn remove_entry_step(
        &mut self,
        pos: usize,
        copied: u64,
        max_chunk: u64,
    ) -> Result<Option<u64>, nsresult> {
        let offset = self.headers[pos].header.borrow().offset;
        // Removing the last entry is just a case of moving the central
        // directory.
        let next = match self.headers.get(pos + 1) {
            Some(entry) => entry.header.borrow().offset,
            None => self.cds_offset,
        };
        let len = self.cds_offset - next;
        if copied < len {
            let chunk = (len - copied).min(max_chunk);
            self.io(|out| {
                out.flush()?;
                copy_within(out.get_mut(), next + copied, offset + copied, chunk)
            })?;
            if copied + chunk < len {
                return Ok(Some(copied + chunk));
            }
        }

        let shift = next - offset;
        for entry in &self.headers[pos + 1..] {
            entry.header.borrow_mut().offset -= shift;
        }
        self.cds_offset -= shift;
        self.headers.remove(pos);
        self.rebuild_hash();
        self.cds_dirty = true;
        self.seek_cds()?;
        Ok(None)
    }

    fn align_stored_files(&mut self, align: u16) -> Result<(), nsresult> {
        if !is_valid_alignment(align) {
            return Err(NS_ERROR_INVALID_ARG);
        }

        for i in 0..self.headers.len() {
            let entry = self.headers[i].clone();
            let mut header = entry.header.borrow_mut();
            if header.is_directory() || header.method != METHOD_STORE {
                continue;
            }

            self.io(|out| out.flush())?;
            let out = self.out()?;
            header.load_local_extra(out.get_mut()).map_err(io_error)?;
            // Other tools may leave the 64-bit sizes to a data descriptor,
            // which a rewritten local header couldn't represent.
            if header.sizes_need_zip64() && !header.local_zip64 {
                continue;
            }
            let old_len = header.file_header_len();
            if header.pad_extra_field(align).is_err() {
                continue;
            }
            let shift = header.file_header_len() - old_len;
            if shift == 0 {
                continue;
            }

            // Move everything after the local header along to make room.
            let data_offset = header.offset + old_len;
            let len = self.cds_offset - data_offset;
            let header = &*header;
            self.io(|out| {
                copy_within(out.get_mut(), data_offset, data_offset + shift, len)?;
                out.seek(SeekFrom::Start(header.offset))?;
                header.write_file_header(out)
            })?;

            for later in &self.headers[i + 1..] {
                later.header.borrow_mut().offset += shift;
            }
            self.cds_offset += shift;
            self.seek_cds()?;
            self.cds_dirty = true;
        }
        Ok(())
    }
}

/// An entry in the zip archive.
#[xpcom(implement(nsIZipEntry), nonatomic)]
struct ZipEntry {
    header: RefCell<Header>,
}

#[allow(non_snake_case)]
impl ZipEntry {
    fn new(header: Header) -> RefPtr<ZipEntry> {
        ZipEntry::allocate(InitZipEntry {
            header: RefCell::new(header),
        })
    }

    unsafe fn GetCompression(&self, compression: *mut u16) -> nsresult {
        *compression = self.header.borrow().method;
        NS_OK
    }

    unsafe fn GetSize(&self, size: *mut u32) -> nsresult {
        *size = self.header.borrow().csize.min(u32::MAX.into()) as u32;
        NS_OK
    }

    unsafe fn GetRealSize(&self, size: *mut u32) -> nsresult {
        *size = self.header.borrow().usize.min(u32::MAX.into()) as u32;
        NS_OK
    }

    unsafe fn GetCRC32(&self, crc: *mut u32) -> nsresult {
        *crc = self.header.borrow().crc;
        NS_OK
    }

    unsafe fn GetIsDirectory(&self, is_directory: *mut bool) -> nsresult {
        *is_directory = self.header.borrow().is_directory();
        NS_OK
    }

    unsafe fn GetLastModifiedTime(&self, retval: *mut i64) -> nsresult {
        let header = self.header.borrow();
        *retval = match header.extended_mod_time() {
            Some(seconds) => i64::from(seconds) * USEC_PER_SEC,
            None => time::from_dos_time(header.time, header.date),
        };
        NS_OK
    }

    unsafe fn GetIsSynthetic(&self, is_synthetic: *mut bool) -> nsresult {
        *is_synthetic = false;
        NS_OK
    }

    unsafe fn GetPermissions(&self, permissions: *mut u32) -> nsresult {
        // Always give user read access at least, this matches nsIZipReader's
        // behaviour.
        *permissions = ((self.header.borrow().eattr >> 16) & 0xfff) | 0o400;
        NS_OK
    }
}

/// The details of an entry from the background queue, used to write its local
/// header once its data starts arriving.
struct NewEntry {
    name: Vec<u8>,
    mod_time: i64,
    compression: i32,
    permissions: u32,
    size_hint: Option<u64>,
}

/// Receives the data of an entry added from the background queue.
#[xpcom(implement(nsIStreamListener), nonatomic)]
struct ZipDataStream {
    writer: RefPtr<ZipWriter>,
    entry: NewEntry,
    pending: RefCell<Option<PendingEntry>>,
    start_error: Cell<Option<nsresult>>,
    buf: RefCell<Vec<u8>>,
}

#[allow(non_snake_case)]
impl ZipDataStream {
    unsafe fn OnStartRequest(&self, request: *const nsIRequest) -> nsresult {
        // Channels only know their length once they have been opened.
        let size_hint = self.entry.size_hint.or_else(|| {
            let channel = request.as_ref()?.query_interface::<nsIChannel>()?;
            content_length(&channel)
        });
        let entry = &self.entry;
        let started = self.writer.state.borrow_mut().begin_entry(
            &entry.name,
            entry.mod_time,
            entry.compression,
            entry.permissions,
            size_hint,
        );
        match started {
            Ok(pending) => {
                *self.pending.borrow_mut() = Some(pending);
                NS_OK
            }
            Err(rv) => {
                self.start_error.set(Some(rv));
                rv
            }
        }
    }

    unsafe fn OnDataAvailable(
        &self,
        _request: *const nsIRequest,
        stream: *const nsIInputStream,
        _offset: u64,
        count: u32,
    ) -> nsresult {
        let Some(stream) = stream.as_ref() else {
            return NS_ERROR_NULL_POINTER;
        };
        let mut data = self.buf.borrow_mut();
        data.resize(count as usize, 0);
        let mut filled = 0;
        while filled < data.len() {
            match read_stream(stream, &mut data[filled..]) {
                Ok(0) => return NS_ERROR_UNEXPECTED,
                Ok(read) => filled += read,
                Err(rv) => return rv,
            }
        }

        let mut pending = self.pending.borrow_mut();
        let Some(pending) = pending.as_mut() else {
            return NS_ERROR_NOT_INITIALIZED;
        };
        let result = self
            .writer
            .state
            .borrow_mut()
            .write_entry_data(pending, &data);
        result.err().unwrap_or(NS_OK)
    }

    unsafe fn OnStopRequest(&self, _request: *const nsIRequest, status: nsresult) -> nsresult {
        let Some(pending) = self.pending.borrow_mut().take() else {
            let rv = self.start_error.get().unwrap_or(if status.failed() {
                status
            } else {
                NS_ERROR_UNEXPECTED
            });
            self.writer.entry_failed(rv);
            return rv;
        };
        self.writer
            .entry_complete(pending, status.to_result())
            .err()
            .unwrap_or(NS_OK)
    }
}

#[xpcom(implement(nsIZipWriter), nonatomic)]
struct ZipWriter {
    state: RefCell<State>,
}

#[allow(non_snake_case)]
impl ZipWriter {
    xpcom_method!(get_comment => GetComment() -> nsACString);
    fn get_comment(&self) -> Result<nsCString, nsresult> {
        let state = self.state.borrow();
        state.check_open()?;
        Ok(nsCString::from(&state.comment[..]))
    }

    xpcom_method!(set_comment => SetComment(comment: *const nsACString));
    fn set_comment(&self, comment: &nsACString) -> Result<(), nsresult> {
        let mut state = self.state.borrow_mut();
        state.check_open()?;
        if comment.len() > usize::from(u16::MAX) {
            return Err(NS_ERROR_INVALID_ARG);
        }
        state.comment = comment.to_vec();
        state.cds_dirty = true;
        Ok(())
    }

    xpcom_method!(get_in_queue => GetInQueue() -> bool);
    fn get_in_queue(&self) -> Result<bool, nsresult> {
        Ok(self.state.borrow().in_queue)
    }

    xpcom_method!(get_file => GetFile() -> *const nsIFile);
    fn get_file(&self) -> Result<RefPtr<nsIFile>, nsresult> {
        let file = self.state.borrow().file.clone();
        let file = file.ok_or(NS_ERROR_NOT_INITIALIZED)?;
        clone_file(&file)
    }

    xpcom_method!(open => Open(file: *const nsIFile, io_flags: i32));
    fn open(&self, file: &nsIFile, io_flags: i32) -> Result<(), nsresult> {
        let mut state = self.state.borrow_mut();
        if state.stream.is_some() {
            return Err(NS_ERROR_ALREADY_INITIALIZED);
        }
        state.open(file, io_flags)
    }

    unsafe fn GetEntry(
        &self,
        zip_entry: *const nsACString,
        retval: *mut *const nsIZipEntry,
    ) -> nsresult {
        let Some(zip_entry) = zip_entry.as_ref() else {
            return NS_ERROR_NULL_POINTER;
        };
        let state = self.state.borrow();
        *retval = ptr::null();
        if let Some(&pos) = state.entry_hash.get(&zip_entry[..]) {
            RefPtr::new(state.headers[pos].coerce::<nsIZipEntry>()).forget(&mut *retval);
        }
        NS_OK
    }

    xpcom_method!(has_entry => HasEntry(zip_entry: *const nsACString) -> bool);
    fn has_entry(&self, zip_entry: &nsACString) -> Result<bool, nsresult> {
        Ok(self.state.borrow().entry_hash.contains_key(&zip_entry[..]))
    }

    xpcom_method!(add_entry_directory => AddEntryDirectory(zip_entry: *const nsACString, mod_time: i64, queue: bool));
    fn add_entry_directory(
        &self,
        zip_entry: &nsACString,
        mod_time: i64,
        queue: bool,
    ) -> Result<(), nsresult> {
        let mut state = self.state.borrow_mut();
        state.check_open()?;
        if queue {
            let mut item = QueueItem::new(Operation::Add, zip_entry);
            item.mod_time = mod_time;
            item.permissions = PERMISSIONS_DIR;
            state.queue.push_back(item);
            return Ok(());
        }
        state.check_idle()?;
        state.add_directory(zip_entry, mod_time, PERMISSIONS_DIR)
    }

    xpcom_method!(add_entry_file => AddEntryFile(zip_entry: *const nsACString, compression: i32, file: *const nsIFile, queue: bool));
    fn add_entry_file(
        &self,
        zip_entry: &nsACString,
        compression: i32,
        file: &nsIFile,
        queue: bool,
    ) -> Result<(), nsresult> {
        {
            let mut state = self.state.borrow_mut();
            state.check_open()?;
            if queue {
                let mut item = QueueItem::new(Operation::Add, zip_entry);
                item.compression = compression;
                item.file = Some(clone_file(file)?);
                state.queue.push_back(item);
                return Ok(());
            }
            state.check_idle()?;
        }

        let info = file_info(file)?;
        if info.is_directory {
            return self.state.borrow_mut().add_directory(
                zip_entry,
                info.mod_time,
                info.permissions,
            );
        }

        let mut input = File::open(file_path(file)?).map_err(io_error)?;
        self.add_entry_sync(
            zip_entry,
            info.mod_time,
            compression,
            info.permissions,
            Some(info.size),
            |buf| loop {
                match input.read(buf) {
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                    result => return result.map_err(io_error),
                }
            },
        )
    }

    xpcom_method!(add_entry_channel => AddEntryChannel(zip_entry: *const nsACString, mod_time: i64, compression: i32, channel: *const nsIChannel, queue: bool));
    fn add_entry_channel(
        &self,
        zip_entry: &nsACString,
        mod_time: i64,
        compression: i32,
        channel: &nsIChannel,
        queue: bool,
    ) -> Result<(), nsresult> {
        {
            let mut state = self.state.borrow_mut();
            state.check_open()?;
            if queue {
                let mut item = QueueItem::new(Operation::Add, zip_entry);
                item.mod_time = mod_time;
                item.compression = compression;
                item.channel = Some(RefPtr::new(channel));
                state.queue.push_back(item);
                return Ok(());
            }
            state.check_new_entry(zip_entry)?;
        }

        let stream = getter_addrefs(|p| unsafe { channel.Open(p) })?;
        let result = self.add_entry_sync(
            zip_entry,
            mod_time,
            compression,
            PERMISSIONS_FILE,
            content_length(channel),
            |buf| read_stream(&stream, buf),
        );
        let closed = unsafe { stream.Close() }.to_result();
        result.and(closed)
    }

    xpcom_method!(add_entry_stream => AddEntryStream(zip_entry: *const nsACString, mod_time: i64, compression: i32, stream: *const nsIInputStream, queue: bool));
    fn add_entry_stream(
        &self,
        zip_entry: &nsACString,
        mod_time: i64,
        compression: i32,
        stream: &nsIInputStream,
        queue: bool,
    ) -> Result<(), nsresult> {
        {
            let mut state = self.state.borrow_mut();
            state.check_open()?;
            if queue {
                let mut item = QueueItem::new(Operation::Add, zip_entry);
                item.mod_time = mod_time;
                item.compression = compression;
                item.stream = Some(RefPtr::new(stream));
                state.queue.push_back(item);
                return Ok(());
            }
        }

        self.add_entry_sync(
            zip_entry,
            mod_time,
            compression,
            PERMISSIONS_FILE,
            None,
            |buf| read_stream(stream, buf),
        )
    }

    /// Adds an entry whose data is synchronously provided by `read`. The state
    /// isn't borrowed while reading, as that may spin the event loop.
    fn add_entry_sync(
        &self,
        zip_entry: &[u8],
        mod_time: i64,
        compression: i32,
        permissions: u32,
        size_hint: Option<u64>,
        mut read: impl FnMut(&mut [u8]) -> Result<usize, nsresult>,
    ) -> Result<(), nsresult> {
        let mut pending = {
            let mut state = self.state.borrow_mut();
            state.check_new_entry(zip_entry)?;
            let pending =
                state.begin_entry(zip_entry, mod_time, compression, permissions, size_hint)?;
            state.busy = true;
            pending
        };

        let mut buf = vec![0u8; BUFFER_SIZE];
        let status = loop {
            match read(&mut buf) {
                Ok(0) => break Ok(()),
                Ok(n) => {
                    let written = self
                        .state
                        .borrow_mut()
                        .write_entry_data(&mut pending, &buf[..n]);
                    if written.is_err() {
                        break written;
                    }
                }
                Err(rv) => break Err(rv),
            }
        };

        let mut state = self.state.borrow_mut();
        state.busy = false;
        state.complete_entry(pending, status)
    }

    xpcom_method!(remove_entry => RemoveEntry(zip_entry: *const nsACString, queue: bool));
    fn remove_entry(&self, zip_entry: &nsACString, queue: bool) -> Result<(), nsresult> {
        let mut state = self.state.borrow_mut();
        state.check_open()?;
        if queue {
            state
                .queue
                .push_back(QueueItem::new(Operation::Remove, zip_entry));
            return Ok(());
        }
        state.check_idle()?;
        let pos = *state
            .entry_hash
            .get(&zip_entry[..])
            .ok_or(NS_ERROR_FILE_NOT_FOUND)?;
        state.remove_entry_at(pos)
    }

    unsafe fn ProcessQueue(
        &self,
        observer: *const nsIRequestObserver,
        context: *const nsISupports,
    ) -> nsresult {
        let observer = RefPtr::from_raw(observer);
        {
            let mut state = self.state.borrow_mut();
            if let Err(rv) = state.check_open() {
                return rv;
            }
            if let Err(rv) = state.check_idle() {
                return rv;
            }
            state.observer = observer.clone();
            state.context = RefPtr::from_raw(context);
            state.in_queue = true;
        }

        if let Some(observer) = observer {
            observer.OnStartRequest(ptr::null());
        }
        self.begin_processing_next_item();
        NS_OK
    }

    xpcom_method!(close => Close());
    fn close(&self) -> Result<(), nsresult> {
        self.state.borrow_mut().close()
    }

    xpcom_method!(align_stored_files => AlignStoredFiles(align_size: u16));
    fn align_stored_files(&self, align_size: u16) -> Result<(), nsresult> {
        let mut state = self.state.borrow_mut();
        state.check_idle()?;
        state.align_stored_files(align_size)
    }

    /// Called when the data of an entry from the queue has been written.
    fn entry_complete(
        &self,
        pending: PendingEntry,
        status: Result<(), nsresult>,
    ) -> Result<(), nsresult> {
        let (result, in_queue) = {
            let mut state = self.state.borrow_mut();
            (state.complete_entry(pending, status), state.in_queue)
        };
        if in_queue {
            match result {
                Ok(()) => self.begin_processing_next_item(),
                Err(rv) => self.finish_queue(rv),
            }
        }
        result
    }

    /// Called when an entry from the queue couldn't be started.
    fn entry_failed(&self, rv: nsresult) {
        if self.state.borrow().in_queue {
            self.finish_queue(rv);
        }
    }

    /// Starts processing on the next item in the queue.
    fn begin_processing_next_item(&self) {
        loop {
            let Some(mut item) = self.state.borrow_mut().queue.pop_front() else {
                break;
            };
            match item.operation {
                Operation::Remove => {
                    let mut state = self.state.borrow_mut();
                    let pos = state.entry_hash.get(&item.zip_entry).copied();
                    let Some(pos) = pos else {
                        drop(state);
                        self.finish_queue(NS_ERROR_FILE_NOT_FOUND);
                        return;
                    };
                    if pos + 1 < state.headers.len() {
                        // The data of the following entries is moved in chunks
                        // from separate events, so as not to block the thread.
                        drop(state);
                        self.dispatch_removal(item.zip_entry, 0);
                        return;
                    }
                    let result = state.remove_entry_at(pos);
                    drop(state);
                    if let Err(rv) = result {
                        self.finish_queue(rv);
                        return;
                    }
                }
                Operation::Add => {
                    if self.state.borrow().entry_hash.contains_key(&item.zip_entry) {
                        self.finish_queue(NS_ERROR_FILE_ALREADY_EXISTS);
                        return;
                    }
                    match self.begin_processing_addition(&mut item) {
                        Ok(true) => {}
                        Ok(false) => return,
                        Err(rv) => {
                            let mut state = self.state.borrow_mut();
                            if state.stream.is_some() {
                                let _ = state.seek_cds();
                            }
                            drop(state);
                            self.finish_queue(rv);
                            return;
                        }
                    }
                }
            }
        }
        self.finish_queue(NS_OK);
    }

    fn dispatch_removal(&self, name: Vec<u8>, copied: u64) {
        let writer = RefPtr::new(self);
        let dispatched = moz_task::dispatch_local("ZipWriter::Remove", move || {
            writer.process_removal(name, copied)
        });
        if let Err(rv) = dispatched {
            if copied > 0 {
                // The archive was left half way through moving data.
                self.state.borrow_mut().cleanup();
            }
            self.finish_queue(rv);
        }
    }

    fn process_removal(&self, name: Vec<u8>, copied: u64) {
        let result = {
            let mut state = self.state.borrow_mut();
            match state.entry_hash.get(&name) {
                Some(&pos) => state.remove_entry_step(pos, copied, REMOVAL_CHUNK),
                None => Err(NS_ERROR_FILE_NOT_FOUND),
            }
        };
        match result {
            Ok(Some(copied)) => self.dispatch_removal(name, copied),
            Ok(None) => self.begin_processing_next_item(),
            Err(rv) => {
                self.state.borrow_mut().cleanup();
                self.finish_queue(rv);
            }
        }
    }

    /// Starts adding an entry from the queue. Returns whether the addition
    /// completed synchronously.
    fn begin_processing_addition(&self, item: &mut QueueItem) -> Result<bool, nsresult> {
        let mut size_hint = None;
        if let Some(file) = item.file.clone() {
            let info = file_info(&file)?;
            item.mod_time = info.mod_time;
            item.permissions = info.permissions;
            if !info.is_directory {
                let stream: RefPtr<nsIFileInputStream> =
                    xpcom::create_instance(c"@mozilla.org/network/file-input-stream;1")
                        .ok_or(NS_ERROR_FAILURE)?;
                unsafe { stream.Init(&*file, -1, -1, 0) }.to_result()?;
                item.stream = Some(RefPtr::new(stream.coerce::<nsIInputStream>()));
                size_hint = Some(info.size);
            }
        }

        if item.stream.is_none() && item.channel.is_none() {
            self.state.borrow_mut().add_directory(
                &item.zip_entry,
                item.mod_time,
                item.permissions,
            )?;
            return Ok(true);
        }

        let listener = ZipDataStream::allocate(InitZipDataStream {
            writer: RefPtr::new(self),
            entry: NewEntry {
                name: std::mem::take(&mut item.zip_entry),
                mod_time: item.mod_time,
                compression: item.compression,
                permissions: item.permissions,
                size_hint,
            },
            pending: RefCell::new(None),
            start_error: Cell::new(None),
            buf: RefCell::new(Vec::new()),
        });

        if let Some(stream) = item.stream.take() {
            let pump: RefPtr<nsIInputStreamPump> =
                xpcom::create_instance(c"@mozilla.org/network/input-stream-pump;1")
                    .ok_or(NS_ERROR_FAILURE)?;
            unsafe {
                pump.Init(&*stream, 0, 0, true, ptr::null()).to_result()?;
                pump.AsyncRead(listener.coerce::<nsIStreamListener>())
                    .to_result()?;
            }
        } else if let Some(channel) = item.channel.take() {
            unsafe { channel.AsyncOpen(listener.coerce::<nsIStreamListener>()) }.to_result()?;
        }
        Ok(false)
    }

    /// Ends processing with the given status.
    fn finish_queue(&self, status: nsresult) {
        // Clean up everything first in case the observer decides to queue
        // more things.
        let observer = {
            let mut state = self.state.borrow_mut();
            state.context = None;
            state.in_queue = false;
            state.observer.take()
        };
        if let Some(observer) = observer {
            unsafe { observer.OnStopRequest(ptr::null(), status) };
        }
    }
}

#[no_mangle]
pub unsafe extern "C" fn new_zip_writer(iid: &xpcom::nsIID, result: *mut *mut c_void) -> nsresult {
    *result = ptr::null_mut();
    let writer = ZipWriter::allocate(InitZipWriter {
        state: RefCell::new(State::default()),
    });
    writer.QueryInterface(iid, result)
}
