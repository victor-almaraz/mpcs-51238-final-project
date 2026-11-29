"""--page-port serves the playing piece's page on the port it names, or on a
free one for 0, which the server prints (harness.md step 1).

usage: python3 page_port_test.py SERVER CLIENT PROJECT_DIR ENTRY_FILE

Plays the project's piece on a server without audio, once with
--page-port 0 and once with the port the first run took, and fetches the
page from each. Exits 0 when both serve the page, 1 otherwise.
"""
import re
import socket
import subprocess
import sys
import time
import urllib.request

server, client, project, entry = sys.argv[1:5]


def free_udp_port():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


ir = subprocess.run([client, "--compile", entry, "--root", project], check=True, capture_output=True).stdout


def serve(page_port):
    """Starts the server; returns it and the page port it printed."""
    p = subprocess.Popen([server, "--no-audio", "--port", str(free_udp_port()), "--root", project,
                          "--page-port", str(page_port), "--play", "-"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    p.stdin.write(ir.decode())
    p.stdin.close()
    deadline = time.time() + 10
    while time.time() < deadline:
        line = p.stdout.readline()
        if not line:
            break
        m = re.search(r"pages on port (\d+)", line)
        if m:
            return p, int(m.group(1))
    p.kill()
    raise SystemExit("the server printed no page port")


def page(port):
    """The page at / once the piece plays (the listener opens with the plan)."""
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=2) as r:
                return r.read().decode()
        except OSError:
            time.sleep(0.1)
    return ""


failures = []
first, port = serve(0)
try:
    if port == 0:
        failures.append("--page-port 0 printed port 0")
    if "<es-" not in page(port):
        failures.append(f"no page on the free port {port}")
finally:
    first.terminate()
    first.wait(timeout=10)

second, again = serve(port)
try:
    if again != port:
        failures.append(f"--page-port {port} printed {again}")
    if "<es-" not in page(port):
        failures.append(f"no page on the named port {port}")
finally:
    second.terminate()
    second.wait(timeout=10)

for f in failures:
    print("FAILED:", f)
sys.exit(1 if failures else 0)
