/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

//! Finds stylesheets, classic blocking scripts and preload links in the head
//! of the start of an HTML document, which the parent process can start
//! loading before the document reaches a content process.
//!
//! The input is untrusted and this runs in the parent, so the scanner is
//! deliberately small: no unsafe code, no allocation proportional to anything
//! but the number of hints and attributes, and fixed caps on the bytes
//! scanned, the hints returned and the attributes kept per tag.  It is not an
//! HTML parser; it stops at anything that could change how later links are
//! resolved or allowed, and anything it doesn't understand only loses a
//! preload.

#![forbid(unsafe_code)]

use encoding_rs::Encoding;
use std::borrow::Cow;

/// How much of the start of a document is scanned.
pub const MAX_SCAN_BYTES: usize = 64 * 1024;
/// The most hints returned for one document.
pub const MAX_HINTS: usize = 16;
/// Attributes kept per tag.  A tag with more stops the scan, since one past
/// the cap could change what the tag does.  Bounds attribute lookups on
/// hostile input.
pub const MAX_ATTRS: usize = 64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HintKind {
    /// `<link rel=stylesheet>`: render-blocking.
    Stylesheet,
    /// `<link rel=preload>`.
    Preload,
    /// A classic, parser-blocking `<script src>`.
    Script,
}

/// A resource to preload.  Values are borrowed from the input unless a
/// character reference had to be decoded.  `None` means the attribute was
/// absent; an attribute with no value is `Some` and empty.  URLs are ASCII.
#[derive(Debug, PartialEq, Eq)]
pub struct Hint<'a> {
    pub kind: HintKind,
    pub href: Cow<'a, [u8]>,
    pub as_type: Cow<'a, [u8]>,
    pub srcset: Option<Cow<'a, [u8]>>,
    pub cross_origin: Option<Cow<'a, [u8]>>,
    /// The element's referrerpolicy, or the policy a preceding
    /// `<meta name=referrer>` set if the element has no valid one.
    pub referrer_policy: Option<Cow<'a, [u8]>>,
    pub integrity: Option<Cow<'a, [u8]>>,
    pub fetch_priority: Option<Cow<'a, [u8]>>,
    /// The type attribute of a preload, which the destination has to support.
    pub preload_type: Option<Cow<'a, [u8]>>,
}

const REFERRER_POLICIES: [&[u8]; 8] = [
    b"no-referrer",
    b"no-referrer-when-downgrade",
    b"same-origin",
    b"origin",
    b"strict-origin",
    b"origin-when-cross-origin",
    b"strict-origin-when-cross-origin",
    b"unsafe-url",
];

/// Named references HTML decodes without a ";".
const LEGACY_REFS: [&[u8]; 106] = [
    b"AElig", b"AMP", b"Aacute", b"Acirc", b"Agrave", b"Aring", b"Atilde", b"Auml", b"COPY",
    b"Ccedil", b"ETH", b"Eacute", b"Ecirc", b"Egrave", b"Euml", b"GT", b"Iacute", b"Icirc",
    b"Igrave", b"Iuml", b"LT", b"Ntilde", b"Oacute", b"Ocirc", b"Ograve", b"Oslash", b"Otilde",
    b"Ouml", b"QUOT", b"REG", b"THORN", b"Uacute", b"Ucirc", b"Ugrave", b"Uuml", b"Yacute",
    b"aacute", b"acirc", b"acute", b"aelig", b"agrave", b"amp", b"aring", b"atilde", b"auml",
    b"brvbar", b"ccedil", b"cedil", b"cent", b"copy", b"curren", b"deg", b"divide", b"eacute",
    b"ecirc", b"egrave", b"eth", b"euml", b"frac12", b"frac14", b"frac34", b"gt", b"iacute",
    b"icirc", b"iexcl", b"igrave", b"iquest", b"iuml", b"laquo", b"lt", b"macr", b"micro",
    b"middot", b"nbsp", b"not", b"ntilde", b"oacute", b"ocirc", b"ograve", b"ordf", b"ordm",
    b"oslash", b"otilde", b"ouml", b"para", b"plusmn", b"pound", b"quot", b"raquo", b"reg",
    b"sect", b"shy", b"sup1", b"sup2", b"sup3", b"szlig", b"thorn", b"times", b"uacute", b"ucirc",
    b"ugrave", b"uml", b"uuml", b"yacute", b"yen", b"yuml",
];

fn is_html_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

/// Whether `b` can follow a tag name: it ends the name.
fn ends_tag_name(b: u8) -> bool {
    is_html_space(b) || b == b'/' || b == b'>'
}

fn find_byte(data: &[u8], from: usize, b: u8) -> Option<usize> {
    memchr::memchr(b, data.get(from..)?).map(|i| from + i)
}

fn find(data: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    memchr::memmem::find(data.get(from..)?, needle).map(|i| from + i)
}

/// Advances `pos` past bytes matching `pred`.
fn skip_while(data: &[u8], mut pos: usize, pred: impl Fn(u8) -> bool) -> usize {
    while data.get(pos).is_some_and(|&b| pred(b)) {
        pos += 1;
    }
    pos
}

struct Tag<'a> {
    name: &'a [u8],
    end: bool,
    attrs: Vec<(&'a [u8], &'a [u8])>,
    too_many_attrs: bool,
}

impl<'a> Tag<'a> {
    fn is(&self, lower: &[u8]) -> bool {
        self.name.eq_ignore_ascii_case(lower)
    }

    /// The first value of the attribute named `name` (in any case).
    fn attr(&self, name: &[u8]) -> Option<&'a [u8]> {
        self.attrs
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|&(_, v)| v)
    }
}

enum Parsed<'a> {
    Tag(Tag<'a>),
    /// The tag runs past the end of the data.
    Incomplete,
}

/// Parses the tag whose name starts at `pos`, just after "<" or "</", which
/// the caller has checked is a letter.  Returns the tag and the offset just
/// past it.  As in HTML, names run to a space, '/' or '>'.
fn parse_tag(data: &[u8], mut pos: usize, end: bool) -> (Parsed<'_>, usize) {
    let name_start = pos;
    pos = skip_while(data, pos, |b| !ends_tag_name(b));
    let mut tag = Tag {
        name: &data[name_start..pos],
        end,
        attrs: Vec::new(),
        too_many_attrs: false,
    };
    loop {
        pos = skip_while(data, pos, |b| is_html_space(b) || b == b'/');
        match data.get(pos) {
            None => return (Parsed::Incomplete, pos),
            Some(b'>') => return (Parsed::Tag(tag), pos + 1),
            Some(_) => {}
        }
        // The first byte is part of the name even if it is '='.
        let attr_start = pos;
        pos = skip_while(data, pos + 1, |b| !ends_tag_name(b) && b != b'=');
        let name = &data[attr_start..pos];
        pos = skip_while(data, pos, is_html_space);
        let mut value: &[u8] = &[];
        if data.get(pos) == Some(&b'=') {
            pos = skip_while(data, pos + 1, is_html_space);
            match data.get(pos) {
                None => return (Parsed::Incomplete, pos),
                Some(&quote) if quote == b'"' || quote == b'\'' => {
                    let Some(close) = find_byte(data, pos + 1, quote) else {
                        return (Parsed::Incomplete, pos);
                    };
                    value = &data[pos + 1..close];
                    pos = close + 1;
                }
                Some(_) => {
                    let value_start = pos;
                    pos = skip_while(data, pos, |b| !is_html_space(b) && b != b'>');
                    value = &data[value_start..pos];
                }
            }
        }
        if !tag.too_many_attrs && tag.attr(name).is_none() {
            if tag.attrs.len() == MAX_ATTRS {
                tag.too_many_attrs = true;
            } else {
                tag.attrs.push((name, value));
            }
        }
    }
}

/// The character a named reference URLs commonly contain stands for.
fn simple_ref(name: &[u8]) -> Option<u8> {
    match name {
        b"amp" | b"AMP" => Some(b'&'),
        b"quot" | b"QUOT" => Some(b'"'),
        b"apos" => Some(b'\''),
        b"lt" | b"LT" => Some(b'<'),
        b"gt" | b"GT" => Some(b'>'),
        _ => None,
    }
}

