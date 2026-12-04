//! The text an HTML document's page shows (docs/specs/html-documents.md), as `htmlReadableText`
//! in `src/core/htmlDocument.ts` reads it: passages are made of what a reader sees, never of
//! markup, styles or scripts.

const HEAD_BYTES: usize = 1024;
const HIDDEN: [&str; 6] = ["script", "style", "template", "head", "svg", "noscript"];
// Markup inside a word (`data<b>base</b>`) leaves it one word; any other tag ends it.
const INLINE: [&str; 27] = [
    "a", "abbr", "b", "bdi", "bdo", "cite", "code", "del", "dfn", "em", "font", "i", "ins", "kbd",
    "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr",
];
/// The longest named or numeric reference read, without its `&` and `;`.
const REFERENCE_BYTES: usize = 10;

/// Where the tag that starts at `at` ends: a `>` inside a quoted attribute does not end it.
fn tag_end(page: &str, at: usize) -> usize {
    let mut quote = None;
    for (offset, byte) in page.as_bytes()[at..].iter().enumerate() {
        match (quote, byte) {
            (None, b'>') => return at + offset + 1,
            (None, b'"' | b'\'') => quote = Some(*byte),
            (Some(open), close) if open == *close => quote = None,
            _ => {}
        }
    }
    page.len()
}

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

/// Where the hidden element `name` ends, searched from `from`: after its end tag, or the page's end
/// when it has none. `</scripture>` does not end a script.
fn element_end(page: &str, lower: &str, name: &str, from: usize) -> usize {
    let close = format!("</{name}");
    let mut at = from;
    while let Some(found) = lower[at..].find(&close) {
        let closing = at + found;
        at = closing + close.len();
        if !lower[at..].starts_with(|next: char| next.is_ascii_alphanumeric() || next == '-') {
            return tag_end(page, closing);
        }
    }
    page.len()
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
                .is_some_and(|c| !c.is_ascii_alphanumeric() && c != '-')
        })
        .map_or(0, |(at, _)| tag_end(page, at));
    let mut out = String::new();
    let mut at = from;
    while at < page.len() {
        let rest = &page[at..];
        let Some(c) = rest.chars().next() else { break };
        if c == '<' {
            if rest.starts_with("<!--") {
                out.push(' ');
                at = rest.find("-->").map_or(page.len(), |end| at + end + 3);
                continue;
            }
            // A `<` that starts no tag is text.
            if !rest[1..]
                .starts_with(|next: char| next.is_ascii_alphabetic() || "/!?".contains(next))
            {
                out.push('<');
                at += 1;
                continue;
            }
            let name: String = lower[at + 1..]
                .trim_start_matches('/')
                .chars()
                .take_while(|&c| c.is_ascii_alphanumeric() || c == '-')
                .collect();
            if !INLINE.contains(&name.as_str()) {
                out.push(' ');
            }
            let end = tag_end(page, at);
            at = if HIDDEN.contains(&name.as_str()) && !rest.starts_with("</") {
                element_end(page, &lower, &name, end)
            } else {
                end
            };
            continue;
        }
        if c == '&'
            && let Some(end) = rest
                .bytes()
                .skip(1)
                .take(REFERENCE_BYTES + 1)
                .position(|byte| byte == b';')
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

    #[test]
    fn inline_markup_keeps_a_word_whole_and_a_quoted_angle_bracket_stays_in_its_tag() {
        let page = "<!doctype html><body><p title=\"a > b\">data<strong class='x>y'>base</strong></p>\
            <p>next<br>line &&&& <a href=\"#\">link</a>ed, 1 < 2</p>\
            <script>const tag = \"</scripture>\"; const noise = 1</script><head-line>kept</head-line><p>end</p>";
        assert_eq!(
            html_text(page).as_deref(),
            Some("database next line &&&& linked, 1 < 2 kept end")
        );
    }
}
