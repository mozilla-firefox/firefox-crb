/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

use crate::{
    breakpad_crash_generator::{BreakpadCrashGenerator, BreakpadProcessId, OpaqueCrashGenerator},
    memory_info::MemoryInfo,
    phc::{self, StackTrace},
    ClientMode,
};

#[cfg(any(target_os = "android", target_os = "linux"))]
mod linux;
#[cfg(any(target_os = "android", target_os = "linux"))]
pub(crate) use linux::get_auxv_info;
#[cfg(any(target_os = "android", target_os = "linux"))]
use linux::{create_platform_specific_annotations, process_uptime};

#[cfg(any(target_os = "ios", target_os = "macos"))]
mod macos;
#[cfg(any(target_os = "ios", target_os = "macos"))]
use macos::{create_platform_specific_annotations, process_uptime};

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows::{create_platform_specific_annotations, process_uptime};

use anyhow::{bail, Context, Result};
use crash_helper_common::{
    crash_annotations::{
        should_include_annotation, type_of_annotation, CrashAnnotation, CrashAnnotationType,
    },
    ApplicationInfo, AsRawProcessHandle, AsRawThreadHandle, BreakpadChar, BreakpadString,
    ExtraCrashData, GeckoChildId, Pid, ProcessHandle, RawProcessHandle, ThreadHandle,
};
use mozannotation_server::{errors::AnnotationsRetrievalError, AnnotationData, CAnnotation};
use num_traits::FromPrimitive;
use std::{
    collections::HashMap,
    convert::TryInto,
    ffi::{CString, OsStr, OsString},
    fs::{self, File},
    io::{Seek, SeekFrom, Write},
    mem::size_of,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

struct AnnotationsDescriptor {
    /// Raw handle to the target process
    process: RawProcessHandle,
    /// Remote executor used to access the target process indirectly
    #[cfg(any(target_os = "android", target_os = "linux"))]
    remote_executor_fd: std::os::fd::RawFd,
    /// `true` if the target process is the main process
    is_main_process: bool,
}

#[derive(Clone, PartialEq)]
pub(crate) struct CrashReport {
    pub(crate) path: PathBuf,
    pub(crate) crash_time: u64,
    pub(crate) error: Option<CString>,
}

impl CrashReport {
    fn new(path: &OsStr, crash_time: u64, error: Option<CString>) -> CrashReport {
        CrashReport {
            path: PathBuf::from(path),
            crash_time,
            error,
        }
    }
}

/******************************************************************************
 * Crash generator                                                            *
 ******************************************************************************/

pub(crate) struct CrashGenerator
where
    // A reference to the `CrashGenerator` object is stored in the
    // `BreakpadContext` object and transferred in turn to the Breakpad crash
    // generation thread, so it needs to be `Send`.
    Self: Send,
{
    mode: ClientMode,
    client_pid: Pid,
    client_handle: ProcessHandle,
    minidump_path: PathBuf,
    last_crash_time: Option<u64>,
    memory_report_path: Option<PathBuf>,
    events_dir: Option<PathBuf>,
    reports_by_pid: HashMap<Pid, Vec<CrashReport>>,
    reports_by_id: HashMap<GeckoChildId, CrashReport>,
}

impl CrashGenerator {
    pub(crate) fn new(
        mode: ClientMode,
        client_pid: Pid,
        client_handle: ProcessHandle,
        minidump_path: OsString,
    ) -> CrashGenerator {
        CrashGenerator {
            mode,
            client_pid,
            client_handle,
            minidump_path: PathBuf::from(minidump_path),
            last_crash_time: None,
            memory_report_path: None,
            events_dir: None,
            reports_by_pid: HashMap::<Pid, Vec<CrashReport>>::new(),
            reports_by_id: HashMap::<GeckoChildId, CrashReport>::new(),
        }
    }

    pub(crate) fn set_minidump_path(&mut self, path: &OsString) {
        self.minidump_path = PathBuf::from(path);
    }

    pub(crate) fn get_minidump_path(&self) -> OsString {
        self.minidump_path.as_os_str().to_owned()
    }

    pub(crate) fn set_last_crash_time(&mut self, time: u64) {
        self.last_crash_time = Some(time);
    }

    pub(crate) fn set_memory_report_path(&mut self, path: &OsString) {
        self.memory_report_path = Some(PathBuf::from(path));
    }

    pub(crate) fn get_memory_report_path(&self) -> OsString {
        if let Some(ref path) = self.memory_report_path {
            path.as_os_str().to_owned()
        } else {
            OsString::new()
        }
    }

    pub(crate) fn set_events_dir(&mut self, path: &OsString) {
        self.events_dir = Some(PathBuf::from(path));
    }

    pub(crate) fn move_report_to_id(&mut self, pid: Pid, id: GeckoChildId) {
        if let Some(crash_report) = self.retrieve_minidump_by_pid(pid) {
            self.reports_by_id.insert(id, crash_report);
        }
    }

    pub(crate) fn retrieve_minidump_by_pid(&mut self, pid: Pid) -> Option<CrashReport> {
        if let Some(mut entry) = self.reports_by_pid.remove(&pid) {
            let crash_report = entry.remove(0);

            if !entry.is_empty() {
                self.reports_by_pid.insert(pid, entry);
            }

            return Some(crash_report);
        }

        None
    }

    pub(crate) fn retrieve_minidump_by_id(&mut self, id: GeckoChildId) -> Option<CrashReport> {
        self.reports_by_id.remove(&id)
    }

    // Moves the memory report file next to the minidump. Does not report
    // errors as they are harmless.
    fn add_memory_report(&self, path: &Path) {
        if let Some(memory_report_path) = self.memory_report_path.as_ref() {
            if memory_report_path.exists() {
                let dst_path = path.with_extension("memory.json.gz");
                if let Err(err) = fs::rename(memory_report_path, &dst_path) {
                    log::error!(
                        "Could not move memory report {} to {}, error: {err}.",
                        memory_report_path.display(),
                        dst_path.display()
                    );

                    // Try to copy the file and remove the original.
                    if let Err(err) = fs::copy(memory_report_path, &dst_path) {
                        log::warn!(
                            "failed to copy {} to {}, error: {err}",
                            memory_report_path.display(),
                            dst_path.display()
                        );
                    }
                    if let Err(err) = fs::remove_file(memory_report_path) {
                        log::warn!(
                            "failed to remove {}, error: {err}",
                            memory_report_path.display()
                        );
                    }
                }
            }
        }
    }

    fn gather_annotations(
        &self,
        descriptor: AnnotationsDescriptor,
        crash_time: u64,
        extra_annotations: Option<&Vec<CAnnotation>>,
    ) -> HashMap<u32, AnnotationData> {
        let child_annotations = if descriptor.is_main_process {
            Ok(vec![])
        } else {
            #[cfg(any(target_os = "android", target_os = "linux"))]
            if descriptor.remote_executor_fd >= 0 {
                linux::retrieve_annotations_remote(descriptor.remote_executor_fd)
            } else {
                retrieve_annotations(descriptor.process)
            }
            #[cfg(not(any(target_os = "android", target_os = "linux")))]
            retrieve_annotations(descriptor.process)
        };

        let extra_annotations = extra_annotations.cloned().unwrap_or_default();
        let crash_time_annotations = self.crash_time_annotations(descriptor.process, crash_time);
        let global_annotations = self.retrieve_main_process_annotations();
        [
            Ok(crash_time_annotations),
            global_annotations.context("MissingMainProcessAnnotations"),
            child_annotations.context("MissingChildProcessAnnotations"),
            Ok(extra_annotations),
            get_static_annotations().context("MissingStaticAnnotations"),
        ]
        .into_iter()
        .fold(HashMap::new(), fold_annotations)
    }

    pub(crate) fn generate_minidump(
        &mut self,
        id: GeckoChildId,
        target_process: &ProcessHandle,
        target_thread: &ThreadHandle,
    ) -> Option<CrashReport> {
        let path = BreakpadCrashGenerator::generate_minidump(
            id,
            AsRawProcessHandle::as_raw_handle(target_process),
            AsRawThreadHandle::as_raw_handle(target_thread),
            self.minidump_path.clone(),
        );

        if let Some(path) = path {
            let process = AsRawProcessHandle::as_raw_handle(target_process);
            let descriptor = AnnotationsDescriptor {
                process,
                #[cfg(any(target_os = "android", target_os = "linux"))]
                remote_executor_fd: 0,
                is_main_process: id == 0,
            };
            let report = self.finalize_crash_report(descriptor, &path, /* extra_data */ None);

            Some(report)
        } else {
            None
        }
    }

    // This function assumes that the crashing process remains alive for the
    // entire duration of the call. This is currently guaranteed by calling
    // it from the Breakpad minidump callback which is guaranteed to run
    // synchronously before the process is killed. If the process has already
    // been killed this function will encounter and produce a partial report.
    fn finalize_crash_report(
        &self,
        descriptor: AnnotationsDescriptor,
        minidump_path: &Path,
        extra_data: Option<&ExtraCrashData>,
    ) -> CrashReport {
        // We don't do error-checking here as producing a minidump path without
        // a name is a catastrophic bug that would break reporting entirely.
        let id = minidump_path
            .file_prefix()
            .expect("The minidump file should have an UUID as its name")
            .to_string_lossy();
        let mut extra_path = PathBuf::from(minidump_path);
        extra_path.set_extension("extra");
        let crash_time = crash_time();
        let annotations =
            self.gather_annotations(descriptor, crash_time, extra_data.map(|d| &d.annotations));
        let extra_file_written = write_extra_file(&annotations, &extra_path).is_ok();

        if matches!(self.mode, ClientMode::Foreground) {
            if let Err(err) = self.write_event_file(&id, &annotations, crash_time) {
                log::error!("Could not write the event file, error: {err}");
            }
        }

        let error = if !extra_file_written {
            Some(c"MissingAnnotations".to_owned())
        } else {
            extra_data.and_then(|d| d.error.clone())
        };

        CrashReport::new(minidump_path.as_os_str(), crash_time, error)
    }

    fn insert_crash_report(&mut self, pid: Pid, report: CrashReport) {
        let entry = self.reports_by_pid.entry(pid);
        entry
            .and_modify(|entry| entry.push(report.clone()))
            .or_insert_with(|| vec![report]);
    }

    fn retrieve_main_process_annotations(
        &self,
    ) -> Result<Vec<CAnnotation>, AnnotationsRetrievalError> {
        mozannotation_server::retrieve_annotations(
            AsRawProcessHandle::as_raw_handle(&self.client_handle),
            CrashAnnotation::Count as usize,
        )
    }

    fn crash_time_annotations(
        &self,
        process: RawProcessHandle,
        crash_time: u64,
    ) -> Vec<CAnnotation> {
        let crash_event_id = new_unique_crash_event_id();
        let uptime_ts = process_uptime_ts(process);

        let mut annotations = vec![
            make_annotation_str(CrashAnnotation::CrashEventID, &crash_event_id),
            make_annotation_str(CrashAnnotation::CrashTime, &crash_time.to_string()),
            make_annotation_str(CrashAnnotation::UptimeTS, &uptime_ts),
        ];
        if let Some(seconds_since_last_crash) =
            self.last_crash_time.and_then(|t| crash_time.checked_sub(t))
        {
            annotations.push(make_annotation_u64(
                CrashAnnotation::SecondsSinceLastCrash,
                seconds_since_last_crash,
            ));
        }
        annotations.extend(MemoryInfo::collect().into_annotations());

        annotations
    }

    fn write_event_file(
        &self,
        id: &str,
        annotations: &HashMap<u32, AnnotationData>,
        crash_time: u64,
    ) -> Result<()> {
        if let Some(events_dir) = self.events_dir.as_ref() {
            let path = events_dir.join(id);
            let mut file = File::create_new(path)?;
            writeln!(file, "crash.main.3")?;
            writeln!(file, "{}", crash_time)?;
            writeln!(file, "{}", id)?;
            write_annotations(&mut file, annotations)?;
            Ok(())
        } else {
            bail!("Event directory was note set");
        }
    }
}

fn new_unique_crash_event_id() -> String {
    uuid::Uuid::new_v4()
        .as_hyphenated()
        .encode_lower(&mut uuid::Uuid::encode_buffer())
        .to_string()
}

pub(crate) fn crash_time() -> u64 {
    // This is unlikely to fail, but in the odd case use 0 as a crash time,
    // it will stick out like a sore thumb among the other crash reports so
    // we'll notice.
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::from_secs(0u64))
        .as_secs()
}

