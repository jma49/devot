//! The text an HTML document's page shows (docs/specs/html-documents.md), as `htmlReadableText`
//! in `src/core/htmlDocument.ts` reads it: passages are made of what a reader sees, never of
//! markup, styles or scripts.

const HEAD_BYTES: usize = 1024;
const HIDDEN: [&str; 6] = ["script", "style", "template", "head", "svg", "noscript"];

fn is_html_document(text: &str) -> bool {
    let mut end = text.len().min(HEAD_BYTES);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    let head = text[..end].trim_start_matches('\u{feff}').trim_start();
    let Some(rest) = head
        .get(..9)
        .filter(|start| start.eq_ignore_ascii_case("<!doctype"))
        .map(|_| &head[9..])
    else {
        return false;
    };
    let name = rest.trim_start();
    name.len() < rest.len()
        && name
            .get(..4)
            .is_some_and(|html| html.eq_ignore_ascii_case("html"))
        && name[4..]
            .chars()
            .next()
            .is_some_and(|c| c == '>' || c.is_whitespace())
}

fn entity(name: &str) -> Option<char> {
    match name.to_ascii_lowercase().as_str() {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some(' '),
        other => {
            let digits = other.strip_prefix('#')?;
            let code = match digits.strip_prefix('x') {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => digits.parse().ok()?,
            };
            char::from_u32(code).filter(|&c| c != '\0')
        }
    }
}

/// The page's visible text, its white space collapsed; `None` for a note that is not an HTML document.
pub(crate) fn html_text(page: &str) -> Option<String> {
    if !is_html_document(page) {
        return None;
    }
    // ASCII case folding keeps every byte offset.
    let lower = page.to_ascii_lowercase();
    let from = lower
        .match_indices("<body")
        .find(|&(at, _)| {
            lower[at + 5..]
                .chars()
                .next()
                .is_some_and(|c| !c.is_ascii_alphanumeric())
        })
        .and_then(|(at, _)| lower[at..].find('>').map(|end| at + end + 1))
        .unwrap_or(0);
    let mut out = String::new();
    let mut at = from;
    while at < page.len() {
        let rest = &page[at..];
        let Some(c) = rest.chars().next() else { break };
        if c == '<' {
            out.push(' ');
            if rest.starts_with("<!--") {
                at = rest.find("-->").map_or(page.len(), |end| at + end + 3);
                continue;
            }
            let name: String = lower[at + 1..]
                .chars()
                .take_while(char::is_ascii_alphanumeric)
                .collect();
            let tag_end = rest.find('>').map_or(page.len(), |end| at + end + 1);
            at = if HIDDEN.contains(&name.as_str()) {
                let close = format!("</{name}");
                lower[tag_end..].find(&close).map_or(page.len(), |found| {
                    let closing = tag_end + found;
                    lower[closing..]
                        .find('>')
                        .map_or(page.len(), |end| closing + end + 1)
                })
            } else {
                tag_end
            };
            continue;
        }
        if c == '&'
            && let Some(end) = rest[1..].find(';').filter(|&end| end <= 10)
            && let Some(decoded) = entity(&rest[1..=end])
        {
            out.push(decoded);
            at += end + 2;
            continue;
        }
        if c != '\u{feff}' {
            out.push(c);
        }
        at += c.len_utf8();
    }
    Some(out.split_whitespace().collect::<Vec<_>>().join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_note_that_starts_with_an_html_doctype_is_a_page() {
        assert_eq!(html_text("# Plan\n\n<p>text</p>"), None);
        assert_eq!(html_text("<!doctypehtml><p>x</p>"), None);
        assert_eq!(
            html_text("\u{feff}\n <!DOCTYPE HTML>\n<p>x</p>").as_deref(),
            Some("x")
        );
    }

    #[test]
    fn the_text_is_what_the_page_shows_without_head_styles_scripts_or_markup() {
        let page = "<!doctype html><html><head><title>Plan</title><style>p{margin:0}</style></head>\
            <BODY class=\"a\"><h1>Trip&nbsp;plan</h1><!-- note --><p>Two &amp; three &#x4f60; &bogus;</p>\
            <script>const hidden = '</p>'</script><svg><text>drawn</text></svg><p>the end</p>\
            <style>cut off";
        assert_eq!(
            html_text(page).as_deref(),
            Some("Trip plan Two & three \u{4f60} &bogus; the end")
        );
    }
}
