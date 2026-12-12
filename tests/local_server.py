#!/usr/bin/env python3
"""로컬 검증용 정적 서버 + /api/edu-tts 스텁.
   실제 TTS 대신 문장 길이에 비례하는 무음 WAV를 돌려준다(순차 등장 타이밍 확인용).
   사용: python3 tests/local_server.py [port]"""
import io
import json
import os
import sys
import wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8765


def wav_seconds(text):
    # 한국어 낭독 대략 5.2자/초
    return max(0.8, min(24.0, len(text) / 9.0))


def make_wav(seconds, rate=16000):
    n = int(rate * seconds)
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b'\x00\x00' * n)
    return buf.getvalue()


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        sys.stderr.write('%s - %s\n' % (self.address_string(), fmt % args))

    def do_GET(self):
        if self.path.startswith('/api/edu-tts'):
            from urllib.parse import urlparse, parse_qs
            q = parse_qs(urlparse(self.path).query)
            text = (q.get('text') or [''])[0]
            data = make_wav(wav_seconds(text))
            self.send_response(200)
            self.send_header('Content-Type', 'audio/wav')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()


if __name__ == '__main__':
    print('serving', ROOT, 'on', PORT)
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