fn process_uptime_ts(process: RawProcessHandle) -> String {
    // Ensure we never return negative values
    process_uptime(process).max(0.0).to_string()
}

/******************************************************************************
 * Crash annotations                                                          *
 ******************************************************************************/

fn make_annotation_str(id: CrashAnnotation, data: &str) -> CAnnotation {
    CAnnotation {
        id: id as u32,
        data: AnnotationData::String(CString::new(data).expect("Should be a valid C string")),
    }
}

#[allow(unused)]
pub(crate) fn make_annotation_bool(id: CrashAnnotation, data: bool) -> CAnnotation {
    CAnnotation {
        id: id as u32,
        data: AnnotationData::ByteBuffer(vec![if data { 1u8 } else { 0u8 }]),
    }
}

pub(crate) fn make_annotation_u32(id: CrashAnnotation, data: u32) -> CAnnotation {
    CAnnotation {
        id: id as u32,
        data: AnnotationData::ByteBuffer(data.to_ne_bytes().to_vec()),
    }
}

fn make_annotation_u64(id: CrashAnnotation, data: u64) -> CAnnotation {
    CAnnotation {
        id: id as u32,
        data: AnnotationData::ByteBuffer(data.to_ne_bytes().to_vec()),
    }
}

pub(crate) fn make_annotation_usize(id: CrashAnnotation, data: usize) -> CAnnotation {
    CAnnotation {
        id: id as u32,
        data: AnnotationData::ByteBuffer(data.to_ne_bytes().to_vec()),
    }
}

