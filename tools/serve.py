# Serveur de développement sans cache : chaque rechargement prend les derniers fichiers.
# Usage : python3 tools/serve.py [port]
import http.server, sys, os
os.chdir(os.path.join(os.path.dirname(__file__), '..'))
class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()
http.server.ThreadingHTTPServer(('', int(sys.argv[1]) if len(sys.argv) > 1 else 5184), NoCache).serve_forever()
