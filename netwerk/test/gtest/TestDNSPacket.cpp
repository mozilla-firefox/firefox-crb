#include "gtest/gtest.h"
#include "mozilla/Preferences.h"
#include "mozilla/ScopeExit.h"
#include "mozilla/net/DNSPacket.h"

using namespace mozilla;
using namespace mozilla::net;

void AssertDnsPadding(uint32_t PaddingLength, unsigned int WithPadding,
                      unsigned int WithoutPadding, bool DisableEcn,
                      const nsCString& host) {
  DNSPacket encoder;
  nsCString buf;

  ASSERT_EQ(Preferences::SetUint("network.trr.padding.length", PaddingLength),
            NS_OK);

  ASSERT_EQ(Preferences::SetBool("network.trr.padding", true), NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, DisableEcn), NS_OK);
  ASSERT_EQ(buf.Length(), WithPadding);

  ASSERT_EQ(Preferences::SetBool("network.trr.padding", false), NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, DisableEcn), NS_OK);
  ASSERT_EQ(buf.Length(), WithoutPadding);
}

TEST(TestDNSPacket, PrivacyRequest)
{
  DNSPacket encoder;
  nsCString buf;
  auto host = "a.de"_ns;
  auto cleanup = MakeScopeExit([] {
    Preferences::ClearUser("network.dns.secure_transport_signal");
    Preferences::ClearUser("network.trr.padding");
    Preferences::ClearUser("network.trr.padding.length");
  });

  ASSERT_EQ(Preferences::SetBool("network.trr.padding", false), NS_OK);

  ASSERT_EQ(Preferences::SetUint("network.dns.secure_transport_signal", 0),
            NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, false), NS_OK);
  ASSERT_EQ(buf.Length(), 22u);

  // OPT RR header (11 bytes) plus the 6 byte option
  ASSERT_EQ(Preferences::SetUint("network.dns.secure_transport_signal", 1),
            NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, false), NS_OK);
  ASSERT_EQ(buf.Length(), 39u);
  ASSERT_EQ(uint8_t(buf[33]), 0xfd);  // OPTION-CODE 65007
  ASSERT_EQ(uint8_t(buf[34]), 0xef);
  ASSERT_EQ(uint8_t(buf[35]), 0);  // OPTION-LENGTH 2
  ASSERT_EQ(uint8_t(buf[36]), 2);
  ASSERT_EQ(uint8_t(buf[37]), 1);  // PRIVACY REQUEST OPPORTUNISTIC
  ASSERT_EQ(uint8_t(buf[38]), 0);  // PRIVACY RESPONSE

  ASSERT_EQ(Preferences::SetUint("network.dns.secure_transport_signal", 2),
            NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, false), NS_OK);
  ASSERT_EQ(buf.Length(), 39u);
  ASSERT_EQ(uint8_t(buf[37]), 2);  // OPPORTUNISTIC-NO-FALLBACK
  ASSERT_EQ(uint8_t(buf[38]), 0);

  ASSERT_EQ(Preferences::SetUint("network.dns.secure_transport_signal", 3),
            NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, false), NS_OK);
  ASSERT_EQ(buf.Length(), 39u);
  ASSERT_EQ(uint8_t(buf[37]), 3);  // STRICT
  ASSERT_EQ(uint8_t(buf[38]), 0);

  // Out of range values are clamped to STRICT
  ASSERT_EQ(Preferences::SetUint("network.dns.secure_transport_signal", 7),
            NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, false), NS_OK);
  ASSERT_EQ(buf.Length(), 39u);
  ASSERT_EQ(uint8_t(buf[37]), 3);

  // The option is appended after the ECS option
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, true), NS_OK);
  ASSERT_EQ(buf.Length(), 47u);
  ASSERT_EQ(uint8_t(buf[41]), 0xfd);
  ASSERT_EQ(uint8_t(buf[42]), 0xef);
  ASSERT_EQ(uint8_t(buf[44]), 2);
  ASSERT_EQ(uint8_t(buf[45]), 3);
  ASSERT_EQ(uint8_t(buf[46]), 0);

  // With padding enabled the packet is still padded to the block size
  ASSERT_EQ(Preferences::SetBool("network.trr.padding", true), NS_OK);
  ASSERT_EQ(Preferences::SetUint("network.trr.padding.length", 128), NS_OK);
  ASSERT_EQ(encoder.EncodeRequest(buf, host, 1, true), NS_OK);
  ASSERT_EQ(buf.Length(), 128u);
}

