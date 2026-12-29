"""A minimal ICE-lite, DTLS-SRTP peer that sends audio RTP with chosen CSRCs.

Browsers have no API for sending CSRCs, or the RFC 6465 mixer-to-client audio
level header extension, so tests of how those are received need a peer that
isn't a browser.

POST a JSON object with these members:
  payloadType: payload type to send, must be opus
  ssrc:        SSRC to send
  csrcs:       list of CSRCs to put in every packet
  extensions:  list of {id, data}, where data is a list of 1 to 16 bytes. Sent
               in every packet, using the RFC 8285 one-byte header form.

The response is a JSON object with the ufrag, pwd, candidates and (certificate)
fingerprint, to use in an answer. The peer is always the DTLS server. It stops when the browser
closes the connection, or stops sending to it.
"""

import binascii
import hashlib
import hmac
import json
import os
import select
import socket
import struct
import threading
import time

STUN_MAGIC_COOKIE = 0x2112A442
STUN_BINDING_REQUEST = 0x0001
STUN_BINDING_SUCCESS = 0x0101
STUN_XOR_MAPPED_ADDRESS = 0x0020
STUN_MESSAGE_INTEGRITY = 0x0008
STUN_FINGERPRINT = 0x8028
STUN_FINGERPRINT_XOR = 0x5354554E

DTLS_RECORD_HEADER_SIZE = 13
SRTP_KEY_SIZE = 16
SRTP_SALT_SIZE = 14
SRTP_AUTH_KEY_SIZE = 20
SRTP_AUTH_TAG_SIZE = 10

# A 20ms opus frame of silence, at a 48kHz RTP clock rate.
OPUS_SILENCE = b"\xf8\xff\xfe"
FRAME_SECONDS = 0.02
FRAME_TIMESTAMP_TICKS = 960

IDLE_SECONDS = 15
MAX_SECONDS = 60


def stun_attribute(kind, value):
    return struct.pack("!HH", kind, len(value)) + value + bytes(-len(value) % 4)


def stun_response(request, address, pwd):
    """Returns a binding response to an IPv4 address, or None."""
    if len(request) < 20:
        return None
    kind, _, cookie = struct.unpack("!HHI", request[:8])
    if kind != STUN_BINDING_REQUEST or cookie != STUN_MAGIC_COOKIE:
        return None

    host, port = address
    ip = struct.unpack("!I", socket.inet_aton(host))[0]
    body = stun_attribute(
        STUN_XOR_MAPPED_ADDRESS,
        struct.pack(
            "!BBHI",
            0,
            1,
            port ^ (STUN_MAGIC_COOKIE >> 16),
            ip ^ STUN_MAGIC_COOKIE,
        ),
    )

    # MESSAGE-INTEGRITY and FINGERPRINT are each computed over a header whose
    # length already includes them.
    def header(size):
        return struct.pack("!HH", STUN_BINDING_SUCCESS, size) + request[4:20]

    digest = hmac.new(
        pwd.encode(), header(len(body) + 24) + body, hashlib.sha1
    ).digest()
    body += stun_attribute(STUN_MESSAGE_INTEGRITY, digest)
    crc = binascii.crc32(header(len(body) + 8) + body) ^ STUN_FINGERPRINT_XOR
    body += stun_attribute(STUN_FINGERPRINT, struct.pack("!I", crc))
    return header(len(body)) + body


def aes_ctr(key, iv, data):
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    encryptor = Cipher(algorithms.AES(key), modes.CTR(iv)).encryptor()
    return encryptor.update(data) + encryptor.finalize()


class SrtpSender:
    """SRTP_AES128_CM_HMAC_SHA1_80 for less than 2^16 packets (no rollover)."""

    def __init__(self, master_key, master_salt):
        def derive(label, size):
            salt = bytearray(master_salt)
            salt[7] ^= label
            return aes_ctr(master_key, bytes(salt) + bytes(2), bytes(size))

        self.key = derive(0, SRTP_KEY_SIZE)
        self.auth_key = derive(1, SRTP_AUTH_KEY_SIZE)
        self.salt = derive(2, SRTP_SALT_SIZE)

    def protect(self, header, payload, ssrc, sequence_number):
        iv = (
            (int.from_bytes(self.salt, "big") << 16)
            ^ (ssrc << 64)
            ^ (sequence_number << 16)
        )
        packet = header + aes_ctr(self.key, iv.to_bytes(16, "big"), payload)
        rollover_counter = bytes(4)
        tag = hmac.new(self.auth_key, packet + rollover_counter, hashlib.sha1)
        return packet + tag.digest()[:SRTP_AUTH_TAG_SIZE]