fn make_error_annotation(error: impl std::fmt::Display) -> CAnnotation {
    make_annotation_str(CrashAnnotation::DumperError, &format!("{}", error))
}

static STATIC_ANNOTATIONS: OnceLock<Vec<CAnnotation>> = OnceLock::new();

/// Initialize if needed the static annotations that will get included in every crash report.
///
/// Any potential error will be recorded as an annotation rather than returned.
pub(crate) fn initialize_static_annotations(app_info: &ApplicationInfo) {
    let _ = STATIC_ANNOTATIONS.get_or_init(|| {
        let mut annotations = required_annotations(app_info);
        match create_platform_specific_annotations(app_info) {
            Ok(mut platform_annotations) => annotations.append(&mut platform_annotations),
            Err(error) => annotations.push(make_error_annotation(error)),
        }
        annotations
    });
}

fn get_static_annotations() -> Option<Vec<CAnnotation>> {
    STATIC_ANNOTATIONS.get().cloned()
}

fn required_annotations(app_info: &ApplicationInfo) -> Vec<CAnnotation> {
    vec![
        make_annotation_str(CrashAnnotation::BuildID, app_info.get_buildid()),
        make_annotation_u64(CrashAnnotation::InstallTime, app_info.get_install_time()),
        make_annotation_str(CrashAnnotation::ProductID, app_info.get_app_id()),
        make_annotation_str(CrashAnnotation::ProductName, app_info.get_app_name()),
        make_annotation_str(
            CrashAnnotation::ReleaseChannel,
            app_info.get_release_channel(),
        ),
        make_annotation_str(
            CrashAnnotation::ServerURL,
            app_info.get_server_url().as_ref(),
        ),
        make_annotation_str(CrashAnnotation::Vendor, app_info.get_vendor()),
        make_annotation_str(CrashAnnotation::Version, app_info.get_version()),
    ]
}