// Decodes an A response for a.de whose OPT record carries aOptions.
static nsresult DecodeWithOptions(DNSPacket& aPacket,
                                  const nsTArray<uint8_t>& aOptions) {
  nsTArray<uint8_t> response = {
      0x00, 0x00, 0x81, 0x80, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      // question
      0x01, 'a', 0x02, 'd', 'e', 0x00, 0x00, 0x01, 0x00, 0x01,
      // answer
      0xc0, 0x0c, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x3c, 0x00, 0x04,
      0x01, 0x02, 0x03, 0x04,
      // OPT
      0x00, 0x00, 0x29, 0x10, 0x00, 0x00, 0x00, 0x00, 0x00};
  response.AppendElement(static_cast<uint8_t>(aOptions.Length() >> 8));
  response.AppendElement(static_cast<uint8_t>(aOptions.Length() & 0xff));
  response.AppendElements(aOptions);

  aPacket.FillBuffer([&](unsigned char aBuf[DNSPacket::MAX_SIZE]) {
    memcpy(aBuf, response.Elements(), response.Length());
    return static_cast<int>(response.Length());
  });

  nsCString host("a.de"_ns);
  nsCString cname;
  DOHresp resp;
  TypeRecordResultType typeResult(AsVariant(Nothing()));
  nsClassHashtable<nsCStringHashKey, DOHresp> additionalRecords;
  uint32_t ttl = 0;
  return aPacket.Decode(host, TRRTYPE_A, cname, true, resp, typeResult,
                        additionalRecords, ttl);
}

TEST(TestDNSPacket, PrivacyResponse)
{
  DNSPacket packet;

  // ENCRYPTED with the authenticated bit set
  ASSERT_EQ(DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x02, 0x03, 0x81}),
            NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Some(uint8_t(1)));
  ASSERT_TRUE(packet.PrivacyAuthenticated());

  // Follows another option. The PRIVACY REQUEST octet is ignored.
  ASSERT_EQ(DecodeWithOptions(packet, {0x00, 0x0f, 0x00, 0x02, 0x00, 0x00, 0xfd,
                                       0xef, 0x00, 0x02, 0x01, 0x02}),
            NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Some(uint8_t(2)));  // CACHED
  ASSERT_FALSE(packet.PrivacyAuthenticated());

  ASSERT_EQ(DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x02, 0x01, 0x00}),
            NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Some(uint8_t(0)));  // CLEARTEXT
  ASSERT_FALSE(packet.PrivacyAuthenticated());

  ASSERT_EQ(DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x02, 0x03, 0x82}),
            NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Some(uint8_t(2)));  // CACHED
  ASSERT_TRUE(packet.PrivacyAuthenticated());

  // Malformed options are ignored
  ASSERT_EQ(DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x01, 0x01}), NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Nothing());
  ASSERT_FALSE(packet.PrivacyAuthenticated());

  ASSERT_EQ(
      DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x03, 0x01, 0x81, 0x00}),
      NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Nothing());
  ASSERT_FALSE(packet.PrivacyAuthenticated());

  ASSERT_EQ(DecodeWithOptions(packet, {0xfd, 0xef, 0x00, 0x02, 0x01, 0x81}),
            NS_OK);
  ASSERT_EQ(DecodeWithOptions(packet, {}), NS_OK);
  ASSERT_EQ(packet.PrivacyResponse(), Nothing());
  ASSERT_FALSE(packet.PrivacyAuthenticated());
}

TEST(TestDNSPacket, PaddingLenEcn)
{
  AssertDnsPadding(16, 48, 41, true, "a.de"_ns);
  AssertDnsPadding(16, 48, 42, true, "ab.de"_ns);
  AssertDnsPadding(16, 48, 43, true, "abc.de"_ns);
  AssertDnsPadding(16, 48, 44, true, "abcd.de"_ns);
  AssertDnsPadding(16, 64, 45, true, "abcde.de"_ns);
  AssertDnsPadding(16, 64, 46, true, "abcdef.de"_ns);
  AssertDnsPadding(16, 64, 47, true, "abcdefg.de"_ns);
  AssertDnsPadding(16, 64, 48, true, "abcdefgh.de"_ns);
}

TEST(TestDNSPacket, PaddingLenDisableEcn)
{
  AssertDnsPadding(16, 48, 22, false, "a.de"_ns);
  AssertDnsPadding(16, 48, 23, false, "ab.de"_ns);
  AssertDnsPadding(16, 48, 24, false, "abc.de"_ns);
  AssertDnsPadding(16, 48, 25, false, "abcd.de"_ns);
  AssertDnsPadding(16, 48, 26, false, "abcde.de"_ns);
  AssertDnsPadding(16, 48, 27, false, "abcdef.de"_ns);
  AssertDnsPadding(16, 48, 32, false, "abcdefghijk.de"_ns);
  AssertDnsPadding(16, 48, 33, false, "abcdefghijkl.de"_ns);
  AssertDnsPadding(16, 64, 34, false, "abcdefghijklm.de"_ns);
  AssertDnsPadding(16, 64, 35, false, "abcdefghijklmn.de"_ns);
}