def rtp_header(config, sequence_number, timestamp):
    extensions = b"".join(
        bytes([(e["id"] << 4) | (len(e["data"]) - 1)] + e["data"])
        for e in config["extensions"]
    )
    extensions += bytes(-len(extensions) % 4)
    csrcs = config["csrcs"]
    header = struct.pack(
        "!BBHII",
        0x80 | (0x10 if extensions else 0) | len(csrcs),
        config["payloadType"],
        sequence_number,
        timestamp,
        config["ssrc"],
    )
    header += b"".join(struct.pack("!I", csrc) for csrc in csrcs)
    if extensions:
        header += struct.pack("!HH", 0xBEDE, len(extensions) // 4) + extensions
    return header


def create_certificate():
    from datetime import datetime, timedelta, timezone

    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "wpt")])
    now = datetime.now(timezone.utc)
    certificate = (
        x509
        .CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    der = certificate.public_bytes(serialization.Encoding.DER)
    return key, certificate, hashlib.sha256(der).digest().hex(":").upper()


def create_sockets():
    """Binds a socket to each address the browser might be able to reach."""
    hosts = {"127.0.0.1"}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        try:
            # Doesn't send anything, just selects the default interface.
            probe.connect(("192.0.2.1", 9))
            hosts.add(probe.getsockname()[0])
        except OSError:
            pass
    sockets = []
    for host in sorted(hosts):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.bind((host, 0))
        sockets.append(sock)
    return sockets


def run(sockets, dtls, pwd, config):
    from OpenSSL import SSL

    srtp = None
    sent = 0
    start = last_received = time.monotonic()
    next_send = None
    peer = None

    def flush_dtls():
        try:
            data = dtls.bio_read(65536)
        except SSL.WantReadError:
            return
        # The BIO doesn't preserve datagram boundaries, so send each record in
        # a datagram of its own.
        while data:
            size = DTLS_RECORD_HEADER_SIZE + struct.unpack("!H", data[11:13])[0]
            peer[0].sendto(data[:size], peer[1])
            data = data[size:]

    try:
        while True:
            now = time.monotonic()
            if now - last_received > IDLE_SECONDS or now - start > MAX_SECONDS:
                return

            wait = max(0, next_send - now) if srtp else 0.1
            for sock in select.select(sockets, [], [], wait)[0]:
                try:
                    data, address = sock.recvfrom(65536)
                except ConnectionResetError:
                    # Windows reports ICMP port unreachable this way.
                    continue
                last_received = time.monotonic()
                if not data:
                    continue
                # Demultiplex as in RFC 7983. Incoming RTP and RTCP are ignored.
                if data[0] < 4:
                    response = stun_response(data, address, pwd)
                    if response:
                        sock.sendto(response, address)
                elif 20 <= data[0] <= 63:
                    peer = (sock, address)
                    dtls.bio_write(data)
                    try:
                        if srtp:
                            dtls.recv(65536)
                        else:
                            dtls.do_handshake()
                            keys = dtls.export_keying_material(
                                b"EXTRACTOR-dtls_srtp",
                                2 * (SRTP_KEY_SIZE + SRTP_SALT_SIZE),
                            )
                            # Client key, server key, client salt, server salt
                            srtp = SrtpSender(
                                keys[SRTP_KEY_SIZE : 2 * SRTP_KEY_SIZE],
                                keys[-SRTP_SALT_SIZE:],
                            )
                            next_send = time.monotonic()
                    except SSL.WantReadError:
                        pass
                    flush_dtls()

            if peer and not srtp and dtls.DTLSv1_get_timeout() == 0:
                dtls.DTLSv1_handle_timeout()
                flush_dtls()

            if srtp and time.monotonic() >= next_send:
                header = rtp_header(config, sent, sent * FRAME_TIMESTAMP_TICKS)
                peer[0].sendto(
                    srtp.protect(header, OPUS_SILENCE, config["ssrc"], sent), peer[1]
                )
                sent += 1
                next_send += FRAME_SECONDS
    except (SSL.Error, OSError):
        # The browser closed the connection.
        pass
    finally:
        for sock in sockets:
            sock.close()


def main(request, response):
    headers = [("Content-Type", "application/json")]
    try:
        from OpenSSL import SSL, crypto
    except ImportError:
        return 501, headers, json.dumps({"error": "pyOpenSSL is not available"})

    config = json.loads(request.body)
    key, certificate, certificate_hash = create_certificate()
    context = SSL.Context(SSL.DTLS_METHOD)
    context.use_privatekey(crypto.PKey.from_cryptography_key(key))
    context.use_certificate(crypto.X509.from_cryptography(certificate))
    context.set_tlsext_use_srtp(b"SRTP_AES128_CM_SHA1_80")
    dtls = SSL.Connection(context, None)
    dtls.set_ciphertext_mtu(1200)
    dtls.set_accept_state()

    ufrag = os.urandom(4).hex()
    pwd = os.urandom(16).hex()
    sockets = create_sockets()
    candidates = [
        "candidate:{} 1 udp {} {} {} typ host".format(
            i, 2130706431 - i, *sock.getsockname()
        )
        for i, sock in enumerate(sockets)
    ]
    threading.Thread(target=run, args=(sockets, dtls, pwd, config), daemon=True).start()
    return (
        200,
        headers,
        json.dumps({
            "ufrag": ufrag,
            "pwd": pwd,
            "fingerprint": certificate_hash,
            "candidates": candidates,
        }),
    )
