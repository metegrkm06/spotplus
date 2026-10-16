#!/usr/bin/env python3
"""
Spotifast Web - Local Development & Production Server
Serves Spotifast Web on http://127.0.0.1:8989 (Spotifast's default port) with CORS,
Range-request audio streaming support, and correct MIME types.
"""

import sys
import os
import socket
import webbrowser
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

# Ensure UTF-8 stdout even on Windows legacy codepages
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

PORT = 8989
DIRECTORY = os.path.dirname(os.path.abspath(__file__))

class SpotifastServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

class SpotifastHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
            pass

    def end_headers(self):
        # Allow cross-origin requests & embeds
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range')
        self.send_header('Cache-Control', 'no-cache, must-revalidate')
        super().end_headers()

    def translate_path(self, path):
        # Strip query string and fragment for route matching
        clean_path = path.split('?', 1)[0].split('#', 1)[0]
        if clean_path in ('/login', '/login/'):
            return os.path.join(DIRECTORY, 'index.html')
        return super().translate_path(path)

    def guess_type(self, path):
        # Ensure audio and web types are properly mapped
        if path.endswith('.mp3'):
            return 'audio/mpeg'
        if path.endswith('.ogg'):
            return 'audio/ogg'
        if path.endswith('.svg'):
            return 'image/svg+xml'
        if path.endswith('.bmp'):
            return 'image/bmp'
        if path.endswith('.png'):
            return 'image/png'
        if path.endswith('.js'):
            return 'application/javascript'
        if path.endswith('.css'):
            return 'text/css'
        if path.endswith('.json'):
            return 'application/json'
        if path.endswith('.wasm'):
            return 'application/wasm'
        return super().guess_type(path)


def find_available_port(start_port=8989, max_attempts=10):
    for port in range(start_port, start_port + max_attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(('127.0.0.1', port)) != 0:
                return port
    return start_port


def main():
    os.chdir(DIRECTORY)
    port = find_available_port(PORT)
    url = f"http://127.0.0.1:{port}/"

    print("=" * 60)
    print(" [Spotifast Web] Spotify, native and fast.")
    print("=" * 60)
    print(f" Serving at: {url}")
    print(" Press Ctrl+C to stop.")
    print("=" * 60)

    server = SpotifastServer(('127.0.0.1', port), SpotifastHandler)

    if '--no-browser' not in sys.argv:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSpotifast Web stopped.")
        server.server_close()


if __name__ == '__main__':
    main()
