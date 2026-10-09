use monoblog_core::Error;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub(crate) const MAX_CONTENT_BYTES: usize = 256 * 1024;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Action {
    Title,
    Slug,
    Category,
    Tags,
    Summary,
    Polish,
}

impl Action {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Title => "title",
            Self::Slug => "slug",
            Self::Category => "category",
            Self::Tags => "tags",
            Self::Summary => "summary",
            Self::Polish => "polish",
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct WritingContext {
    pub(crate) title: String,
    pub(crate) content_md: String,
    pub(crate) summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) category: Option<String>,
    #[serde(default)]
    pub(crate) tags: Vec<String>,
}

impl WritingContext {
    fn validate(&self) -> Result<(), Error> {
        if self.title.chars().count() > 200
            || self.content_md.len() > MAX_CONTENT_BYTES
            || self.summary.len() > 4000
            || self
                .category
                .as_ref()
                .is_some_and(|v| v.chars().count() > 100)
            || self.tags.len() > 100
            || self
                .tags
                .iter()
                .any(|v| v.trim().is_empty() || v.chars().count() > 100)
        {
            return Err(Error::InvalidInput(
                "AI writing context is too large".into(),
            ));
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GenerateRequest {
    pub(crate) action: Action,
    pub(crate) context: WritingContext,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) tag_count: Option<u8>,
}

impl GenerateRequest {
    pub(crate) fn validate(&self) -> Result<(), Error> {
        self.context.validate()?;
        if !(1..=10).contains(&self.tag_count.unwrap_or(5)) {
            return Err(Error::InvalidInput("tag_count must be 1-10".into()));
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ChatRequest {
    pub(crate) messages: Vec<Value>,
    pub(crate) context: WritingContext,
}

impl ChatRequest {
    pub(crate) fn validate(&self) -> Result<(), Error> {
        self.context.validate()?;
        if self.messages.is_empty() || self.messages.len() > 80 {
            return Err(Error::InvalidInput("chat requires 1-80 messages".into()));
        }
        for message in &self.messages {
            let role = message.get("role").and_then(Value::as_str);
            let id = message.get("id").and_then(Value::as_str);
            let parts = message.get("parts").and_then(Value::as_array);
            if !matches!(role, Some("user" | "assistant"))
                || !id.is_some_and(|id| !id.is_empty() && id.len() <= 200)
                || !parts.is_some_and(|parts| !parts.is_empty() && parts.len() <= 100)
            {
                return Err(Error::InvalidInput("invalid AI chat message".into()));
            }
            for part in parts.into_iter().flatten() {
                let kind = part.get("type").and_then(Value::as_str);
                let valid = match kind {
                    Some("text" | "reasoning") => part
                        .get("text")
                        .and_then(Value::as_str)
                        .is_some_and(|text| text.len() <= 64 * 1024),
                    Some("step-start") => role == Some("assistant"),
                    Some("tool-web_search") => role == Some("assistant") && valid_tool_part(part),
                    Some("dynamic-tool") => {
                        role == Some("assistant")
                            && part.get("toolName").and_then(Value::as_str) == Some("web_search")
                            && valid_tool_part(part)
                    }
                    _ => false,
                };
                if !valid {
                    return Err(Error::InvalidInput(
                        "unsupported AI chat message part".into(),
                    ));
                }
            }
        }
        Ok(())
    }
}

fn valid_tool_part(part: &Value) -> bool {
    part.get("toolCallId")
        .and_then(Value::as_str)
        .is_some_and(|id| !id.is_empty() && id.len() <= 200)
        && matches!(
            part.get("state").and_then(Value::as_str),
            Some("input-streaming" | "input-available" | "output-available" | "output-error")
        )
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GenerateResponse {
    action: Action,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tags: Option<Vec<String>>,
}

impl GenerateResponse {
    pub(crate) fn parse(bytes: &[u8], request: &GenerateRequest) -> Result<Self, super::AiError> {
        let response: Self = serde_json::from_slice(bytes).map_err(|_| super::AiError::failed())?;
        let text = response.text.as_deref();
        let valid = response.action == request.action
            && match request.action {
                Action::Title => text.is_some_and(|s| {
                    !s.trim().is_empty() && s.chars().count() <= 200 && !s.contains(['\n', '\r'])
                }),
                Action::Slug => text.is_some_and(|s| {
                    (1..=200).contains(&s.len())
                        && s.bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                        && !s.starts_with('-')
                        && !s.ends_with('-')
                        && !s.contains("--")
                }),
                Action::Summary => text.is_some_and(|s| !s.trim().is_empty() && s.len() <= 4000),
                Action::Polish => {
                    text.is_some_and(|s| !s.trim().is_empty() && s.len() <= MAX_CONTENT_BYTES)
                }
                Action::Category => response
                    .category
                    .as_ref()
                    .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 100),
                Action::Tags => response.tags.as_ref().is_some_and(|tags| {
                    !tags.is_empty()
                        && tags.len() == usize::from(request.tag_count.unwrap_or(5))
                        && tags.iter().collect::<std::collections::HashSet<_>>().len() == tags.len()
                        && tags
                            .iter()
                            .all(|s| !s.trim().is_empty() && s.chars().count() <= 100)
                }),
            };
        if !valid {
            return Err(super::AiError::failed());
        }
        Ok(response)
    }
}
