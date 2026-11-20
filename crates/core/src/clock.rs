//! The database and public API retain second-precision UTC RFC 3339 strings.

use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime, UtcOffset};

pub(crate) fn now() -> OffsetDateTime {
    OffsetDateTime::now_utc()
}

fn utc_seconds(value: OffsetDateTime) -> String {
    value
        .to_offset(UtcOffset::UTC)
        .replace_nanosecond(0)
        .expect("zero nanoseconds are valid")
        .format(&Rfc3339)
        .expect("the wall clock is a four-digit UTC date")
}

pub(crate) fn now_iso() -> String {
    utc_seconds(now())
}

pub(crate) fn ago_one_hour_iso() -> String {
    utc_seconds(now() - Duration::hours(1))
}

pub(crate) fn expiry_iso(seconds: i64) -> Option<String> {
    if seconds <= 0 {
        return None;
    }
    let expires = now().checked_add(Duration::seconds(seconds))?;
    if !(0..=9999).contains(&expires.year()) {
        return None;
    }
    Some(utc_seconds(expires))
}

pub(crate) fn parse_iso(value: &str) -> Result<OffsetDateTime, time::error::Parse> {
    OffsetDateTime::parse(value, &Rfc3339)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_keeps_utc_string_sorting_and_second_precision() {
        let earlier = parse_iso("2026-11-21T08:02:03.876+08:00").unwrap();
        let later = parse_iso("2026-11-21T00:02:04Z").unwrap();
        assert_eq!(utc_seconds(earlier), "2026-11-21T00:02:03Z");
        assert!(utc_seconds(earlier) < utc_seconds(later));
        assert!(expiry_iso(i64::MAX).is_none());
        assert!(expiry_iso(0).is_none());
    }
}
