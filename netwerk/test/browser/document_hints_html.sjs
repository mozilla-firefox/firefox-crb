"use strict";

// Serves a document whose head is chosen by ?case=, with subresources from
// early_hint_pixel.sjs, which counts them as hinted or normal requests.  They
// are no-cache, so an element that doesn't use its preload is counted again,
// and real scripts and stylesheets.
function handleRequest(request, response) {
  let qs = new URLSearchParams(request.queryString);
  let uuid = qs.get("uuid");
  let res = (as, n = "") =>
    `early_hint_pixel.sjs?as=${as}&uuid=${uuid}${n ? "-" + n : ""}&nocache&typed`;
  let style = `<link rel="stylesheet" href="${res("style")}">`;

  let heads = {
    style,
    script: `<script src="${res("script")}"></script>`,
    async: `<script async src="${res("script")}"></script>`,
    defer: `<script defer src="${res("script")}"></script>`,
    module: `<script type="module" src="${res("script")}"></script>`,
    print: `<link rel="stylesheet" media="print" href="${res("style")}">`,
    css_type: `<link rel="stylesheet" type="text/plain" href="${res("style")}">`,
    base: `<base href="${request.scheme}://${request.host}/browser/netwerk/test/browser/">${style}`,
    csp_meta: `<meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline'">${style}`,
    body: `</head><body>${style}`,
    comment: `<!-- ${style} -->`,
    inline_script: `<script>let s = '${style}';</script>`,
    noscript: `<noscript>${style}</noscript>`,
    template: `<template>${style}</template>`,
    xmp: `<xmp>${style}</xmp>`,
    uppercase: `<LINK REL=STYLESHEET HREF="${res("style")}">`,
    amp: `<link rel="stylesheet" href="${res("style").replace("&", "&amp;")}">`,
    preload: `<link rel="preload" as="style" href="${res("style")}">`,
    many: Array.from(
      { length: 20 },
      (_, i) => `<link rel="stylesheet" href="${res("style", i)}">`
    ).join(""),
    iframe: `</head><body><iframe src="document_hints_html.sjs?case=style&uuid=${uuid}"></iframe>`,
    initiators: `${style}<script src="${res("script")}"></script><link rel="preload" as="image" href="${res("image")}">`,
    quirks: style,
    charset: `<script charset="utf-8" src="${res("script")}"></script>`,
    sandbox: style,
    iso2022jp: style,
    meta_utf8: `<meta charset="utf-8">${style}`,
    meta_1252: `<meta charset="windows-1252">${style}`,
    meta_2022jp: `<meta charset="iso-2022-jp">${style}`,
    no_charset: style,
    coep: style,
    integrity_policy: `<script src="${res("script")}"></script>`,
    crossorigin: `<link rel="stylesheet" crossorigin="anonymous" href="https://example.org/browser/netwerk/test/browser/${res("style")}&cors">`,
    applied: `${style}<script src="${res("script")}"></script>`,
    redirect_same: `<link rel="stylesheet" href="early_hint_redirect.sjs?${res("style")}">`,
    redirect_cross: `<link rel="stylesheet" href="early_hint_redirect.sjs?https://example.org/browser/netwerk/test/browser/${res("style")}">`,
  };

  let name = qs.get("case");
  let doctype = name == "quirks" ? "" : "<!DOCTYPE html>";
  let body = `${doctype}<html><head>${heads[name]}</head><body><p>document hints</p></body></html>`;
  let charset =
    {
      iso2022jp: ";charset=iso-2022-jp",
      meta_utf8: "",
      meta_1252: "",
      meta_2022jp: "",
      no_charset: "",
    }[name] ?? ";charset=utf-8";
  response.setHeader("Content-Type", `text/html${charset}`, false);
  if (name == "redirect_cross") {
    response.setHeader("Content-Security-Policy", "style-src 'self'", false);
  }
  if (name == "integrity_policy") {
    response.setHeader(
      "Integrity-Policy",
      "blocked-destinations=(script)",
      false
    );
  }
  if (name == "coep") {
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp", false);
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin", false);
  }
  if (name == "sandbox") {
    response.setHeader(
      "Content-Security-Policy",
      "sandbox allow-scripts allow-same-origin",
      false
    );
  }
  response.setHeader("Cache-Control", "no-cache", false);
  response.write(body);
}
