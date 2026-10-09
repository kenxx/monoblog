//! 独立 JSON tracing writer；不注册全局 subscriber，不影响并行测试。

use serde_json::Value;
use std::{
    io::{self, Write},
    sync::{Arc, Mutex},
};
use tracing_subscriber::fmt::MakeWriter;

#[derive(Clone, Default)]
struct Writer(Arc<Mutex<Vec<u8>>>);

impl Write for Writer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for Writer {
    type Writer = Self;
    fn make_writer(&'a self) -> Self {
        self.clone()
    }
}

pub(super) struct Capture {
    writer: Writer,
    pub(super) dispatcher: tracing::Dispatch,
}

impl Capture {
    pub(super) fn new() -> Self {
        let writer = Writer::default();
        let subscriber = tracing_subscriber::fmt()
            .json()
            .without_time()
            .with_ansi(false)
            .with_writer(writer.clone())
            .finish();
        Self {
            writer,
            dispatcher: tracing::Dispatch::new(subscriber),
        }
    }
    pub(super) fn text(&self) -> String {
        String::from_utf8(self.writer.0.lock().unwrap().clone()).unwrap()
    }
    pub(super) fn events(&self) -> Vec<Value> {
        self.text()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .filter(|event| event["target"] == "monoblog_ai")
            .collect()
    }
    pub(super) fn completed(&self) -> Value {
        let events = self.events();
        let started = events
            .iter()
            .filter(|event| event["fields"]["event"] == "ai_request_started")
            .collect::<Vec<_>>();
        let finished = events
            .iter()
            .filter(|event| event["fields"]["event"] == "ai_request_finished")
            .collect::<Vec<_>>();
        assert_eq!(started.len(), 1, "{}", self.text());
        assert_eq!(finished.len(), 1, "{}", self.text());
        assert_eq!(
            started[0]["fields"]["request_id"],
            finished[0]["fields"]["request_id"]
        );
        assert!(finished[0]["fields"]["elapsed_ms"].is_u64());
        finished[0].clone()
    }
    pub(super) fn assert_private(&self) {
        for secret in [
            "private-test-model-key",
            "private-prompt-marker",
            "private-result-marker",
            "private-provider-detail",
        ] {
            assert!(!self.text().contains(secret), "secret in AI logs");
        }
    }
}