/// An attribute value as the document would see it, with its character
/// references decoded, or None if it has a named one other than those
/// `simple_ref` handles.
fn decode_refs(raw: &[u8]) -> Option<Cow<'_, [u8]>> {
    let Some(first) = find_byte(raw, 0, b'&') else {
        return Some(Cow::Borrowed(raw));
    };
    let mut out = Vec::with_capacity(raw.len());
    out.extend_from_slice(&raw[..first]);
    let mut pos = first;
    // The first iteration finds `first` again.
    while let Some(amp) = find_byte(raw, pos, b'&') {
        out.extend_from_slice(&raw[pos..amp]);
        pos = amp + 1;
        let rest = &raw[pos..];
        if rest.first() == Some(&b'#') {
            let hex = matches!(rest.get(1), Some(b'x' | b'X'));
            let digits_start = if hex { 2 } else { 1 };
            let digits = rest[digits_start.min(rest.len())..]
                .iter()
                .take_while(|b| {
                    if hex {
                        b.is_ascii_hexdigit()
                    } else {
                        b.is_ascii_digit()
                    }
                })
                .count();
            if digits == 0 {
                out.push(b'&');
                continue;
            }
            let text = std::str::from_utf8(&rest[digits_start..digits_start + digits]).ok()?;
            let value = u32::from_str_radix(text, if hex { 16 } else { 10 }).ok()?;
            // C1 controls are remapped by HTML; leave those to the document.
            let c = char::from_u32(value).filter(|&c| !matches!(c as u32, 0 | 0x80..=0x9F))?;
            out.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
            pos += digits_start + digits;
            if raw.get(pos) == Some(&b';') {
                pos += 1;
            }
            continue;
        }
        let name_len = rest
            .iter()
            .take_while(|b| b.is_ascii_alphanumeric())
            .count();
        if name_len == 0 {
            out.push(b'&');
            continue;
        }
        let name = &rest[..name_len];
        match rest.get(name_len) {
            Some(b';') => {
                out.push(simple_ref(name)?);
                pos += name_len + 1;
            }
            // Without ';', only a legacy reference is decoded, and in an
            // attribute not if '=' follows.
            next if next != Some(&b'=') && LEGACY_REFS.contains(&name) => {
                out.push(simple_ref(name)?);
                pos += name_len;
            }
            _ => out.push(b'&'),
        }
    }
    out.extend_from_slice(&raw[pos..]);
    Some(Cow::Owned(out))
}

fn trim_spaces(v: &[u8]) -> &[u8] {
    let start = v.iter().position(|&b| !is_html_space(b)).unwrap_or(v.len());
    let end = v
        .iter()
        .rposition(|&b| !is_html_space(b))
        .map_or(start, |i| i + 1);
    &v[start..end]
}

/// A decoded attribute value with surrounding space trimmed, for URLs and
/// lists.  Keywords such as crossorigin aren't trimmed by the document.
fn attr_value(raw: &[u8]) -> Option<Cow<'_, [u8]>> {
    Some(match decode_refs(raw)? {
        Cow::Borrowed(b) => Cow::Borrowed(trim_spaces(b)),
        Cow::Owned(mut v) => {
            let end = v.len() - v.iter().rev().take_while(|&&b| is_html_space(b)).count();
            v.truncate(end);
            let start = v.iter().take_while(|&&b| is_html_space(b)).count();
            v.drain(..start);
            Cow::Owned(v)
        }
    })
}

/// A URL for a hint, which has to be ASCII: the document resolves anything
/// else with its own encoding, which isn't known here.
fn url_value(raw: &[u8]) -> Option<Cow<'_, [u8]>> {
    // The document sees a NUL as U+FFFD.
    attr_value(raw).filter(|v| v.is_ascii() && !v.contains(&0))
}

fn referrer_policy_token(v: &[u8]) -> Option<&'static [u8]> {
    REFERRER_POLICIES
        .iter()
        .copied()
        .find(|p| v.eq_ignore_ascii_case(p))
}

/// The policy a `<meta name=referrer>` with this decoded, trimmed content
/// sets, if any, as Gecko maps it.
fn meta_referrer_policy(content: &[u8]) -> Option<&'static [u8]> {
    const LEGACY: [(&[u8], &[u8]); 4] = [
        (b"never", b"no-referrer"),
        (b"default", b"no-referrer-when-downgrade"),
        (b"always", b"unsafe-url"),
        (b"origin-when-crossorigin", b"origin-when-cross-origin"),
    ];
    LEGACY
        .iter()
        .find(|(legacy, _)| content.eq_ignore_ascii_case(legacy))
        .map(|&(_, policy)| policy)
        .or_else(|| referrer_policy_token(content))
}

fn starts_with_doctype(decl: &[u8]) -> bool {
    decl.get(..7)
        .is_some_and(|d| d.eq_ignore_ascii_case(b"doctype"))
}

/// Whether `decl`, the text of a `<!...>` declaration, is `DOCTYPE html`.
fn is_html_doctype(decl: &[u8]) -> bool {
    let mut words = decl.split(|&b| is_html_space(b)).filter(|w| !w.is_empty());
    words
        .next()
        .is_some_and(|w| w.eq_ignore_ascii_case(b"doctype"))
        && words
            .next()
            .is_some_and(|w| w.eq_ignore_ascii_case(b"html"))
        && words.next().is_none()
}

fn is_style(hint: &Hint) -> bool {
    hint.as_type.eq_ignore_ascii_case(b"style")
}

/// Builds a hint, or None if one of its attributes can't be decoded.  An
/// element with a charset is left to the document, whose load of it wouldn't
/// match a preload made without one.
fn hint<'a>(
    tag: &Tag<'a>,
    kind: HintKind,
    url: &'a [u8],
    as_type: Cow<'a, [u8]>,
) -> Option<Hint<'a>> {
    if tag
        .attr(b"charset")
        .is_some_and(|c| attr_value(c).is_none_or(|c| !c.is_empty()))
    {
        return None;
    }
    let keyword = |name: &[u8]| match tag.attr(name) {
        None => Some(None),
        Some(v) => decode_refs(v).map(Some),
    };
    Some(Hint {
        kind,
        href: url_value(url)?,
        as_type,
        srcset: None,
        cross_origin: keyword(b"crossorigin")?,
        referrer_policy: keyword(b"referrerpolicy")?,
        integrity: keyword(b"integrity")?,
        fetch_priority: keyword(b"fetchpriority")?,
        preload_type: None,
    })
}

fn link_hint<'a>(tag: &Tag<'a>) -> Option<Hint<'a>> {
    let rel = attr_value(tag.attr(b"rel")?)?;
    let href = tag.attr(b"href").filter(|h| !h.is_empty())?;
    let has_token = |t: &[u8]| {
        rel.split(|&b| is_html_space(b))
            .any(|tok| tok.eq_ignore_ascii_case(t))
    };
    if let Some(media) = tag.attr(b"media") {
        let media = attr_value(media)?;
        if !media.is_empty()
            && !media.eq_ignore_ascii_case(b"all")
            && !media.eq_ignore_ascii_case(b"screen")
        {
            return None;
        }
    }
    if has_token(b"preload") {
        let as_type = decode_refs(tag.attr(b"as")?)?;
        let mut h = hint(tag, HintKind::Preload, href, as_type)?;
        if let Some(srcset) = tag.attr(b"imagesrcset") {
            h.srcset = Some(url_value(srcset)?);
        }
        if let Some(ty) = tag.attr(b"type") {
            h.preload_type = Some(attr_value(ty)?);
        }
        return Some(h);
    }
    // A titled stylesheet can belong to an alternate set, and which set is
    // preferred can depend on a Default-Style header.
    if has_token(b"stylesheet")
        && !has_token(b"alternate")
        && tag.attr(b"disabled").is_none()
        && tag.attr(b"title").is_none_or(|t| trim_spaces(t).is_empty())
        && is_css_type(tag)
    {
        return hint(tag, HintKind::Stylesheet, href, Cow::Borrowed(b"style"));
    }
    None
}

/// Whether the document would load a `<link rel=stylesheet>` with this tag's
/// type attribute: absent, empty or text/css, ignoring parameters.
fn is_css_type(tag: &Tag) -> bool {
    let Some(ty) = tag.attr(b"type") else {
        return true;
    };
    decode_refs(ty).is_some_and(|ty| {
        let essence = trim_spaces(ty.split(|&b| b == b';').next().unwrap_or_default());
        essence.is_empty() || essence.eq_ignore_ascii_case(b"text/css")
    })
}

fn script_hint<'a>(tag: &Tag<'a>) -> Option<Hint<'a>> {
    let src = tag.attr(b"src").filter(|s| !s.is_empty())?;
    // Async and deferred scripts don't block rendering; module scripts are
    // fetched differently and are left to the document.  A script for an
    // event of an element (for= and event=) may not run at all.
    if [b"nomodule".as_slice(), b"async", b"defer"]
        .iter()
        .any(|a| tag.attr(a).is_some())
        || (tag.attr(b"for").is_some() && tag.attr(b"event").is_some())
    {
        return None;
    }
    let classic = match tag.attr(b"type") {
        Some(ty) => {
            let ty = attr_value(ty)?;
            ty.is_empty() || is_javascript_mime_type(&ty)
        }
        // Without a type, a language attribute names the script's language.
        None => match tag.attr(b"language") {
            None => true,
            Some(language) => {
                let language = decode_refs(language)?;
                language.is_empty() || is_javascript_mime_type(&[b"text/", &*language].concat())
            }
        },
    };
    if !classic {
        return None;
    }
    hint(tag, HintKind::Script, src, Cow::Borrowed(b"script"))
}