macro_rules! read_numeric_annotation {
    ($t:ty,$d:expr) => {
        if let AnnotationData::ByteBuffer(buff) = $d {
            if buff.len() == size_of::<$t>() {
                let value = buff.get(0..size_of::<$t>()).map(|bytes| {
                    let bytes: [u8; size_of::<$t>()] = bytes.try_into().unwrap();
                    <$t>::from_ne_bytes(bytes)
                });
                value.map(|value| value.to_string().into_bytes())
            } else {
                None
            }
        } else {
            None
        }
    };
}

fn write_phc_annotations(file: &mut File, buff: &[u8]) -> Result<()> {
    let addr_info = phc::AddrInfo::from_bytes(buff)?;
    if addr_info.kind == phc::PHC_KIND_UNKNOWN {
        return Ok(());
    }

    write!(
        file,
        "\"PHCKind\":\"{}\",\
            \"PHCBaseAddress\":\"{}\",\
            \"PHCUsableSize\":\"{}\",",
        addr_info.kind_as_str(),
        addr_info.base_addr as usize,
        addr_info.usable_size,
    )?;

    if addr_info.alloc_stack.has_stack != 0 {
        write!(
            file,
            "\"PHCAllocStack\":\"{}\",",
            serialize_phc_stack(&addr_info.alloc_stack)
        )?;
    }

    if addr_info.free_stack.has_stack != 0 {
        write!(
            file,
            "\"PHCFreeStack\":\"{}\",",
            serialize_phc_stack(&addr_info.free_stack)
        )?;
    }

    Ok(())
}

