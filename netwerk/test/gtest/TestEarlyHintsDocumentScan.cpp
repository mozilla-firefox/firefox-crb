/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

#include "gtest/gtest.h"
#include "mozilla/net/EarlyHintsService.h"
#include "nsNetUtil.h"

using namespace mozilla::net;

static bool Scan(const char* aData, nsTArray<PreloadHint>& aLinks) {
  return EarlyHintsService::ScanDocumentHead(nsDependentCString(aData),
                                             "utf-8"_ns, aLinks);
}

static void ExpectLink(const PreloadHint& aHint, const char16_t* aHref,
                       const char16_t* aAs) {
  const LinkHeader& aLink = aHint.mLink;
  EXPECT_TRUE(aLink.mRel.EqualsLiteral("preload"));
  EXPECT_TRUE(aLink.mHref.Equals(aHref))
      << NS_ConvertUTF16toUTF8(aLink.mHref).get();
  EXPECT_TRUE(aLink.mAs.Equals(aAs)) << NS_ConvertUTF16toUTF8(aLink.mAs).get();
}

TEST(TestEarlyHintsDocumentScan, Basic)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><html><head><meta charset=utf-8>"
           "<LINK REL=StyleSheet HREF=\"/a.css\">"
           "<script src='/b.js?x=1&amp;y=2' crossorigin=anonymous></script>"
           "<link rel=preload as=font href=/c.woff2 crossorigin>"
           "<link rel=preload as=image href=/d.png imagesrcset=\"/d2.png 2x\">"
           "</head><link rel=stylesheet href=/late.css>",
           links));
  ASSERT_EQ(links.Length(), 4u);
  ExpectLink(links[0], u"/a.css", u"style");
  EXPECT_TRUE(links[0].mLink.mCrossOrigin.IsVoid());
  ExpectLink(links[1], u"/b.js?x=1&y=2", u"script");
  EXPECT_TRUE(links[1].mLink.mCrossOrigin.EqualsLiteral("anonymous"));
  ExpectLink(links[2], u"/c.woff2", u"font");
  EXPECT_FALSE(links[2].mLink.mCrossOrigin.IsVoid());
  EXPECT_TRUE(links[2].mLink.mCrossOrigin.IsEmpty());
  ExpectLink(links[3], u"/d.png", u"image");
  EXPECT_TRUE(links[3].mLink.mSrcset.EqualsLiteral("/d2.png 2x"));

  EXPECT_TRUE(links[0].mInitiatorType.EqualsLiteral("link"));
  EXPECT_TRUE(links[1].mInitiatorType.EqualsLiteral("script"));
  EXPECT_TRUE(links[2].mInitiatorType.EqualsLiteral("link"));

  EXPECT_TRUE(links[0].mBlocking);
  EXPECT_FALSE(links[1].mBlocking);
  EXPECT_FALSE(links[2].mBlocking);
  EXPECT_FALSE(links[3].mBlocking);
}

TEST(TestEarlyHintsDocumentScan, Skipped)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><head>"
           "<link rel='alternate stylesheet' href=/alt.css>"
           "<link rel=stylesheet href=/disabled.css disabled>"
           "<link rel=stylesheet media=print href=/print.css>"
           "<link rel=preload href=/noas.js>"
           "<link rel=modulepreload href=/m.js>"
           "<script type=module src=/module.js></script>"
           "<script nomodule src=/nomodule.js></script>"
           "<script defer src=/defer.js></script>"
           "<script async src=/async.js></script>"
           "<script type=text/x-template src=/template.js></script>"
           "<!-- <link rel=stylesheet href=/comment.css> -->"
           "<noscript><link rel=stylesheet href=/noscript.css></noscript>"
           "<script>document.write('<link rel=stylesheet href=/inline.css>')"
           "</script>"
           "<style>/* <link rel=stylesheet href=/style.css> */</style>"
           "<title><script src=/title.js></script></title>"
           "<link rel=stylesheet media=screen href=/screen.css>"
           "<body>",
           links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/screen.css", u"style");
}

TEST(TestEarlyHintsDocumentScan, UppercaseSkippedElement)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><head><SCRIPT>var a = 1;</script><Title>t</TITLE>"
           "<link rel=stylesheet href=/a.css><body>",
           links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.css", u"style");
}

TEST(TestEarlyHintsDocumentScan, StopsAtBase)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><head><link rel=stylesheet href=/a.css><base "
           "href=https://other.test/>"
           "<link rel=stylesheet href=/b.css>",
           links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.css", u"style");
}

TEST(TestEarlyHintsDocumentScan, StopsAtCSPMeta)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><head><script src=/a.js></script>"
           "<meta http-equiv=Content-Security-Policy content=\"script-src "
           "'none'\"><script src=/b.js></script>",
           links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.js", u"script");
}

TEST(TestEarlyHintsDocumentScan, Incomplete)
{
  nsTArray<PreloadHint> links;
  EXPECT_FALSE(
      Scan("<!DOCTYPE html><head><link rel=stylesheet href=/a.css><link rel=st",
           links));
  ASSERT_EQ(links.Length(), 1u);

  links.Clear();
  EXPECT_FALSE(Scan(
      "<!DOCTYPE html><head><script>var s = '<link rel=stylesheet href=/x>'",
      links));
  EXPECT_TRUE(links.IsEmpty());

  links.Clear();
  EXPECT_FALSE(Scan(
      "<!DOCTYPE html><head><!-- <link rel=stylesheet href=/x.css>", links));
  EXPECT_TRUE(links.IsEmpty());
}