/// Whether `essence` is one of HTML's JavaScript MIME types, in any case.
fn is_javascript_mime_type(essence: &[u8]) -> bool {
    [
        b"application/ecmascript".as_slice(),
        b"application/javascript",
        b"application/x-ecmascript",
        b"application/x-javascript",
        b"text/ecmascript",
        b"text/javascript",
        b"text/javascript1.0",
        b"text/javascript1.1",
        b"text/javascript1.2",
        b"text/javascript1.3",
        b"text/javascript1.4",
        b"text/javascript1.5",
        b"text/jscript",
        b"text/livescript",
        b"text/x-ecmascript",
        b"text/x-javascript",
    ]
    .iter()
    .any(|t| essence.eq_ignore_ascii_case(t))
}

/// Start tags that can be in the head without ending it, other than `<base>`
/// and `<template>`, which the scan handles itself.  Anything else ends it.
fn is_head_content(tag: &Tag) -> bool {
    [
        b"html".as_slice(),
        b"head",
        b"meta",
        b"link",
        b"script",
        b"style",
        b"title",
        b"noscript",
        b"noframes",
        b"basefont",
        b"bgsound",
    ]
    .iter()
    .any(|n| tag.is(n))
}

/// How the tokenizer reads what follows a start tag.
enum Content {
    /// Markup.
    Markup,
    /// Text up to the element's end tag (RCDATA or RAWTEXT).
    Text,
    /// Script data, whose escapes can hide end tags.
    Script,
    /// Text to the end of the document.
    PlainText,
}

fn content(tag: &Tag) -> Content {
    if tag.is(b"script") {
        Content::Script
    } else if tag.is(b"plaintext") {
        Content::PlainText
    } else if [
        b"style".as_slice(),
        b"title",
        b"textarea",
        b"xmp",
        b"iframe",
        b"noembed",
        b"noframes",
        b"noscript",
    ]
    .iter()
    .any(|n| tag.is(n))
    {
        Content::Text
    } else {
        Content::Markup
    }
}

/// Parses the end tag whose "</" starts at `lt`.  Returns where it starts and
/// the offset just past it, or None if it runs past the data.
fn end_tag_at(data: &[u8], lt: usize) -> Option<(usize, usize)> {
    match parse_tag(data, lt + 2, true) {
        (Parsed::Tag(_), next) => Some((lt, next)),
        (Parsed::Incomplete, _) => None,
    }
}

/// Finds the end tag that ends the text content of the element named `name`,
/// from `pos`: as in HTML, "</" and the name, in any case, then a space, '/'
/// or '>'.  Returns where the end tag starts and the offset just past it, or
/// None if it isn't in the data.
fn find_end_tag(data: &[u8], mut pos: usize, name: &[u8]) -> Option<(usize, usize)> {
    loop {
        let lt = find(data, pos, b"</")?;
        let name_end = lt + 2 + name.len();
        if data.get(lt + 2..name_end)?.eq_ignore_ascii_case(name)
            && ends_tag_name(*data.get(name_end)?)
        {
            return end_tag_at(data, lt);
        }
        pos = lt + 2;
    }
}

/// The tokenizer's script data states.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ScriptState {
    Data,
    LessThan,
    EndTagOpen,
    EndTagName,
    EscapeStart,
    EscapeStartDash,
    Escaped,
    EscapedDash,
    EscapedDashDash,
    EscapedLessThan,
    EscapedEndTagOpen,
    EscapedEndTagName,
    DoubleEscapeStart,
    DoubleEscaped,
    DoubleEscapedDash,
    DoubleEscapedDashDash,
    DoubleEscapedLessThan,
    DoubleEscapeEnd,
}

/// Finds the end tag that ends a script's text, from `pos`, by running the
/// tokenizer's script data states.  Returns where the end tag starts and the
/// offset just past it, or None if it isn't in the data.
fn find_script_end(data: &[u8], pos: usize) -> Option<(usize, usize)> {
    use ScriptState::*;
    let mut state = Data;
    // The letters of a tag name being read, and where its "</" or "<" is.
    let mut buffer: Vec<u8> = Vec::new();
    let mut lt = 0;
    let mut i = pos;
    while i < data.len() {
        let b = data[i];
        let is_end = |b: u8| is_html_space(b) || b == b'/' || b == b'>';
        // States that reconsume `b` in another state set `state` and
        // `continue` without advancing.
        match state {
            Data => {
                if b == b'<' {
                    lt = i;
                    state = LessThan;
                }
            }
            LessThan => match b {
                b'/' => {
                    buffer.clear();
                    state = EndTagOpen;
                }
                b'!' => state = EscapeStart,
                _ => {
                    state = Data;
                    continue;
                }
            },
            EndTagOpen | EscapedEndTagOpen => {
                let next = if state == EndTagOpen {
                    EndTagName
                } else {
                    EscapedEndTagName
                };
                state = if b.is_ascii_alphabetic() {
                    next
                } else if state == EndTagOpen {
                    Data
                } else {
                    Escaped
                };
                continue;
            }
            EndTagName | EscapedEndTagName => {
                if is_end(b) && buffer.eq_ignore_ascii_case(b"script") {
                    return end_tag_at(data, lt);
                }
                if b.is_ascii_alphabetic() {
                    buffer.push(b);
                } else {
                    state = if state == EndTagName { Data } else { Escaped };
                    continue;
                }
            }
            EscapeStart => {
                if b == b'-' {
                    state = EscapeStartDash;
                } else {
                    state = Data;
                    continue;
                }
            }
            EscapeStartDash => {
                if b == b'-' {
                    state = EscapedDashDash;
                } else {
                    state = Data;
                    continue;
                }
            }
            Escaped | EscapedDash | EscapedDashDash => match b {
                b'-' => {
                    state = if state == Escaped {
                        EscapedDash
                    } else {
                        EscapedDashDash
                    };
                }
                b'<' => {
                    lt = i;
                    state = EscapedLessThan;
                }
                b'>' if state == EscapedDashDash => state = Data,
                _ => state = Escaped,
            },
            EscapedLessThan => {
                if b == b'/' {
                    buffer.clear();
                    state = EscapedEndTagOpen;
                } else if b.is_ascii_alphabetic() {
                    buffer.clear();
                    state = DoubleEscapeStart;
                    continue;
                } else {
                    state = Escaped;
                    continue;
                }
            }
            DoubleEscapeStart | DoubleEscapeEnd => {
                let (inner, outer) = if state == DoubleEscapeStart {
                    (DoubleEscaped, Escaped)
                } else {
                    (Escaped, DoubleEscaped)
                };
                if is_end(b) {
                    state = if buffer.eq_ignore_ascii_case(b"script") {
                        inner
                    } else {
                        outer
                    };
                } else if b.is_ascii_alphabetic() {
                    buffer.push(b);
                } else {
                    state = outer;
                    continue;
                }
            }
            DoubleEscaped | DoubleEscapedDash | DoubleEscapedDashDash => match b {
                b'-' => {
                    state = if state == DoubleEscaped {
                        DoubleEscapedDash
                    } else {
                        DoubleEscapedDashDash
                    };
                }
                b'<' => state = DoubleEscapedLessThan,
                b'>' if state == DoubleEscapedDashDash => state = Data,
                _ => state = DoubleEscaped,
            },
            DoubleEscapedLessThan => {
                if b == b'/' {
                    buffer.clear();
                    state = DoubleEscapeEnd;
                } else {
                    state = DoubleEscaped;
                    continue;
                }
            }
        }
        i += 1;
    }
    None
}

/// Returns the offset just past the comment whose "<!--" ends at `pos`, or
/// None if it doesn't end in the data.  As in HTML, "<!-->", "<!--->" and
/// "--!>" end a comment too.
fn skip_comment(data: &[u8], pos: usize) -> Option<usize> {
    let rest = data.get(pos..)?;
    if rest.starts_with(b">") {
        return Some(pos + 1);
    }
    if rest.starts_with(b"->") {
        return Some(pos + 2);
    }
    let mut from = pos;
    loop {
        let dashes = find(data, from, b"--")?;
        match data.get(dashes + 2)? {
            b'>' => return Some(dashes + 3),
            b'!' if data.get(dashes + 3) == Some(&b'>') => return Some(dashes + 4),
            _ => from = dashes + 1,
        }
    }
}