fn serialize_phc_stack(stack_trace: &StackTrace) -> String {
    let mut string = String::new();
    for &pc in stack_trace.pcs.iter().take(stack_trace.length) {
        string.push_str((pc as usize).to_string().as_ref());
        string.push(',');
    }

    string.pop();
    string
}

/// This reads the crash annotations, writes them to the .extra file and
/// finally stores the resulting minidump in the global hash table.
///
/// # Safety
///
/// The caller must guarantee that the `generator` parameter points to a
/// Mutex<CrashGenerator> object and that `extra_data` and `minidump_path_ptr`
/// point to valid objects or are null. The ownership remains to the caller for
/// those two objects.
pub(crate) unsafe extern "C" fn finalize_breakpad_minidump(
    generator: *const OpaqueCrashGenerator,
    process_id: BreakpadProcessId,
    extra_data: Option<&ExtraCrashData>,
    minidump_path_ptr: *const BreakpadChar,
) {
    let generator = generator as *const Mutex<CrashGenerator>;
    let minidump_path = PathBuf::from(<OsString as BreakpadString>::from_ptr(minidump_path_ptr));

    let mut generator = generator.as_ref().unwrap().lock().unwrap();
    let is_main_process = generator.client_pid == process_id.pid;

    let descriptor = AnnotationsDescriptor {
        process: process_id.get_native(),
        #[cfg(any(target_os = "android", target_os = "linux"))]
        remote_executor_fd: process_id.remote_executor_fd,
        is_main_process,
    };
    let report = generator.finalize_crash_report(descriptor, &minidump_path, extra_data);

    generator.add_memory_report(&minidump_path);
    generator.insert_crash_report(process_id.pid, report);

    // The task of matching the crash report to the corresponding process id
    // happens after process terminates but on Android the main process must be
    // kept alive while we report the crash. Because of this crash reports
    // involving the main process are manually moved here. We'll get rid of
    // this when we drop the Breakpad exception handlers and we can track the
    // process id directly instead of a going through the pid first.
    #[cfg(target_os = "android")]
    if is_main_process {
        generator.move_report_to_id(process_id.get_native(), 0);
    }
}

fn retrieve_annotations(process: RawProcessHandle) -> Result<Vec<CAnnotation>> {
    Ok(mozannotation_server::retrieve_annotations(
        process,
        CrashAnnotation::Count as usize,
    )?)
}

/// Helper function to merge a vector of annotations retrieved from a process memory into
/// a more malleable data format. This function is intended to be used through fold()ing, hence
/// the peculiar form of its arguments.
///
/// Notably, the second member of the `to_merge` argument is the error message that should be recorded
/// *as the `DumperError` annotation* should the source not be available.
fn fold_annotations(
    mut merged: HashMap<u32, AnnotationData>,
    to_merge: Result<Vec<CAnnotation>>,
) -> HashMap<u32, AnnotationData> {
    let mut merge_annotation = |annotation: CAnnotation| {
        if annotation.id == CrashAnnotation::DumperError as u32 {
            if let (Some(AnnotationData::String(prev)), AnnotationData::String(new)) =
                (merged.get(&annotation.id), &annotation.data)
            {
                let combined = [prev.as_bytes(), b"; ", new.as_bytes()].concat();
                let combined = CString::new(combined).expect("Should be a valid C string");
                let _ = merged.insert(annotation.id, AnnotationData::String(combined));
                return;
            }
        }
        let _ = merged.insert(annotation.id, annotation.data);
    };

    match to_merge {
        Ok(annotations) => annotations
            .into_iter()
            .filter(|annotation| !matches!(annotation.data, AnnotationData::Empty))
            .for_each(merge_annotation),
        Err(err) => merge_annotation(make_error_annotation(err)),
    }
    merged
}

fn prepare_annotation_data(id: CrashAnnotation, data: &AnnotationData) -> Option<Vec<u8>> {
    match type_of_annotation(id) {
        CrashAnnotationType::String => match data {
            AnnotationData::String(string) => Some(escape_value(string.as_bytes())),
            AnnotationData::ByteBuffer(buffer) => Some(escape_value(buffer)),
            _ => None,
        },
        CrashAnnotationType::Boolean => {
            if let AnnotationData::ByteBuffer(buff) = data {
                if buff.len() == 1 {
                    Some(vec![if buff[0] != 0 { b'1' } else { b'0' }])
                } else {
                    None
                }
            } else {
                None
            }
        }
        CrashAnnotationType::U32 => {
            read_numeric_annotation!(u32, data)
        }
        CrashAnnotationType::U64 => {
            read_numeric_annotation!(u64, data)
        }
        CrashAnnotationType::USize => {
            read_numeric_annotation!(usize, data)
        }
        CrashAnnotationType::Object => None, // This cannot be found in memory
    }
}

