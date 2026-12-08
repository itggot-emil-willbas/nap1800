#!/usr/bin/env python3
"""Utvecklingsserver för Napoleonic Hex General.

Serverar spelet på http://localhost:8765 och låter spelets regelvy (📜 Regelverket)
spara js/rules.js och pusha ändringen till GitHub.

    python3 dev_server.py          # port 8765
    python3 dev_server.py 9000     # annan port

Servern lyssnar bara på den här datorn (127.0.0.1). Den skriver aldrig någon annan fil än
js/rules.js och committar bara den filen, så annat du håller på med lämnas orört.
"""
import http.server
import json
import os
import re
import subprocess
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
ROOT = os.path.dirname(os.path.abspath(__file__))
RULES_FILE = 'js/rules.js'
HEADER = """// Regelverket för Napoleonic Hex General. Alla siffror som styr striden finns här.
// Ändra helst i spelets regelvy (📜 Regelverket). Körs spelet med `python3 dev_server.py`
// kan regelvyn spara filen och pusha den till GitHub direkt.
"""
ALLOWED_HOSTS = {f'localhost:{PORT}', f'127.0.0.1:{PORT}'}


def git(*args, timeout=60):
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0')  # fråga aldrig efter lösenord, misslyckas i stället
    p = subprocess.run(['git', *args], cwd=ROOT, capture_output=True, text=True, timeout=timeout, env=env)
    return p.returncode, (p.stdout + p.stderr).strip()


def same_shape(new, old):
    """Den nya regelfilen måste ha exakt samma nycklar och typer som den gamla."""
    if isinstance(old, dict):
        return isinstance(new, dict) and new.keys() == old.keys() and all(same_shape(new[k], old[k]) for k in old)
    if isinstance(old, list):
        return isinstance(new, list) and 0 < len(new) <= 12 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in new)
    if isinstance(old, bool):
        return isinstance(new, bool)
    if isinstance(old, (int, float)):
        return isinstance(new, (int, float)) and not isinstance(new, bool) and -1000 <= new <= 1000
    return False


def read_rules():
    with open(os.path.join(ROOT, RULES_FILE), encoding='utf-8') as f:
        text = f.read()
    return json.loads(text[text.index('{'):text.rindex('}') + 1])


def format_rules(rules):
    text = json.dumps(rules, indent=2, ensure_ascii=False)
    # Korta listor och de innersta objekten på en rad, som i den handskrivna filen
    text = re.sub(r'\[\s+([^\[\]{}]*?)\s+\]', lambda m: '[' + re.sub(r'\s*\n\s*', ' ', m.group(1)) + ']', text)
    text = re.sub(r'\{\s+("[^{}]*?)\s+\}', lambda m: '{ ' + re.sub(r'\s*\n\s*', ' ', m.group(1)) + ' }', text)
    return HEADER + 'const RULES = ' + text + ';\n'


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')  # alltid senaste koden under utveckling
        super().end_headers()

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def trusted(self):
        # Bara spelets egen sida får spara: rätt Host (skydd mot DNS-rebinding), rätt Origin och JSON
        host = self.headers.get('Host', '')
        origin = self.headers.get('Origin', '')
        return (host in ALLOWED_HOSTS and origin == f'http://{host}'
                and self.headers.get('Content-Type', '').startswith('application/json'))

    def do_GET(self):
        if self.path == '/api/ping':
            if self.headers.get('Host', '') not in ALLOWED_HOSTS:
                return self.send_json(403, {'ok': False})
            _, branch = git('rev-parse', '--abbrev-ref', 'HEAD')
            return self.send_json(200, {'ok': True, 'branch': branch})
        super().do_GET()

    def do_POST(self):
        if self.path != '/api/rules':
            return self.send_json(404, {'ok': False, 'error': 'Okänd adress.'})
        if not self.trusted():
            return self.send_json(403, {'ok': False, 'error': 'Bara spelets egen sida får spara regler.'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length > 100_000:
                raise ValueError('för stor')
            data = json.loads(self.rfile.read(length).decode('utf-8'))
            rules = data['rules']
            # Första raden är rubrik, resten en rad per ändrad regel
            lines = [' '.join(line.split())[:200] for line in str(data.get('message') or 'Justera regler').splitlines()]
            message = '\n'.join(line for line in lines[:40] if line) or 'Justera regler'
        except (ValueError, KeyError, TypeError):
            return self.send_json(400, {'ok': False, 'error': 'Felaktig förfrågan.'})
        if not same_shape(rules, read_rules()):
            return self.send_json(400, {'ok': False, 'error': 'Regelfilen har fel form – sparas inte.'})

        with open(os.path.join(ROOT, RULES_FILE), 'w', encoding='utf-8') as f:
            f.write(format_rules(rules))
        code, out = git('add', RULES_FILE)
        if code:
            return self.send_json(500, {'ok': False, 'saved': True, 'error': 'git add misslyckades: ' + out})
        if git('diff', '--cached', '--quiet', '--', RULES_FILE)[0] == 0:
            return self.send_json(200, {'ok': True, 'saved': True, 'pushed': False, 'note': 'Inga ändringar mot senaste commit.'})
        code, out = git('commit', '-m', message, '--', RULES_FILE)
        if code:
            return self.send_json(500, {'ok': False, 'saved': True, 'error': 'git commit misslyckades: ' + out})
        _, sha = git('rev-parse', '--short', 'HEAD')
        code, out = git('push', timeout=90)
        if code:
            return self.send_json(200, {'ok': False, 'saved': True, 'committed': sha,
                                        'error': 'Sparat och committat lokalt, men push misslyckades: ' + out[-400:]})
        return self.send_json(200, {'ok': True, 'saved': True, 'committed': sha, 'pushed': True})


if __name__ == '__main__':
    server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    print(f'Napoleonic Hex General körs på http://localhost:{PORT}  (Ctrl+C avslutar)')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
