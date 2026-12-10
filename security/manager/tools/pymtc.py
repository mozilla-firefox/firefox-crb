#!/usr/bin/env python
#
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""
Helper library for creating Merkle Tree Certificates (see
draft-ietf-plants-merkle-tree-certs). Used by pycert.

The issuance log is not modeled. An MTCProof is computed for a single
log entry in a subtree whose other entries are all null_entry, so that
each certificate can be generated independently of any other.

When run as a standalone program, this checks the Merkle Tree
implementation against the test vectors from the specification.
"""

import hashlib
import sys
from struct import pack

import pykey
from pyasn1.codec.der import encoder
from pyasn1.type import univ
from pyasn1_modules import rfc5280

id_rdna_trustAnchorID = univ.ObjectIdentifier("1.3.6.1.5.5.7.25.3")
id_alg_mtcProof = univ.ObjectIdentifier("1.3.6.1.5.5.7.6.67")
id_alg_unsigned = univ.ObjectIdentifier("1.3.6.1.5.5.7.6.36")
id_pe_mtcCertificationAuthority_SHA256 = univ.ObjectIdentifier("1.3.6.1.5.5.7.1.38")

MTC_MIN_SERIAL = 1 << 48
MTC_MAX_SERIAL = (1 << 64) - 1

NULL_ENTRY = 0
TBS_CERT_ENTRY = 1


class InvalidMTCSpecification(Exception):
    """Helper exception type to handle invalid MTC specifications."""

    def __init__(self, value):
        super().__init__()
        self.value = value

    def __str__(self):
        return f'invalid MTC specification "{self.value}"'


def trustAnchorIDToBinary(trustAnchorID):
    """Returns the binary representation of a trust anchor ID given in
    its ASCII representation (e.g. "32473.1"). This is the contents
    octets of the DER encoding of the corresponding RELATIVE-OID."""
    result = b""
    for component in trustAnchorID.split("."):
        value = int(component)
        encoded = [value & 0x7F]
        value >>= 7
        while value:
            encoded.append(0x80 | (value & 0x7F))
            value >>= 7
        result += bytes(reversed(encoded))
    return result


def trustAnchorIDToOrigin(trustAnchorID):
    """Returns the cosigner name or log origin for a trust anchor ID."""
    return f"oid/1.3.6.1.4.1.{trustAnchorID}".encode()


def trustAnchorIDToName(trustAnchorID, tag=None):
    """Returns the PKIX distinguished name representing a trust anchor ID
    for use by pyasn1."""
    ava = rfc5280.AttributeTypeAndValue()
    ava["type"] = id_rdna_trustAnchorID
    ava["value"] = rfc5280.AttributeValue(
        encoder.encode(univ.RelativeOID(trustAnchorID))
    )
    rdn = rfc5280.RelativeDistinguishedName()
    rdn.setComponentByPosition(0, ava)
    rdns = rfc5280.RDNSequence()
    rdns.setComponentByPosition(0, rdn)
    if tag:
        name = rfc5280.Name().subtype(implicitTag=tag)
    else:
        name = rfc5280.Name()
    name.setComponentByPosition(0, rdns)
    return name


def leafHash(entry):
    return hashlib.sha256(b"\x00" + entry).digest()


def nodeHash(left, right):
    return hashlib.sha256(b"\x01" + left + right).digest()


def bitCeil(n):
    return 1 if n <= 1 else 1 << (n - 1).bit_length()


def isValidSubtree(start, end):
    return start <= end and start % bitCeil(end - start) == 0


def largestPowerOfTwoSmallerThan(n):
    return 1 << ((n - 1).bit_length() - 1)


def treeHash(leafHashes):
    """Returns the Merkle Tree Hash (RFC 9162 section 2.1.1) of a list of
    leaf hashes."""
    if not leafHashes:
        return hashlib.sha256(b"").digest()
    if len(leafHashes) == 1:
        return leafHashes[0]
    k = largestPowerOfTwoSmallerThan(len(leafHashes))
    return nodeHash(treeHash(leafHashes[:k]), treeHash(leafHashes[k:]))


def inclusionProof(m, leafHashes):
    """Returns the Merkle audit path (RFC 9162 section 2.1.3.1) for leaf
    m in the tree formed by the given list of leaf hashes."""
    if len(leafHashes) <= 1:
        return []
    k = largestPowerOfTwoSmallerThan(len(leafHashes))
    if m < k:
        return inclusionProof(m, leafHashes[:k]) + [treeHash(leafHashes[k:])]
    return inclusionProof(m - k, leafHashes[k:]) + [treeHash(leafHashes[:k])]


def evaluateInclusionProof(proof, index, entryHash, start, end):
    """Evaluates a subtree inclusion proof (section 4.3.2). Returns the
    expected subtree hash, or None if evaluation fails."""
    if not isValidSubtree(start, end) or not start <= index < end:
        return None
    fn = index - start
    sn = end - start - 1
    r = entryHash
    for p in proof:
        if sn == 0:
            return None
        if fn & 1 or fn == sn:
            r = nodeHash(p, r)
            while not fn & 1:
                fn >>= 1
                sn >>= 1
        else:
            r = nodeHash(r, p)
        fn >>= 1
        sn >>= 1
    if sn != 0:
        return None
    return r


def _readTLV(data, offset):
    """Reads the DER TLV at the given offset. Only single-byte tags are
    supported. Returns (tag, tlv, contents, next offset)."""
    tag = data[offset]
    length = data[offset + 1]
    headerLength = 2
    if length & 0x80:
        lengthLength = length & 0x7F
        length = int.from_bytes(data[offset + 2 : offset + 2 + lengthLength], "big")
        headerLength += lengthLength
    end = offset + headerLength + length
    return (tag, data[offset:end], data[offset + headerLength : end], end)


def _splitDER(data):
    """Splits a concatenation of DER TLVs into a list of (tag, tlv,
    contents) tuples."""
    elements = []
    offset = 0
    while offset < len(data):
        (tag, tlv, contents, offset) = _readTLV(data, offset)
        elements.append((tag, tlv, contents))
    return elements


def encodeLogEntryExtensions():
    return pack("!H", 0)


def tbsCertificateToLogEntry(tbsDER):
    """Given a DER-encoded TBSCertificate, returns the MTCLogEntry (section
    5.2.1) it corresponds to, as a relying party would construct it
    (section 7.2)."""
    (_, _, contents) = _splitDER(tbsDER)[0]
    fields = _splitDER(contents)
    version = []
    if fields[0][0] == 0xA0:
        version = [fields[0][1]]
        fields = fields[1:]
    (_serial, _signature, issuer, validity, subject, spki, *rest) = fields
    spkiAlgorithm = _splitDER(spki[2])[0][1]
    spkiHash = hashlib.sha256(spki[1]).digest()
    tbsCertEntryData = b"".join(
        version
        + [issuer[1], validity[1], subject[1], spkiAlgorithm]
        + [b"\x04" + bytes([len(spkiHash)]) + spkiHash]
        + [field[1] for field in rest]
    )
    return encodeLogEntryExtensions() + pack("!H", TBS_CERT_ENTRY) + tbsCertEntryData


def nullLogEntry():
    return encodeLogEntryExtensions() + pack("!H", NULL_ENTRY)


class Cosignature:
    """A subtree cosignature (section 5.3.1). The specification is of the
    form '<cosigner ID>,<key specification>[,<option>...]', where the
    cosigner ID is a trust anchor ID in its ASCII representation and the
    key specification names an ML-DSA key known to pykey, or is 'grease'
    for a GREASE cosignature consisting of arbitrary bytes. Options are:

    badSignature: corrupt the signature
    timestamp=<n>: sign with a non-zero timestamp
    logNumber=<n>: sign using the log origin of a different log
    """

    def __init__(self, specification):
        parts = specification.split(",")
        if len(parts) < 2:
            raise InvalidMTCSpecification(specification)
        self.cosignerID = parts[0]
        self.key = None
        if parts[1] != "grease":
            self.key = pykey.keyFromSpecification(parts[1])
            if not isinstance(self.key, pykey.MLDSAKey):
                raise InvalidMTCSpecification(specification)
        self.badSignature = False
        self.timestamp = 0
        self.logNumber = None
        for option in parts[2:]:
            if option == "badSignature":
                self.badSignature = True
            elif option.startswith("timestamp="):
                self.timestamp = int(option[len("timestamp=") :])
            elif option.startswith("logNumber="):
                self.logNumber = int(option[len("logNumber=") :])
            else:
                raise InvalidMTCSpecification(specification)

    def binaryCosignerID(self):
        return trustAnchorIDToBinary(self.cosignerID)

    def sign(self, caID, logNumber, start, end, subtreeHash):
        if not self.key:
            return hashlib.sha256(self.binaryCosignerID()).digest()
        if self.logNumber is not None:
            logNumber = self.logNumber
        cosignerName = trustAnchorIDToOrigin(self.cosignerID)
        logOrigin = trustAnchorIDToOrigin(f"{caID}.0.{logNumber}")
        message = (
            b"subtree/v1\n\x00"
            + pack("!B", len(cosignerName))
            + cosignerName
            + pack("!Q", self.timestamp)
            + pack("!B", len(logOrigin))
            + logOrigin
            + pack("!QQ", start, end)
            + subtreeHash
        )
        signature = self.key.signRaw(message)
        if self.badSignature:
            signature = signature[:-1] + bytes([signature[-1] ^ 0xFF])
        return signature


class MTCProof:
    """Constructs the MTCProof (section 6.2) for a TBSCertificate whose
    entry is at the given index of the given log of the given CA. The
    subtree defaults to [index, index + 1). Options are:

    unsorted: don't sort the cosignatures by cosigner ID
    tamperInclusionProof: corrupt the inclusion proof
    trailingData: append a byte after the MTCProof
    """

    def __init__(self, caID, logNumber, index, subtree, cosignatures, options):
        self.caID = caID
        self.logNumber = logNumber
        self.index = index
        (self.start, self.end) = subtree if subtree else (index, index + 1)
        if not self.start <= index < self.end:
            raise InvalidMTCSpecification(f"{index} not in [{self.start}, {self.end})")
        self.cosignatures = cosignatures
        for option in options:
            if option not in ("unsorted", "tamperInclusionProof", "trailingData"):
                raise InvalidMTCSpecification(option)
        self.options = options

    def encode(self, tbsDER):
        entryHash = leafHash(tbsCertificateToLogEntry(tbsDER))
        leafHashes = [leafHash(nullLogEntry())] * (self.end - self.start)
        leafHashes[self.index - self.start] = entryHash
        subtreeHash = treeHash(leafHashes)
        proof = b"".join(inclusionProof(self.index - self.start, leafHashes))
        if "tamperInclusionProof" in self.options:
            if not proof:
                raise InvalidMTCSpecification("tamperInclusionProof with empty proof")
            proof = bytes([proof[0] ^ 0xFF]) + proof[1:]
        cosignatures = self.cosignatures
        if "unsorted" not in self.options:
            cosignatures = sorted(
                cosignatures,
                key=lambda c: (len(c.binaryCosignerID()), c.binaryCosignerID()),
            )
        signatures = b""
        for cosignature in cosignatures:
            cosignerID = cosignature.binaryCosignerID()
            signature = cosignature.sign(
                self.caID, self.logNumber, self.start, self.end, subtreeHash
            )
            signatures += (
                pack("!B", len(cosignerID))
                + cosignerID
                + pack("!H", len(signature))
                + signature
            )
        encoded = (
            encodeLogEntryExtensions()
            + self.start.to_bytes(6, "big")
            + self.end.to_bytes(6, "big")
            + pack("!H", len(proof))
            + proof
            + len(signatures).to_bytes(3, "big")
            + signatures
        )
        if "trailingData" in self.options:
            encoded += b"\x00"
        return encoded


def selfTest():
    """Checks this implementation against the accumulated test vectors
    from appendix C.1 of the specification."""
    leaves = [leafHash(bytes([i])) for i in range(131)]
    subtreeHashes = hashlib.sha256()
    inclusionProofs = hashlib.sha256()
    for end in range(131):
        for start in range(end + 1):
            if not isValidSubtree(start, end):
                continue
            subtreeHash = treeHash(leaves[start:end])
            subtreeHashes.update(f"[{start}, {end}) {subtreeHash.hex()}\n".encode())
            for index in range(start, end):
                proof = inclusionProof(index - start, leaves[start:end])
                line = f"{index} [{start}, {end})" + "".join(
                    f" {p.hex()}" for p in proof
                )
                inclusionProofs.update(f"{line}\n".encode())
                args = (index, leaves[index], start, end)
                assert evaluateInclusionProof(proof, *args) == subtreeHash
                assert evaluateInclusionProof(proof + [subtreeHash], *args) is None
                if proof:
                    assert evaluateInclusionProof(proof[:-1], *args) is None
    assert (
        subtreeHashes.hexdigest()
        == "b82806ad4265bb151c1119c0f4db437bb4d1a1f887b3a7fba1cd4ebf552e3e81"
    )
    assert (
        inclusionProofs.hexdigest()
        == "ac2a8f989e44d99e399db448050ff5f19757df53cfb716aa81015d3955d8163f"
    )
    assert trustAnchorIDToBinary("32473.1") == bytes([0x81, 0xFD, 0x59, 0x01])
    assert (
        encoder.encode(trustAnchorIDToName("32473.1")).hex()
        == "30143112301006082b060105050719030d0481fd5901"
    )


if __name__ == "__main__":
    selfTest()
    print("OK")
    sys.exit(0)