fn write_extra_file(annotations: &HashMap<u32, AnnotationData>, path: &Path) -> Result<()> {
    let mut file = File::create(path)?;
    write_annotations(&mut file, annotations)?;
    Ok(())
}

fn write_annotations(
    mut file: &mut File,
    annotations: &HashMap<u32, AnnotationData>,
) -> Result<()> {
    let mut annotations_written: usize = 0;

    write!(file, "{{")?;

    for (id, value) in annotations {
        let Some(annotation_id) = CrashAnnotation::from_u32(*id) else {
            continue;
        };
        if annotation_id == CrashAnnotation::PHCBaseAddress {
            if let AnnotationData::ByteBuffer(buff) = &value {
                write_phc_annotations(file, buff)?;
            }

            continue;
        }
        let Some(value) = prepare_annotation_data(annotation_id, value) else {
            continue;
        };
        if !value.is_empty() && should_include_annotation(annotation_id, &value) {
            write!(&mut file, "\"{annotation_id:}\":\"")?;
            file.write_all(&value)?;
            write!(&mut file, "\",")?;
            annotations_written += 1;
        }
    }

    if annotations_written > 0 {
        // Drop the last comma
        file.seek(SeekFrom::Current(-1))?;
    }

    writeln!(&mut file, "}}")?;
    // Best effort sync.
    let _ = file.sync_all();
    Ok(())
}

// Escapes the characters of a crash annotation so that they appear correctly
// within the JSON output, escaping non-visible characters and the like. This
// does not try to make the output valid UTF-8 because the input might be
// corrupted so there's no point in that.
fn escape_value(input: &[u8]) -> Vec<u8> {
    let mut escaped = Vec::<u8>::with_capacity(input.len() + 2);
    for &c in input {
        if c <= 0x1f || c == b'\\' || c == b'"' {
            escaped.extend(b"\\u00");
            escaped.push(hex_digit_as_ascii_char((c & 0x00f0) >> 4));
            escaped.push(hex_digit_as_ascii_char(c & 0x000f));
        } else {
            escaped.push(c)
        }
    }

    escaped
}

fn hex_digit_as_ascii_char(value: u8) -> u8 {
    if value < 10 {
        b'0' + value
    } else {
        b'a' + (value - 10)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fold_annotations_trivial() {
        let annotations = vec![
            make_annotation_str(CrashAnnotation::ProductName, "Firefox"),
            make_annotation_str(CrashAnnotation::Vendor, "Mozilla"),
        ];

        let merged = fold_annotations(HashMap::new(), Ok(annotations));

        assert_eq!(merged.len(), 2);
        assert_eq!(
            merged.get(&(CrashAnnotation::ProductName as u32)),
            Some(&AnnotationData::String(CString::new("Firefox").unwrap()))
        );
        assert_eq!(
            merged.get(&(CrashAnnotation::Vendor as u32)),
            Some(&AnnotationData::String(CString::new("Mozilla").unwrap()))
        );
    }

    #[test]
    fn fold_annotations_error() {
        let merged = fold_annotations(
            HashMap::new(),
            None.context("MissingMainProcessAnnotations"),
        );

        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged.get(&(CrashAnnotation::DumperError as u32)),
            Some(&AnnotationData::String(
                CString::new("MissingMainProcessAnnotations").unwrap()
            ))
        );
    }

    #[test]
    fn fold_annotations_multiple_errors() {
        let merged = [
            None.context("MissingMainProcessAnnotations"),
            Ok(vec![make_error_annotation("PlatformError")]),
            None.context("MissingChildProcessAnnotations"),
        ]
        .into_iter()
        .fold(HashMap::new(), fold_annotations);

        assert_eq!(
            merged.get(&(CrashAnnotation::DumperError as u32)),
            Some(&AnnotationData::String(
                CString::new(
                    "MissingMainProcessAnnotations; PlatformError; MissingChildProcessAnnotations"
                )
                .unwrap()
            ))
        );
    }
}
