"""Descarga de imagens indicadas por uma instituição, só a partir da Internet pública.

O endereço é escolhido por quem edita o modelo do certificado. Sem limites, o
servidor podia ser usado para contactar serviços internos.
"""

from __future__ import annotations

import http.client
import ipaddress
import socket
import urllib.request


MAX_IMAGE_BYTES = 8 * 1024 * 1024


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return ip.is_global and not ip.is_multicast


def _public_connection(address, timeout=None, source_address=None):
    """Liga ao endereço já validado, para o DNS não poder mudar entre os dois passos."""
    host, port = address
    if port not in (80, 443):
        raise OSError("Porta não permitida.")
    resolved = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not resolved or not all(_is_public(item[4][0]) for item in resolved):
        raise OSError("Endereço não público.")
    last_error = None
    for item in resolved:
        try:
            return socket.create_connection((item[4][0], port), timeout, source_address)
        except OSError as error:
            # O primeiro endereço pode ser IPv6 num servidor que só tem IPv4.
            last_error = error
    raise last_error


class _HTTPConnection(http.client.HTTPConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _public_connection


class _HTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _public_connection


class _HTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, request):
        return self.do_open(_HTTPConnection, request)


class _HTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, request):
        return self.do_open(_HTTPSConnection, request)


def _opener() -> urllib.request.OpenerDirector:
    # Montado à mão: build_opener juntaria proxies e os esquemas file e ftp.
    opener = urllib.request.OpenerDirector()
    for handler in (
        _HTTPHandler, _HTTPSHandler, urllib.request.HTTPRedirectHandler,
        urllib.request.HTTPErrorProcessor, urllib.request.HTTPDefaultErrorHandler,
    ):
        opener.add_handler(handler())
    return opener


def fetch_public_image(url: str, *, timeout: float = 8) -> bytes:
    with _opener().open(url, timeout=timeout) as response:
        content = response.read(MAX_IMAGE_BYTES + 1)
    if len(content) > MAX_IMAGE_BYTES:
        raise ValueError("Imagem demasiado grande.")
    return content
