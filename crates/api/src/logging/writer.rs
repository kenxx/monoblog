//! Keep file I/O failures visible without feeding diagnostics back into tracing.

use std::io::{self, ErrorKind, Write};

pub(super) struct FileWriter<W> {
    inner: W,
    warned: bool,
    warning: Box<dyn FnMut(ErrorKind) + Send>,
}

impl<W> FileWriter<W> {
    pub(super) fn new(inner: W) -> Self {
        Self::with_warning(inner, |kind| {
            let _ = writeln!(io::stderr().lock(), "API file logging failed: {kind:?}");
        })
    }

    fn with_warning(inner: W, warning: impl FnMut(ErrorKind) + Send + 'static) -> Self {
        Self {
            inner,
            warned: false,
            warning: Box::new(warning),
        }
    }

    fn report<T>(&mut self, result: io::Result<T>) -> io::Result<T> {
        if let Err(error) = &result {
            if !self.warned {
                self.warned = true;
                (self.warning)(error.kind());
            }
        }
        result
    }
}

impl<W: Write> Write for FileWriter<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let result = self.inner.write(bytes);
        self.report(result)
    }

    fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
        let result = self.inner.write_all(bytes);
        self.report(result)
    }

    fn flush(&mut self) -> io::Result<()> {
        let result = self.inner.flush();
        self.report(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct RecoveringWriter {
        writes: usize,
        flushes: usize,
        bytes: Vec<u8>,
    }

    impl Write for RecoveringWriter {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.writes += 1;
            if self.writes <= 2 {
                return Err(io::Error::new(
                    ErrorKind::PermissionDenied,
                    "private-path private-payload",
                ));
            }
            self.bytes.extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            self.flushes += 1;
            if self.flushes == 1 {
                return Err(io::Error::other("private-key private-error"));
            }
            Ok(())
        }
    }

    fn captured_writer<W>(inner: W) -> (FileWriter<W>, Arc<Mutex<Vec<ErrorKind>>>) {
        let warnings = Arc::new(Mutex::new(Vec::new()));
        let captured = warnings.clone();
        let writer = FileWriter::with_warning(inner, move |kind| {
            captured.lock().unwrap().push(kind);
        });
        (writer, warnings)
    }

    #[test]
    fn successful_output_passes_through_and_writer_is_send() {
        let (mut writer, warnings) = captured_writer(Vec::new());
        fn assert_send<T: Send>(_: &T) {}
        assert_send(&writer);
        assert_eq!(writer.write(b"first").unwrap(), 5);
        writer.write_all(b" second").unwrap();
        writer.flush().unwrap();
        assert_eq!(writer.inner, b"first second");
        assert!(warnings.lock().unwrap().is_empty());
        // The production constructor has the same Send guarantee as the capture seam.
        assert_send(&FileWriter::new(Vec::<u8>::new()));
    }

    #[test]
    fn write_failure_warns_only_with_kind_and_later_operations_still_run() {
        let (mut writer, warnings) = captured_writer(RecoveringWriter::default());
        assert_eq!(
            writer.write(b"private-body").unwrap_err().kind(),
            ErrorKind::PermissionDenied
        );
        assert!(writer.write_all(b"private-body").is_err());
        assert!(writer.flush().is_err());
        writer.write_all(b"recovered").unwrap();
        writer.flush().unwrap();
        assert_eq!(*warnings.lock().unwrap(), vec![ErrorKind::PermissionDenied]);
        assert_eq!(writer.inner.writes, 3);
        assert_eq!(writer.inner.flushes, 2);
        assert_eq!(writer.inner.bytes, b"recovered");
    }

    #[test]
    fn flush_failure_reports_once_before_subsequent_write_failures() {
        let (mut writer, warnings) = captured_writer(RecoveringWriter::default());
        assert_eq!(writer.flush().unwrap_err().kind(), ErrorKind::Other);
        assert!(writer.write_all(b"private-body").is_err());
        assert!(writer.write(b"private-body").is_err());
        writer.flush().unwrap();
        assert_eq!(*warnings.lock().unwrap(), vec![ErrorKind::Other]);
        assert_eq!(writer.inner.writes, 2);
        assert_eq!(writer.inner.flushes, 2);
    }
}