/// Appends up to `max_hints` (and at most `MAX_HINTS`) hints found in the
/// head of `input` to `hints`, in document order.  Returns false if more of
/// the document could still add hints or decide its encoding, i.e. the scan
/// ran out of data before `MAX_SCAN_BYTES`.
///
/// `transport_charset` is the charset the response gave, if any.  The scan
/// reads the document as ASCII, so hints are only kept if the document's
/// encoding, found as the HTML parser would, is ASCII-compatible; or if it
/// isn't known, the start of the document can't make it anything else.
pub fn scan_document<'a>(
    input: &'a [u8],
    max_hints: usize,
    transport_charset: Option<&[u8]>,
    hints: &mut Vec<Hint<'a>>,
) -> bool {
    let (bom, bom_len) = Encoding::for_bom(input).map_or((None, 0), |(e, len)| (Some(e), len));
    let certain = bom
        .or_else(|| transport_charset.and_then(Encoding::for_label))
        .or_else(|| utf16_xml_declaration(input));
    if certain.is_some_and(|e| !e.is_ascii_compatible()) {
        return true;
    }
    let start_len = hints.len();
    let data = &input[bom_len..];
    let scan = scan_head(data, max_hints, hints, certain.is_none());
    let keep = certain.is_some()
        || match scan.meta {
            MetaCharset::Found(e) => e.is_ascii_compatible(),
            MetaCharset::NotFound => xmldecl::parse(&data[..data.len().min(scan.sniffing_limit)])
                .is_none_or(|e| e.is_ascii_compatible()),
            MetaCharset::Searching | MetaCharset::Unknown => false,
        };
    if !keep {
        hints.truncate(start_len);
    }
    scan.done
}

/// `scan_document` for a UTF-8 document.
#[cfg(test)]
pub fn scan<'a>(input: &'a [u8], max_hints: usize, hints: &mut Vec<Hint<'a>>) -> bool {
    scan_document(input, max_hints, Some(b"utf-8"), hints)
}

/// The encoding HTML gives a document that starts with "<?x" in UTF-16.
fn utf16_xml_declaration(input: &[u8]) -> Option<&'static Encoding> {
    if input.starts_with(b"<\0?\0x\0") {
        Some(encoding_rs::UTF_16LE)
    } else if input.starts_with(b"\0<\0?\0x") {
        Some(encoding_rs::UTF_16BE)
    } else {
        None
    }
}

/// What the scan found out about a `<meta>` encoding declaration.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MetaCharset {
    /// The part of the document the HTML parser looks in hasn't all been
    /// scanned.
    Searching,
    Found(&'static Encoding),
    NotFound,
    /// The parser could find one that the scan can't see.
    Unknown,
}

/// The encoding a `<meta>` declares, as the HTML parser reads it, or None if
/// it doesn't declare one.
fn meta_charset(tag: &Tag) -> Option<MetaCharset> {
    let found = |label: &[u8]| {
        Encoding::for_label(label).map(|e| {
            MetaCharset::Found(
                if e == encoding_rs::UTF_16BE || e == encoding_rs::UTF_16LE {
                    encoding_rs::UTF_8
                } else if e == encoding_rs::X_USER_DEFINED {
                    encoding_rs::WINDOWS_1252
                } else {
                    e
                },
            )
        })
    };
    if let Some(charset) = tag.attr(b"charset") {
        return match decode_refs(charset) {
            Some(label) => found(&label),
            None => Some(MetaCharset::Unknown),
        };
    }
    match decode_refs(tag.attr(b"http-equiv")?) {
        None => return Some(MetaCharset::Unknown),
        Some(equiv) if !equiv.eq_ignore_ascii_case(b"content-type") => return None,
        Some(_) => {}
    }
    let Some(content) = decode_refs(tag.attr(b"content")?) else {
        return Some(MetaCharset::Unknown);
    };
    match content_type_charset(&content) {
        Ok(label) => found(label?),
        Err(()) => Some(MetaCharset::Unknown),
    }
}

/// The charset parameter of a Content-Type value, as Gecko extracts it, or
/// Err if Gecko might extract a different one.
fn content_type_charset(content: &[u8]) -> Result<Option<&[u8]>, ()> {
    const WORD: &[u8] = b"charset";
    let lower = content.to_ascii_lowercase();
    let Some(at) = find(&lower, 0, WORD) else {
        return Ok(None);
    };
    // Gecko's matcher drops the byte that ends a partial match, so for it
    // "ccharset" or "chcharset" doesn't match.
    if (1..WORD.len()).any(|k| at >= k && lower[at - k..at] == WORD[..k]) {
        return Err(());
    }
    // Unlike HTML's algorithm, Gecko doesn't look further if no '=' follows.
    let pos = skip_while(content, at + WORD.len(), is_html_space);
    if content.get(pos) != Some(&b'=') {
        return Ok(None);
    }
    let pos = skip_while(content, pos + 1, is_html_space);
    Ok(match content.get(pos) {
        None => None,
        Some(&q @ (b'"' | b'\'')) => {
            find_byte(content, pos + 1, q).map(|end| &content[pos + 1..end])
        }
        Some(_) => {
            let end = skip_while(content, pos, |b| !is_html_space(b) && b != b';');
            Some(&content[pos..end])
        }
    })
}

/// How much of the start of a document HTML always looks in for a `<meta>`
/// charset.
const PRESCAN_BYTES: usize = 1024;

struct HeadScan {
    done: bool,
    meta: MetaCharset,
    /// How much of the document the HTML parser looks at to find its
    /// encoding.
    sniffing_limit: usize,
}

