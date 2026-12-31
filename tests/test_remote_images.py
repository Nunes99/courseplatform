import base64
import socket
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import patch

from backend.courseplatform import certificate_pdf, remote_images


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.hits.append(self.path)
        location = self.server.redirects.get(self.path)
        self.send_response(302 if location else 200)
        if location:
            self.send_header("Location", location)
        self.end_headers()
        if not location:
            self.wfile.write(PNG)

    def log_message(self, *_args):
        pass


class RemoteImageTests(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), _Handler)
        self.server.hits, self.server.redirects = [], {}
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def _public_dns(self):
        """publico.test resolve para um IP público; a ligação a esse IP chega ao servidor local."""
        port = self.server.server_address[1]
        create, resolve = socket.create_connection, socket.getaddrinfo

        def getaddrinfo(host, *args, **kwargs):
            return resolve("8.8.8.8" if host == "publico.test" else host, *args, **kwargs)

        def connect(address, *args, **kwargs):
            self.assertEqual(("8.8.8.8", 80), address)
            return create(("127.0.0.1", port), 5)

        for name, double in (("getaddrinfo", getaddrinfo), ("create_connection", connect)):
            patcher = patch.object(remote_images.socket, name, side_effect=double)
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_internal_addresses_are_never_contacted(self):
        with patch.object(remote_images.socket, "create_connection") as connect:
            for url in (
                "http://127.0.0.1/x.png", "http://localhost/x.png", "http://10.0.0.5/x.png",
                "http://169.254.169.254/latest/meta-data/", "http://[::1]/x.png",
                "http://[::ffff:127.0.0.1]/x.png", "https://192.168.1.1/x.png",
                "http://8.8.8.8:5432/x.png",
            ):
                with self.subTest(url):
                    self.assertIsNone(certificate_pdf.image_reader(url))
            connect.assert_not_called()

    def test_public_image_is_still_drawn(self):
        self._public_dns()
        self.assertEqual((1, 1), certificate_pdf.image_reader("http://publico.test/logo.png").getSize())

    def test_next_address_is_tried_when_the_first_is_unreachable(self):
        addresses = [(0, 0, 0, "", ("2606:4700::1111", 80)), (0, 0, 0, "", ("8.8.8.8", 80))]
        with patch.object(remote_images.socket, "getaddrinfo", return_value=addresses), \
             patch.object(remote_images.socket, "create_connection", side_effect=[OSError("sem IPv6"), "ligação"]):
            self.assertEqual("ligação", remote_images._public_connection(("publico.test", 80), 5))

    def test_redirect_to_an_internal_address_or_other_scheme_is_refused(self):
        self._public_dns()
        for target in ("http://127.0.0.1/segredo", "ftp://127.0.0.1/segredo"):
            with self.subTest(target):
                self.server.hits.clear()
                self.server.redirects["/logo.png"] = target
                self.assertIsNone(certificate_pdf.image_reader("http://publico.test/logo.png"))
                self.assertEqual(["/logo.png"], self.server.hits)

    def test_oversized_image_is_refused(self):
        self._public_dns()
        with patch.object(remote_images, "MAX_IMAGE_BYTES", 10):
            self.assertIsNone(certificate_pdf.image_reader("http://publico.test/logo.png"))


if __name__ == "__main__":
    unittest.main()
