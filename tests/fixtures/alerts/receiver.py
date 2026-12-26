"""Record webhook requests in memory for scripts/validate-alerts.py. GET returns them as JSON."""

import json
from http.server import BaseHTTPRequestHandler, HTTPServer

requests = []


class Receiver(BaseHTTPRequestHandler):
    def reply(self, body: bytes = b""):
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(json.dumps(requests).encode())

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
        self.reply()

    def log_message(self, format, *args):
        return


if __name__ == "__main__":
    HTTPServer(("", 8080), Receiver).serve_forever()
