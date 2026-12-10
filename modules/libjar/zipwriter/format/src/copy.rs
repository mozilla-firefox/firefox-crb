/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

use std::io::{self, Read, Seek, SeekFrom, Write};

pub const BUFFER_SIZE: usize = 64 * 1024;

/// Copies `len` bytes at `src` to `dst` within the file. The ranges may
/// overlap.
pub fn copy_within(
    file: &mut (impl Read + Write + Seek),
    src: u64,
    dst: u64,
    len: u64,
) -> io::Result<()> {
    let mut buf = vec![0u8; len.min(BUFFER_SIZE as u64) as usize];
    let mut done = 0;
    while done < len {
        let chunk = (len - done).min(buf.len() as u64);
        // Copy from the end when moving data forward, so that nothing is
        // overwritten before it has been read.
        let pos = if dst > src { len - done - chunk } else { done };
        let buf = &mut buf[..chunk as usize];
        file.seek(SeekFrom::Start(src + pos))?;
        file.read_exact(buf)?;
        file.seek(SeekFrom::Start(dst + pos))?;
        file.write_all(buf)?;
        done += chunk;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn overlapping_copies() {
        for len in [0, 4, BUFFER_SIZE + 4] {
            for (src, dst) in [(0, 2), (2, 0)] {
                let data: Vec<u8> = (0..len + 2).map(|i| (i % 251) as u8).collect();
                let mut expected = data.clone();
                expected.copy_within(src..src + len, dst);
                let mut file = Cursor::new(data);
                copy_within(&mut file, src as u64, dst as u64, len as u64).unwrap();
                assert_eq!(file.into_inner(), expected);
            }
        }
    }

    #[derive(Default)]
    struct LargeFile {
        position: u64,
        written: u64,
        seeks: u64,
    }

    impl Read for LargeFile {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            assert!(!buf.is_empty(), "copy must make progress");
            buf.fill(42);
            self.position += buf.len() as u64;
            Ok(buf.len())
        }
    }

    impl Write for LargeFile {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            assert!(buf.iter().all(|&byte| byte == 42));
            self.position += buf.len() as u64;
            self.written += buf.len() as u64;
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Seek for LargeFile {
        fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
            assert!(
                self.seeks < 2 || self.written > 0,
                "copy must make progress"
            );
            self.seeks += 1;
            let SeekFrom::Start(pos) = pos else {
                panic!("unexpected seek");
            };
            self.position = pos;
            Ok(pos)
        }
    }

    #[test]
    fn copy_four_gib() {
        for (src, dst) in [(0, 20), (20, 0)] {
            let mut file = LargeFile::default();
            copy_within(&mut file, src, dst, 1 << 32).unwrap();
            assert_eq!(file.written, 1 << 32);
        }
    }
}
