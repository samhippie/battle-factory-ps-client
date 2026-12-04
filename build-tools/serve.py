"""
Serves the built Battle Factory (play.pokemonshowdown.com/) on http://localhost:8080.

Python's own `http.server` takes MIME types from the Windows registry, which often says `.js` is
`text/plain`; Firefox then refuses to start the web worker. This sets the types the app needs.

Usage: python build-tools/serve.py [port]
"""

import functools
import http.server
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'play.pokemonshowdown.com')
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080

TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.map': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.gif': 'image/gif',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.eot': 'application/vnd.ms-fontobject',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
}


class Handler(http.server.SimpleHTTPRequestHandler):
	extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}


if __name__ == '__main__':
	handler = functools.partial(Handler, directory=ROOT)
	with http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler) as server:
		print(f'Serving the Battle Factory at http://localhost:{PORT}/ (Ctrl+C to stop)', flush=True)
		try:
			server.serve_forever()
		except KeyboardInterrupt:
			pass
