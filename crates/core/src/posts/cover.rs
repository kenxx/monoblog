//! 创建和更新共用的封面地址校验；空白与 null 均表示清空。

use crate::{media, Error};

pub(super) fn normalize_cover_url(value: Option<&str>) -> Result<Option<&str>, Error> {
    let value = value.map(str::trim).filter(|value| !value.is_empty());
    if value.is_some_and(|value| !media::valid_url(value)) {
        return Err(Error::InvalidInput(
            "cover_url must be HTTP(S) or a safe relative URL".into(),
        ));
    }
    Ok(value)
}