TEST(TestDNSPacket, PaddingLengths)
{
  AssertDnsPadding(0, 45, 41, true, "a.de"_ns);
  AssertDnsPadding(1, 45, 41, true, "a.de"_ns);
  AssertDnsPadding(2, 46, 41, true, "a.de"_ns);
  AssertDnsPadding(3, 45, 41, true, "a.de"_ns);
  AssertDnsPadding(4, 48, 41, true, "a.de"_ns);
  AssertDnsPadding(16, 48, 41, true, "a.de"_ns);
  AssertDnsPadding(32, 64, 41, true, "a.de"_ns);
  AssertDnsPadding(42, 84, 41, true, "a.de"_ns);
  AssertDnsPadding(52, 52, 41, true, "a.de"_ns);
  AssertDnsPadding(80, 80, 41, true, "a.de"_ns);
  AssertDnsPadding(128, 128, 41, true, "a.de"_ns);
  AssertDnsPadding(256, 256, 41, true, "a.de"_ns);
  AssertDnsPadding(1024, 1024, 41, true, "a.de"_ns);
  AssertDnsPadding(1025, 1024, 41, true, "a.de"_ns);
}

namespace {

void AppendBE16(nsCString& aBuf, uint16_t aVal) {
  aBuf += static_cast<char>((aVal >> 8) & 0xff);
  aBuf += static_cast<char>(aVal & 0xff);
}

void AppendHeader(nsCString& aBuf, uint16_t aAnswers) {
  AppendBE16(aBuf, 0);       // id
  AppendBE16(aBuf, 0x8180);  // flags (QR, RD, RA)
  AppendBE16(aBuf, 0);       // qdcount
  AppendBE16(aBuf, aAnswers);
  AppendBE16(aBuf, 0);  // nscount
  AppendBE16(aBuf, 0);  // arcount
}

void AppendRecord(nsCString& aBuf, const nsACString& aOwner, uint16_t aType,
                  const nsCString& aRData) {
  ASSERT_EQ(DNSPacket::EncodeHost(aBuf, aOwner), NS_OK);
  AppendBE16(aBuf, aType);
  AppendBE16(aBuf, 1);  // CLASS IN
  AppendBE16(aBuf, 0);
  AppendBE16(aBuf, 60);  // TTL
  AppendBE16(aBuf, aRData.Length());
  aBuf.Append(aRData);
}

nsCString AliasModeRootRData() {
  nsCString rdata;
  AppendBE16(rdata, 0);  // SvcPriority 0 => AliasMode
  rdata += '\0';         // TargetName "."
  return rdata;
}

nsresult DecodeHTTPS(const nsCString& aPacket, nsCString& aHost,
                     nsCString& aCname, TypeRecordResultType& aResult) {
  DNSPacket packet;
  nsresult rv = packet.FillBuffer([&](unsigned char* aResponse) -> int {
    memcpy(aResponse, aPacket.BeginReading(), aPacket.Length());
    return aPacket.Length();
  });
  if (NS_FAILED(rv)) {
    return rv;
  }
  packet.SetNativePacket(true);
  DOHresp resp;
  nsClassHashtable<nsCStringHashKey, DOHresp> additionalRecords;
  uint32_t ttl = UINT32_MAX;
  return packet.Decode(aHost, TRRTYPE_HTTPSSVC, aCname, true, resp, aResult,
                       additionalRecords, ttl);
}

}  // namespace

// An AliasMode record with TargetName "." means the service doesn't exist.
// Skipping it must still advance past its RDATA, otherwise the decoder reads
// the rest of the response at the wrong offset.
TEST(TestDNSPacket, HTTPSAliasModeRootIsSkipped)
{
  nsCString packet;
  AppendHeader(packet, 1);
  AppendRecord(packet, "example.com"_ns, TRRTYPE_HTTPSSVC,
               AliasModeRootRData());

  nsCString host("example.com"_ns);
  nsCString cname;
  TypeRecordResultType result = AsVariant(Nothing());
  EXPECT_EQ(DecodeHTTPS(packet, host, cname, result), NS_ERROR_UNKNOWN_HOST);
  EXPECT_TRUE(result.is<TypeRecordEmpty>());
}

TEST(TestDNSPacket, HTTPSAliasModeRootFollowedByRecord)
{
  nsCString packet;
  AppendHeader(packet, 2);
  AppendRecord(packet, "example.com"_ns, TRRTYPE_HTTPSSVC,
               AliasModeRootRData());
  nsCString target;
  ASSERT_EQ(DNSPacket::EncodeHost(target, "target.example.net"_ns), NS_OK);
  AppendRecord(packet, "example.com"_ns, TRRTYPE_CNAME, target);

  nsCString host("example.com"_ns);
  nsCString cname;
  TypeRecordResultType result = AsVariant(Nothing());
  EXPECT_EQ(DecodeHTTPS(packet, host, cname, result), NS_OK);
  EXPECT_TRUE(cname.EqualsLiteral("target.example.net"));
}