/// Collects hints until the end of the head or anything else that stops the
/// scan.  With `find_meta`, also looks for a `<meta>` charset where the HTML
/// parser would: in the first `PRESCAN_BYTES`, and after them until the end
/// of the head or a `<template>`.  Without a tree builder, `<svg>` and
/// `<math>` there make it give up.
fn scan_head<'a>(
    input: &'a [u8],
    max_hints: usize,
    hints: &mut Vec<Hint<'a>>,
    find_meta: bool,
) -> HeadScan {
    let max_hints = max_hints.min(MAX_HINTS);
    let at_limit = input.len() >= MAX_SCAN_BYTES;
    let data = &input[..input.len().min(MAX_SCAN_BYTES)];
    let start_len = hints.len();
    let mut meta = if find_meta {
        MetaCharset::Searching
    } else {
        MetaCharset::NotFound
    };
    let mut collecting = true;
    // Whether the head has ended, which ends the search for a <meta> after
    // the first PRESCAN_BYTES.  Links and scripts after text that ends it
    // still load, so text doesn't end the scan.
    let mut head_ended = false;
    let mut template = false;
    let mut meta_referrer: Option<&'static [u8]> = None;
    // Stylesheets are preloaded for no-quirks documents only: the element's
    // load wouldn't use a preload parsed in a different compatibility mode,
    // and only the HTML doctype gives no-quirks mode without a lookup table.
    // As in HTML, it has to be the first doctype, before any text or tag.
    let mut no_quirks: Option<bool> = None;
    let mut pos = 0;
    let out_of_data = |meta| HeadScan {
        done: at_limit,
        meta,
        sniffing_limit: MAX_SCAN_BYTES,
    };
    loop {
        if hints.len() - start_len >= max_hints {
            collecting = false;
        }
        let next = find_byte(data, pos, b'<');
        let markup = next.unwrap_or(data.len());
        if data[pos..markup].iter().any(|&b| !is_html_space(b)) {
            no_quirks.get_or_insert(false);
            head_ended = true;
        }
        let searching =
            meta == MetaCharset::Searching && (markup < PRESCAN_BYTES || !(head_ended || template));
        if !collecting && !searching {
            if meta == MetaCharset::Searching {
                meta = MetaCharset::NotFound;
            }
            return HeadScan {
                done: true,
                meta,
                sniffing_limit: pos.max(PRESCAN_BYTES),
            };
        }
        let Some(lt) = next else {
            return out_of_data(meta);
        };
        pos = lt + 1;
        if data[pos..].starts_with(b"!--") {
            let Some(next) = skip_comment(data, pos + 3) else {
                return out_of_data(meta);
            };
            pos = next;
            continue;
        }
        let end = data.get(pos) == Some(&b'/');
        let name_pos = pos + usize::from(end);
        match data.get(name_pos) {
            None => return out_of_data(meta),
            Some(b) if b.is_ascii_alphabetic() => {}
            // "</>" is dropped.
            Some(b'>') if end => {
                pos = name_pos + 1;
                continue;
            }
            // "<!", "<?" and "</" without a name start a bogus comment, which
            // ends at the next '>'.
            Some(_) if end || matches!(data[pos], b'!' | b'?') => {
                let Some(gt) = find_byte(data, pos, b'>') else {
                    return out_of_data(meta);
                };
                let decl = &data[pos + 1..gt];
                if !end && data[pos] == b'!' && no_quirks.is_none() && starts_with_doctype(decl) {
                    no_quirks = Some(is_html_doctype(decl));
                }
                pos = gt + 1;
                continue;
            }
            // Any other '<' is text.
            Some(_) => {
                no_quirks.get_or_insert(false);
                head_ended = true;
                continue;
            }
        }
        let tag = match parse_tag(data, name_pos, end) {
            (Parsed::Incomplete, _) => return out_of_data(meta),
            (Parsed::Tag(tag), next) => {
                pos = next;
                tag
            }
        };
        no_quirks.get_or_insert(false);
        let searching =
            meta == MetaCharset::Searching && (lt < PRESCAN_BYTES || !(head_ended || template));
        if tag.too_many_attrs {
            collecting = false;
            if searching && tag.is(b"meta") {
                meta = MetaCharset::Unknown;
            }
        }
        if tag.end {
            // These end the head, explicitly or not.
            if [b"head".as_slice(), b"body", b"html", b"br"]
                .iter()
                .any(|n| tag.is(n))
            {
                head_ended = true;
                collecting = false;
            }
            continue;
        }
        if tag.is(b"svg") || tag.is(b"math") {
            if searching {
                meta = MetaCharset::Unknown;
            }
            return HeadScan {
                done: true,
                meta,
                sniffing_limit: pos.max(PRESCAN_BYTES),
            };
        }
        if tag.is(b"meta") {
            if searching {
                if let Some(found) = meta_charset(&tag) {
                    meta = found;
                }
            }
            if collecting {
                // Past a CSP, later links could be allowed differently.  A
                // value that can't be decoded could be anything, so it stops
                // the scan.
                let is = |name: &[u8], value: &[u8]| {
                    tag.attr(name)
                        .map(|v| decode_refs(v).map(|v| v.eq_ignore_ascii_case(value)))
                };
                match is(b"http-equiv", b"content-security-policy") {
                    Some(Some(false)) | None => {}
                    _ => collecting = false,
                }
                match is(b"name", b"referrer") {
                    Some(Some(false)) | None => {}
                    Some(None) => collecting = false,
                    Some(Some(true)) => match tag.attr(b"content").map(attr_value) {
                        Some(None) => collecting = false,
                        Some(Some(content)) => {
                            if let Some(policy) = meta_referrer_policy(&content) {
                                meta_referrer = Some(policy);
                            }
                        }
                        None => {}
                    },
                }
            }
            continue;
        }
        if tag.is(b"template") {
            // Its content is parsed differently.
            template = true;
            collecting = false;
        } else if tag.is(b"base") {
            // It would change how later links are resolved.
            collecting = false;
        } else if !is_head_content(&tag) {
            head_ended = true;
            collecting = false;
        } else if collecting {
            let found = if tag.is(b"link") {
                link_hint(&tag)
            } else if tag.is(b"script") {
                script_hint(&tag)
            } else {
                None
            };
            if let Some(mut hint) = found.filter(|h| no_quirks == Some(true) || !is_style(h)) {
                // Only a valid token, or the meta's policy, so the parent can't
                // read anything else differently from the document.
                hint.referrer_policy = hint
                    .referrer_policy
                    .as_deref()
                    .and_then(referrer_policy_token)
                    .or(meta_referrer)
                    .map(Cow::Borrowed);
                hints.push(hint);
            }
        }
        if !collecting && meta != MetaCharset::Searching {
            continue;
        }
        let skipped = match content(&tag) {
            Content::Markup => continue,
            Content::Text => find_end_tag(data, pos, tag.name),
            Content::Script => find_script_end(data, pos),
            Content::PlainText => {
                if meta == MetaCharset::Searching {
                    meta = MetaCharset::NotFound;
                }
                return HeadScan {
                    done: true,
                    meta,
                    sniffing_limit: PRESCAN_BYTES,
                };
            }
        };
        let Some((_, next)) = skipped else {
            return out_of_data(meta);
        };
        pos = next;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(data: &[u8]) -> (bool, Vec<Hint<'_>>) {
        let mut hints = Vec::new();
        let done = scan(data, MAX_HINTS, &mut hints);
        (done, hints)
    }

    fn hrefs(hints: &[Hint]) -> Vec<String> {
        hints
            .iter()
            .map(|h| String::from_utf8_lossy(&h.href).into_owned())
            .collect()
    }

    #[test]
    fn basic() {
        let (done, hints) = run(b"<!DOCTYPE html><html><head><meta charset=utf-8>\
              <LINK REL=StyleSheet HREF=\"/a.css\">\
              <script src='/b.js?x=1&amp;y=2' crossorigin=anonymous></script>\
              <link rel=preload as=font href=/c.woff2 crossorigin>\
              <link rel=preload as=image href=/d.png imagesrcset=\"/d2.png 2x\">\
              </head><link rel=stylesheet href=/late.css>");
        assert!(done);
        assert_eq!(
            hrefs(&hints),
            ["/a.css", "/b.js?x=1&y=2", "/c.woff2", "/d.png"]
        );
        assert_eq!(hints[0].kind, HintKind::Stylesheet);
        assert_eq!(&*hints[0].as_type, b"style");
        assert_eq!(hints[0].cross_origin, None);
        assert_eq!(hints[1].kind, HintKind::Script);
        assert_eq!(hints[1].cross_origin.as_deref(), Some(&b"anonymous"[..]));
        assert_eq!(hints[2].cross_origin.as_deref(), Some(&b""[..]));
        assert_eq!(&*hints[2].as_type, b"font");
        assert_eq!(hints[3].srcset.as_deref(), Some(&b"/d2.png 2x"[..]));
    }

    #[test]
    fn skipped() {
        let (done, hints) = run(b"<!DOCTYPE html><head>\
              <link rel='alternate stylesheet' href=/alt.css>\
              <link rel=stylesheet href=/disabled.css disabled>\
              <link rel=stylesheet media=print href=/print.css>\
              <link rel=preload href=/noas.js>\
              <link rel=modulepreload href=/m.js>\
              <script type=module src=/module.js></script>\
              <script nomodule src=/nomodule.js></script>\
              <script defer src=/defer.js></script>\
              <script async src=/async.js></script>\
              <!-- <link rel=stylesheet href=/comment.css> -->\
              <noscript><link rel=stylesheet href=/noscript.css></noscript>\
              <SCRIPT>document.write('<link rel=stylesheet href=/inline.css>')</script>\
              <Title><script src=/title.js></script></TITLE>\
              <link rel=stylesheet media=screen href=/screen.css><body>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/screen.css"]);
    }

    #[test]
    fn stops_at_base_and_csp() {
        let (done, hints) =
            run(b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css><base href=/x/><link rel=stylesheet href=/b.css>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
        let (done, hints) = run(b"<!DOCTYPE html><head><script src=/a.js></script>\
              <meta http-equiv=Content-Security-Policy content=\"script-src 'none'\">\
              <script src=/b.js></script>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.js"]);
    }

    #[test]
    fn incomplete() {
        let (done, hints) =
            run(b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css><link rel=st");
        assert!(!done);
        assert_eq!(hints.len(), 1);
        assert!(!run(b"<!DOCTYPE html><head><script>var s = '<link rel=stylesheet href=/x>'").0);
        assert!(!run(b"<!DOCTYPE html><head><!-- <link rel=stylesheet href=/x.css>").0);
        assert!(!run(b"<!DOCTYPE html><head><link rel=stylesheet href=\"/a.css").0);
    }

    #[test]
    fn limits() {
        let mut data = b"<!DOCTYPE html><head>".to_vec();
        for i in 0..20 {
            data.extend_from_slice(format!("<link rel=stylesheet href=/{i}.css>").as_bytes());
        }
        assert_eq!(run(&data).1.len(), MAX_HINTS);
        let mut hints = Vec::new();
        assert!(scan(&data, 3, &mut hints));
        assert_eq!(hints.len(), 3);

        let mut data = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css>".to_vec();
        while data.len() < MAX_SCAN_BYTES {
            data.extend_from_slice(b"<meta name=x content=y>");
        }
        data.extend_from_slice(b"<link rel=stylesheet href=/b.css>");
        let (done, hints) = run(&data);
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn utf16_is_left_alone() {
        assert_eq!(run(b"\xFF\xFE<\0h\0e\0a\0d\0>\0"), (true, vec![]));
    }

    #[test]
    fn hostile_input() {
        // Many attributes: a tag with more than MAX_ATTRS stops the scan, so
        // rel and href past them aren't searched quadratically.
        let mut data = b"<!DOCTYPE html><head><link".to_vec();
        for i in 0..10_000 {
            data.extend_from_slice(format!(" a{i}=x").as_bytes());
        }
        data.extend_from_slice(b" rel=stylesheet href=/a.css><body>");
        let (done, hints) = run(&data);
        assert!(done);
        assert!(hints.is_empty());

        // Arbitrary bytes, NULs and unbalanced quotes must not panic.
        for input in [
            &b"<<<<</</</<!<?<!--"[..],
            b"<link rel=\"x href='y>",
            b"<\0link\0rel=stylesheet href=/a.css>",
            b"<link rel=stylesheet href=\xff\xfe\x80>",
            b"<script src=/a.js></scri",
            b"<!DOCTYPE html><head></>< /><-><a =b =c>",
        ] {
            run(input);
        }
    }

    #[test]
    fn raw_text_elements() {
        let (done, hints) = run(b"<!DOCTYPE html><head>\
              <noframes><link rel=stylesheet href=/noframes.css></noframes>\
              <noscript><link rel=stylesheet href=/noscript.css></noscript>\
              <title><link rel=stylesheet href=/title.css></title>\
              <style><link rel=stylesheet href=/style.css></style>\
              <link rel=stylesheet href=/a.css><body>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn end_tags() {
        // Only an end tag with exactly the element's name ends its content.
        let (done, hints) = run(
            b"<!DOCTYPE html><head><script>a = '</scriptx><link rel=stylesheet href=/in.css>';\
              </SCRIPT ><style></style/><link rel=stylesheet href=/a.css>\
              <title></title\n><link rel=stylesheet href=/b.css><body>",
        );
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css", "/b.css"]);
    }

    #[test]
    fn stylesheet_type() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=stylesheet type=text/css href=/a.css>\
              <link rel=stylesheet type='TEXT/CSS; charset=utf-8' href=/b.css>\
              <link rel=stylesheet type='' href=/c.css>\
              <link rel=stylesheet type=text/plain href=/plain.css>\
              <link rel=stylesheet type=text/less href=/less.css><body>");
        assert_eq!(hrefs(&hints), ["/a.css", "/b.css", "/c.css"]);
    }

    #[test]
    fn script_type() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <script type=TEXT/JAVASCRIPT src=/a.js></script>\
              <script type='' src=/b.js></script>\
              <script type=application/javascript src=/c.js></script>\
              <script type='text/javascript;charset=utf-8' src=/params.js></script>\
              <script type=application/json src=/json.js></script>\
              <script type=importmap src=/map.js></script>\
              <script src=''></script><body>");
        assert_eq!(hrefs(&hints), ["/a.js", "/b.js", "/c.js"]);
    }

    #[test]
    fn rel_tokens() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=\"icon\tstylesheet\" href=/a.css>\
              <link rel=\"stylesheet\nalternate\" href=/alt.css>\
              <link rel=\" PRELOAD \" as=script href=/b.js>\
              <link rel=prefetch href=/prefetch.js>\
              <link rel=stylesheets href=/typo.css>\
              <link rel=preconnect href=https://example.com><body>");
        assert_eq!(hrefs(&hints), ["/a.css", "/b.js"]);
        assert_eq!(hints[1].kind, HintKind::Preload);
    }

    #[test]
    fn media() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=stylesheet media=ALL href=/a.css>\
              <link rel=stylesheet media=' screen ' href=/b.css>\
              <link rel=stylesheet media='' href=/c.css>\
              <link rel=stylesheet media='screen and (max-width: 1px)' href=/query.css>\
              <link rel=preload as=image media=print href=/print.png><body>");
        assert_eq!(hrefs(&hints), ["/a.css", "/b.css", "/c.css"]);
    }

    #[test]
    fn attributes() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link href=/a.css rel=stylesheet href=/second.css rel=preload>\
              <link rel=stylesheet href = \"/b.css\" referrerpolicy=no-referrer \
               integrity=sha384-x fetchpriority=LOW crossorigin=use-credentials />\
              <link/rel=stylesheet /href=/c.css>\
              <link rel=stylesheet href=><link rel=stylesheet><link href=/norel.css>\
              <link rel=preload as=image href=/i.png imagesrcset='/i2.png 2x' imagesizes=50vw>\
              <body>");
        assert_eq!(hrefs(&hints), ["/a.css", "/b.css", "/c.css", "/i.png"]);
        let b = &hints[1];
        assert_eq!(b.referrer_policy.as_deref(), Some(&b"no-referrer"[..]));
        assert_eq!(b.integrity.as_deref(), Some(&b"sha384-x"[..]));
        assert_eq!(b.fetch_priority.as_deref(), Some(&b"LOW"[..]));
        assert_eq!(b.cross_origin.as_deref(), Some(&b"use-credentials"[..]));
        assert_eq!(hints[0].referrer_policy, None);
        assert_eq!(hints[0].srcset, None);
        assert_eq!(hints[3].srcset.as_deref(), Some(&b"/i2.png 2x"[..]));
    }

    #[test]
    fn markup_declarations() {
        let (done, hints) = run(b"\xEF\xBB\xBF<?xml version='1.0'?><!DOCTYPE html>\
              <!-- a -- b --><!---->\
              <html lang=en><head><link rel=stylesheet href=/a.css></head>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn not_a_tag() {
        let (done, hints) = run(
            b"<!DOCTYPE html><head>< link rel=stylesheet href=/space.css>\
              <3 <= 4 <link rel=stylesheet href=/a.css></head>",
        );
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn max_hints_counts_only_new() {
        let data =
            b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css><link rel=stylesheet href=/b.css><body>";
        let mut hints = Vec::new();
        assert!(scan(data, 1, &mut hints));
        assert!(scan(data, 1, &mut hints));
        assert_eq!(hrefs(&hints), ["/a.css", "/a.css"]);
        let mut hints = Vec::new();
        assert!(scan(data, 0, &mut hints));
        assert!(hints.is_empty());
    }

    #[test]
    fn exactly_at_scan_limit() {
        let mut data = b"<!DOCTYPE html><head>".to_vec();
        data.resize(MAX_SCAN_BYTES - 1, b' ');
        assert!(!run(&data).0);
        data.push(b' ');
        assert!(run(&data).0);
        let mut longer = data.clone();
        longer.extend_from_slice(b"<link rel=stylesheet href=/past.css>");
        assert_eq!(run(&longer), (true, vec![]));
    }

    #[test]
    fn attr_value_decoding() {
        assert_eq!(
            &*attr_value(b"  /a?b=1&amp;c=2&amp;amp;\n").unwrap(),
            b"/a?b=1&c=2&amp;"
        );
        assert_eq!(&*attr_value(b" \t ").unwrap(), b"");
    }

    #[test]
    fn stops_at_other_elements() {
        // Elements that aren't head content end the head, and some change how
        // what follows them is parsed.
        for element in [
            &b"svg"[..],
            b"math",
            b"template",
            b"xmp",
            b"iframe",
            b"noembed",
            b"textarea",
            b"plaintext",
            b"select",
            b"div",
            b"base",
            b"body",
        ] {
            let mut data = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css><".to_vec();
            data.extend_from_slice(element);
            data.extend_from_slice(b"><link rel=stylesheet href=/b.css>");
            let (done, hints) = run(&data);
            assert!(done);
            assert_eq!(
                hrefs(&hints),
                ["/a.css"],
                "{}",
                String::from_utf8_lossy(element)
            );
        }
        for end in [&b"</head>"[..], b"</body>", b"</html>", b"</br>"] {
            let mut data = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css>".to_vec();
            data.extend_from_slice(end);
            data.extend_from_slice(b"<link rel=stylesheet href=/b.css>");
            assert_eq!(hrefs(&run(&data).1), ["/a.css"]);
        }
        let (_, hints) = run(b"<!DOCTYPE html><head></title></p><link rel=stylesheet href=/a.css>");
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn comments() {
        // "<!-->", "<!--->" and "--!>" end a comment in HTML.
        for comment in [
            &b"<!-->"[..],
            b"<!--->",
            b"<!-- x --!>",
            b"<!-- -- -->",
            b"<!---->",
        ] {
            let mut data = b"<!DOCTYPE html><head>".to_vec();
            data.extend_from_slice(comment);
            data.extend_from_slice(
                b"<script>--><link rel=stylesheet href=/in-script.css></script>\
                  <link rel=stylesheet href=/a.css><body>",
            );
            let (done, hints) = run(&data);
            assert!(done);
            assert_eq!(
                hrefs(&hints),
                ["/a.css"],
                "{}",
                String::from_utf8_lossy(comment)
            );
        }
    }

    #[test]
    fn bogus_comments() {
        let (done, hints) = run(
            b"<!DOCTYPE html><head></ <link rel=stylesheet href=/bogus.css>\
              </3 <link rel=stylesheet href=/bogus2.css>\
              <? <link rel=stylesheet href=/bogus3.css>\
              <! <link rel=stylesheet href=/bogus4.css>\
              </><link rel=stylesheet href=/a.css><body>",
        );
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn script_escapes() {
        // In escaped script text, "<script" double-escapes it, so that the
        // next "</script>" doesn't end the script.
        let (done, hints) = run(b"<!DOCTYPE html><head><script><!--\n\
              document.write(\"<script src='a.js'></script>\");\n//--></script>\
              <link rel=stylesheet href=/after.css><body>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/after.css"]);
        let (done, hints) = run(
            b"<!DOCTYPE html><head><script><!-- document.write(\"<script>\");\
              </script><link rel=stylesheet href=/in-script.css></script>\
              <link rel=stylesheet href=/after.css><body>",
        );
        assert!(done);
        assert_eq!(hrefs(&hints), ["/after.css"]);
        // "<!--" alone doesn't.
        let (_, hints) = run(
            b"<!DOCTYPE html><head><script><!-- a(); --></script><link rel=stylesheet href=/a.css>",
        );
        assert_eq!(hrefs(&hints), ["/a.css"]);
        // A script that doesn't end in the data ends the scan.
        let (done, hints) = run(b"<!DOCTYPE html><head><script><!--<script></script>\
              <link rel=stylesheet href=/in-script.css>");
        assert!(!done);
        assert!(hints.is_empty());
    }

    #[test]
    fn tag_names() {
        // Names run to a space, '/' or '>': "</title.x>" doesn't end a title,
        // and "<link.x>" isn't a link but an unknown element, which ends the
        // head.
        let (done, hints) = run(
            b"<!DOCTYPE html><head><title></title.x><link rel=stylesheet href=/in-title.css></title>\
              <link rel=stylesheet href=/a.css><link.x rel=stylesheet href=/dot.css>\
              <link rel=stylesheet href=/b.css>",
        );
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn many_attributes() {
        // A tag with attributes past the cap stops the scan, since one of them
        // could change what it does.
        let mut data = b"<!DOCTYPE html><head><script src=/a.js".to_vec();
        for i in 0..MAX_ATTRS {
            data.extend_from_slice(format!(" a{i}").as_bytes());
        }
        data.extend_from_slice(b" type=module></script><link rel=stylesheet href=/b.css>");
        assert_eq!(run(&data), (true, vec![]));
        // Duplicates don't count against it.
        let mut data = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css".to_vec();
        for _ in 0..MAX_ATTRS * 2 {
            data.extend_from_slice(b" rel=x");
        }
        data.extend_from_slice(b"><body>");
        assert_eq!(hrefs(&run(&data).1), ["/a.css"]);
    }

    #[test]
    fn character_references() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=stylesheet href='/a.css?x=1&#038;y=2&#x26;z=3&amp;w=4'>\
              <link rel=stylesheet href='/b.css?x=1&y=2&lang=en'>\
              <link rel=stylesheet href='/c.css?x&copy;'>\
              <link rel=stylesheet href='/d.css?x=1&copy'>\
              <link rel=stylesheet href='/h.css?x=1&nocache&lt'>\
              <link rel=stylesheet href='/e.css?x=&#128;'>\
              <link rel=stylesheet href='/f.css?&#;&#x;'>\
              <link rel=stylesheet href=/g.css crossorigin='&quot;'>\
              <body>");
        assert_eq!(
            hrefs(&hints),
            [
                "/a.css?x=1&y=2&z=3&w=4",
                "/b.css?x=1&y=2&lang=en",
                "/h.css?x=1&nocache<",
                "/f.css?&#;&#x;",
                "/g.css"
            ]
        );
        assert_eq!(hints[4].cross_origin.as_deref(), Some(&b"\""[..]));
    }

    #[test]
    fn non_ascii_urls() {
        let (_, hints) = run(
            "<!DOCTYPE html><head><link rel=stylesheet href=/caf\u{e9}.css>\
              <link rel=stylesheet href=/caf&#233;.css>\
              <link rel=preload as=image href=/a.png imagesrcset='/\u{e9}.png 2x'>\
              <link rel=stylesheet href=/a.css><body>"
                .as_bytes(),
        );
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn keywords_are_not_trimmed() {
        let (_, hints) = run(
            b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css crossorigin=' use-credentials'\
              fetchpriority='high ' referrerpolicy=' origin'><body>",
        );
        assert_eq!(
            hints[0].cross_origin.as_deref(),
            Some(&b" use-credentials"[..])
        );
        assert_eq!(hints[0].fetch_priority.as_deref(), Some(&b"high "[..]));
        // An invalid referrerpolicy is dropped, so the document's applies.
        assert_eq!(hints[0].referrer_policy, None);
    }

    #[test]
    fn meta_referrer() {
        let (_, hints) = run(
            b"<!DOCTYPE html><head><link rel=stylesheet href=/before.css>\
              <meta name=Referrer content=NO-REFERRER>\
              <link rel=stylesheet href=/a.css>\
              <link rel=stylesheet href=/b.css referrerpolicy=origin>\
              <link rel=stylesheet href=/c.css referrerpolicy=bogus>\
              <meta name=referrer content=bogus>\
              <script src=/d.js></script>\
              <meta name=referrer content=never>\
              <link rel=stylesheet href=/e.css>\
              <meta name=referrer content=always>\
              <link rel=preload as=font href=/f.woff2>\
              <body>",
        );
        let policies: Vec<_> = hints
            .iter()
            .map(|h| {
                h.referrer_policy
                    .as_deref()
                    .map(|p| String::from_utf8_lossy(p).into_owned())
            })
            .collect();
        assert_eq!(
            policies,
            [
                None,
                Some("no-referrer".into()),
                Some("origin".into()),
                Some("no-referrer".into()),
                Some("no-referrer".into()),
                Some("no-referrer".into()),
                Some("unsafe-url".into()),
            ]
        );
    }

    #[test]
    fn script_language_and_event() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <script language=vbscript src=/vb.js></script>\
              <script language=JavaScript src=/a.js></script>\
              <script type='' language=vbscript src=/b.js></script>\
              <script for=window event=onload src=/event.js></script>\
              <script for=window src=/c.js></script><body>");
        assert_eq!(hrefs(&hints), ["/a.js", "/b.js", "/c.js"]);
    }

    #[test]
    fn preload_type() {
        let (_, hints) = run(
            b"<!DOCTYPE html><head><link rel=preload as=font type=' font/woff2 ' href=/a.woff2>\
              <link rel=preload as=style href=/b.css><body>",
        );
        assert_eq!(hints[0].preload_type.as_deref(), Some(&b"font/woff2"[..]));
        assert_eq!(hints[1].preload_type, None);
    }

    #[test]
    fn linear_time() {
        // Each of these took seconds per scan when a raw-text end tag was
        // looked for with the full tag parser.
        for unit in [&b"</a "[..], b"</a x=\"", b"</scrip", b"<!--<scrip"] {
            let mut data = b"<!DOCTYPE html><head><script>".to_vec();
            while data.len() < MAX_SCAN_BYTES - 1 {
                data.extend_from_slice(unit);
            }
            data.push(b'>');
            let start = std::time::Instant::now();
            run(&data);
            assert!(start.elapsed() < std::time::Duration::from_secs(5));
        }
    }

    #[test]
    fn quirks_mode() {
        let head = b"<head><link rel=stylesheet href=/a.css><script src=/b.js></script>\
              <link rel=preload as=style href=/c.css><link rel=preload as=font href=/d.woff2><body>";
        for doctype in [
            &b""[..],
            b"<!DOCTYPE html PUBLIC \"-//W3C//DTD XHTML 1.0 Transitional//EN\">",
            b"<!DOCTYPE htmlx>",
            b"<html><!DOCTYPE html>",
            b"x<!DOCTYPE html>",
            b"\xEF\xBB\xBF\xEF\xBB\xBF<!DOCTYPE html>",
            b"<!DOCTYPE x><!DOCTYPE html>",
            b"< <!DOCTYPE html>",
        ] {
            let mut data = doctype.to_vec();
            data.extend_from_slice(head);
            assert_eq!(
                hrefs(&run(&data).1),
                ["/b.js", "/d.woff2"],
                "{}",
                String::from_utf8_lossy(doctype)
            );
        }
        for doctype in [
            &b"<!doctype HTML>"[..],
            b"<!-- x --><!DOCTYPE\nhtml >",
            b"\xEF\xBB\xBF \n<?xml version='1.0'?><!DOCTYPE html>",
        ] {
            let mut data = doctype.to_vec();
            data.extend_from_slice(head);
            assert_eq!(
                hrefs(&run(&data).1),
                ["/a.css", "/b.js", "/c.css", "/d.woff2"]
            );
        }
    }

    #[test]
    fn charset() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <script src=/a.js charset=utf-8></script>\
              <link rel=stylesheet href=/b.css charset=windows-1252>\
              <script src=/c.js charset=''></script><body>");
        assert_eq!(hrefs(&hints), ["/c.js"]);
    }

    #[test]
    fn encoded_meta() {
        // A CSP or referrer meta written with references still counts.
        let (done, hints) = run(b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css>\
              <meta http-equiv='Content&#45;Security-Policy' content=\"style-src 'none'\">\
              <link rel=stylesheet href=/b.css>");
        assert!(done);
        assert_eq!(hrefs(&hints), ["/a.css"]);
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <meta name='referr&#101;r' content=' no-referrer '>\
              <link rel=stylesheet href=/a.css>\
              <meta name=referrer content=default>\
              <link rel=stylesheet href=/b.css><body>");
        assert_eq!(
            hints[0].referrer_policy.as_deref(),
            Some(&b"no-referrer"[..])
        );
        assert_eq!(
            hints[1].referrer_policy.as_deref(),
            Some(&b"no-referrer-when-downgrade"[..])
        );
        // One that can't be decoded stops the scan.
        assert_eq!(
            run(
                b"<!DOCTYPE html><head><meta name=referrer content='&bogus;'>\
                  <link rel=stylesheet href=/a.css>"
            ),
            (true, vec![])
        );
    }

    #[test]
    fn stylesheet_type_references() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=stylesheet type='text/cs&#115;x' href=/x.css>\
              <link rel=stylesheet type='text/cs&#115;' href=/a.css><body>");
        assert_eq!(hrefs(&hints), ["/a.css"]);
    }

    #[test]
    fn nul_in_url() {
        let (_, hints) = run(
            b"<!DOCTYPE html><head><link rel=stylesheet href='/a\0.css'>\
              <link rel=stylesheet href=/b.css><body>",
        );
        assert_eq!(hrefs(&hints), ["/b.css"]);
    }

    #[test]
    fn unknown_charset() {
        let head = b"<head><link rel=stylesheet href=/a.css><script src=/b.js></script>\
              <link rel=preload as=font href=/c.woff2><body>";
        // The text after the head runs past PRESCAN_BYTES, ending the search
        // for a <meta>.
        let with = |prefix: &[u8], meta: &[u8]| {
            let mut data = prefix.to_vec();
            data.extend_from_slice(b"<!DOCTYPE html>");
            data.extend_from_slice(meta);
            data.extend_from_slice(head);
            data.resize(data.len() + PRESCAN_BYTES, b'x');
            let mut hints = Vec::new();
            assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
            hrefs(&hints)
        };
        let all = ["/a.css", "/b.js", "/c.woff2"];
        let none: [&str; 0] = [];
        // Without a declaration, the document's encoding is ASCII-compatible.
        assert_eq!(with(b"", b""), all);
        assert_eq!(with(b"", b"<meta charset=windows-1252>"), all);
        assert_eq!(with(b"", b"<meta charset=' UTF-8 '>"), all);
        assert_eq!(
            with(
                b"",
                b"<meta http-equiv=Content-Type content='text/html; charset=\"shift_jis\"'>"
            ),
            all
        );
        // HTML reads a UTF-16 declaration as UTF-8.
        assert_eq!(with(b"", b"<meta charset=utf-16le>"), all);
        // Encodings that aren't ASCII-compatible.
        assert_eq!(with(b"", b"<meta charset=iso-2022-jp>"), none);
        assert_eq!(with(b"", b"<meta charset=hz-gb-2312>"), none);
        // The first declaration counts, and an unknown label isn't one.
        assert_eq!(
            with(b"", b"<meta charset=utf-8><meta charset=iso-2022-jp>"),
            all
        );
        assert_eq!(
            with(b"", b"<meta charset=bogus><meta charset=iso-2022-jp>"),
            none
        );
        // An XML declaration counts when no <meta> does.
        let xml = b"<?xml version='1.0' encoding='iso-2022-jp'?>";
        assert_eq!(with(xml, b""), none);
        assert_eq!(with(xml, b"<meta charset=utf-8>"), all);
        // A declaration the scan can't read the way Gecko does could be
        // anything.
        assert_eq!(with(b"", b"<meta charset='&bogus;'>"), none);
        assert_eq!(
            with(
                b"",
                b"<meta http-equiv=content-type content='ccharset=utf-8'>"
            ),
            none
        );
        // In the first PRESCAN_BYTES, a <meta> after the head counts too.
        let after = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css></head>\
              <body><meta charset=iso-2022-jp>";
        let mut data = after.to_vec();
        data.resize(data.len() + PRESCAN_BYTES, b'x');
        let mut hints = Vec::new();
        assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
        assert!(hints.is_empty());
        // Past them, only until the end of the head.
        let mut data = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css>".to_vec();
        data.resize(data.len() + PRESCAN_BYTES, b' ');
        data.extend_from_slice(b"<meta charset=iso-2022-jp></head>");
        let mut hints = Vec::new();
        assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
        assert!(hints.is_empty());
        let mut data =
            b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css></head><!--".to_vec();
        data.resize(data.len() + PRESCAN_BYTES, b' ');
        data.extend_from_slice(b"--><meta charset=iso-2022-jp>");
        let mut hints = Vec::new();
        assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
        assert_eq!(hrefs(&hints), ["/a.css"]);
        // Without a tree builder, the scan can't follow <svg> or <math>.
        let mut data =
            b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css><body><svg>".to_vec();
        data.resize(data.len() + PRESCAN_BYTES, b'x');
        let mut hints = Vec::new();
        assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
        assert!(hints.is_empty());
        // Running out of data before the search ends keeps nothing.
        let short = b"<!DOCTYPE html><head><link rel=stylesheet href=/a.css></head>";
        let mut hints = Vec::new();
        assert!(!scan_document(short, MAX_HINTS, None, &mut hints));
        assert!(hints.is_empty());
        // With a charset from the response, a BOM or a UTF-16 "<?x", there is
        // nothing to search for.
        let mut hints = Vec::new();
        assert!(scan_document(
            short,
            MAX_HINTS,
            Some(b"windows-1252"),
            &mut hints
        ));
        assert_eq!(hrefs(&hints), ["/a.css"]);
        let mut bom = b"\xEF\xBB\xBF".to_vec();
        bom.extend_from_slice(short);
        let mut hints = Vec::new();
        assert!(scan_document(
            &bom,
            MAX_HINTS,
            Some(b"iso-2022-jp"),
            &mut hints
        ));
        assert_eq!(hrefs(&hints), ["/a.css"]);
        let mut hints = Vec::new();
        assert!(scan_document(
            short,
            MAX_HINTS,
            Some(b"iso-2022-jp"),
            &mut hints
        ));
        assert!(hints.is_empty());
        for prefix in [&b"\xFF\xFE"[..], b"\xFE\xFF", b"<\0?\0x\0", b"\0<\0?\0x"] {
            let mut data = prefix.to_vec();
            data.extend_from_slice(short);
            let mut hints = Vec::new();
            assert!(scan_document(&data, MAX_HINTS, None, &mut hints));
            assert!(hints.is_empty());
        }
    }

    #[test]
    fn titled_stylesheets() {
        let (_, hints) = run(b"<!DOCTYPE html><head>\
              <link rel=stylesheet title=A href=/a.css>\
              <link rel=stylesheet title=B href=/b.css>\
              <link rel=stylesheet title='' href=/c.css><body>");
        assert_eq!(hrefs(&hints), ["/c.css"]);
    }

    #[test]
    fn hint_referrer_policy_is_canonical() {
        let (_, hints) = run("<!DOCTYPE html><head>\
              <link rel=stylesheet href=/a.css referrerpolicy=ORIGIN>\
              <link rel=stylesheet href=/b.css referrerpolicy=or\u{130}gin>\
              <link rel=stylesheet href=/c.css charset='shift&lowbar;jis'><body>"
            .as_bytes());
        assert_eq!(hrefs(&hints), ["/a.css", "/b.css"]);
        assert_eq!(hints[0].referrer_policy.as_deref(), Some(&b"origin"[..]));
        assert_eq!(hints[1].referrer_policy, None);
    }
}