TEST(TestEarlyHintsDocumentScan, Utf16)
{
  nsTArray<PreloadHint> links;
  nsAutoCString data("\xFF\xFE<\0h\0e\0a\0d\0>\0"_ns);
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  EXPECT_TRUE(links.IsEmpty());
}

TEST(TestEarlyHintsDocumentScan, MaxLinks)
{
  nsAutoCString data("<!DOCTYPE html><head>");
  for (int i = 0; i < 20; i++) {
    data.AppendPrintf("<link rel=stylesheet href=/%d.css>", i);
  }
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  EXPECT_EQ(links.Length(), 16u);
}

TEST(TestEarlyHintsDocumentScan, MaxBytes)
{
  nsAutoCString data("<!DOCTYPE html><head><link rel=stylesheet href=/a.css>");
  while (data.Length() < 64 * 1024) {
    data.AppendLiteral("<meta name=x content=y>");
  }
  data.AppendLiteral("<link rel=stylesheet href=/b.css>");
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.css", u"style");
}

TEST(TestEarlyHintsDocumentScan, Attributes)
{
  nsTArray<PreloadHint> links;
  EXPECT_TRUE(
      Scan("<!DOCTYPE html><head><link rel=stylesheet href=/a.css "
           "referrerpolicy=origin "
           "integrity=sha384-x fetchpriority=high crossorigin=''>"
           "<script src=/b.js></script>"
           "<link rel=preload as=image href=/c.png imagesrcset='/c2.png 2x'>"
           "<body>",
           links));
  ASSERT_EQ(links.Length(), 3u);
  const LinkHeader& a = links[0].mLink;
  EXPECT_TRUE(a.mReferrerPolicy.EqualsLiteral("origin"));
  EXPECT_TRUE(a.mIntegrity.EqualsLiteral("sha384-x"));
  EXPECT_TRUE(a.mFetchPriority.EqualsLiteral("high"));
  EXPECT_FALSE(a.mCrossOrigin.IsVoid());
  EXPECT_TRUE(a.mCrossOrigin.IsEmpty());
  const LinkHeader& b = links[1].mLink;
  EXPECT_TRUE(b.mReferrerPolicy.IsEmpty());
  EXPECT_TRUE(b.mIntegrity.IsEmpty());
  EXPECT_TRUE(b.mFetchPriority.IsEmpty());
  EXPECT_TRUE(b.mCrossOrigin.IsVoid());
  EXPECT_TRUE(b.mSrcset.IsEmpty());
  EXPECT_TRUE(links[2].mLink.mSrcset.EqualsLiteral("/c2.png 2x"));
  for (const PreloadHint& hint : links) {
    EXPECT_TRUE(hint.mLink.mRel.EqualsLiteral("preload"));
    EXPECT_FALSE(hint.mLink.mHref.IsVoid());
  }
}

TEST(TestEarlyHintsDocumentScan, AppendsToExistingHints)
{
  nsAutoCString data("<!DOCTYPE html><head>");
  for (int i = 0; i < 20; i++) {
    data.AppendPrintf("<link rel=stylesheet href=/%d.css>", i);
  }
  nsTArray<PreloadHint> links;
  links.SetLength(10);
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  ASSERT_EQ(links.Length(), 16u);
  ExpectLink(links[10], u"/0.css", u"style");
  ExpectLink(links[15], u"/5.css", u"style");

  links.SetLength(20);
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  EXPECT_EQ(links.Length(), 20u);
}

TEST(TestEarlyHintsDocumentScan, Bytes)
{
  // URLs that aren't ASCII are left to the document, which knows its
  // encoding.
  nsTArray<PreloadHint> links;
  nsAutoCString data(
      "\xEF\xBB\xBF<!DOCTYPE html><head>\0<link rel=stylesheet "
      "href=/\xFF\xFE.css>"
      "<link rel=stylesheet href=/\xC3\xA9.css>"
      "<link rel=preload as=font type=font/woff2 href=/a.woff2><body>"_ns);
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(data, "utf-8"_ns, links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.woff2", u"font");
  EXPECT_TRUE(links[0].mLink.mType.EqualsLiteral("font/woff2"));
}

TEST(TestEarlyHintsDocumentScan, Empty)
{
  nsTArray<PreloadHint> links;
  EXPECT_FALSE(EarlyHintsService::ScanDocumentHead(""_ns, "utf-8"_ns, links));
  EXPECT_FALSE(
      EarlyHintsService::ScanDocumentHead(nsCString(), "utf-8"_ns, links));
  EXPECT_TRUE(links.IsEmpty());
}

TEST(TestEarlyHintsDocumentScan, UnknownCharset)
{
  // Without a charset from the response, hints are kept once the document's
  // start shows its encoding is ASCII-compatible.
  nsTArray<PreloadHint> links;
  EXPECT_FALSE(EarlyHintsService::ScanDocumentHead(
      "<!DOCTYPE html><head><link rel=stylesheet href=/a.css><body>"_ns, ""_ns,
      links));
  EXPECT_TRUE(links.IsEmpty());
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(
      "<!DOCTYPE html><head><meta charset=iso-2022-jp>"
      "<link rel=stylesheet href=/a.css><body>"_ns,
      ""_ns, links));
  EXPECT_TRUE(links.IsEmpty());
  EXPECT_TRUE(EarlyHintsService::ScanDocumentHead(
      "<!DOCTYPE html><head><meta charset=windows-1252>"
      "<link rel=stylesheet href=/a.css><body>"_ns,
      ""_ns, links));
  ASSERT_EQ(links.Length(), 1u);
  ExpectLink(links[0], u"/a.css", u"style");
}
