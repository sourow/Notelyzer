import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
import httpx
import config


@contextmanager
def running(port, directory):
    env = {**os.environ, "NOTELYZER_DATA": str(directory), "GEMINI_API_KEY": ""}
    proc = subprocess.Popen([sys.executable, str(config.BASE/"tests"/"run_service.py"), str(port)],
                            env=env, stdin=subprocess.PIPE,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False) as check:
            for _ in range(100):
                if proc.poll() is not None:
                    raise RuntimeError("Test service exited during startup")
                try:
                    if check.get("/api/health").is_success:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(.05)
            else:
                raise RuntimeError("Test service did not start")
        yield
    finally:
        proc.stdin.close()
        proc.wait(timeout=10)


def test_real_server_restart(tmp_path):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port = sock.getsockname()[1]
    with httpx.Client(base_url=f"http://127.0.0.1:{port}",trust_env=False) as client:
        with running(port,tmp_path):
            client.post("/api/session").raise_for_status()
            cookie = dict(client.cookies)
            for provider in ("storage","google"):
                client.post("/api/session/consent",json={"provider":provider,"accepted":True}).raise_for_status()
            client.get("/api/documents/sample-algebra/file").raise_for_status()
            pdf = (config.SAMPLE/"algebra.pdf").read_bytes()
            result = client.post("/api/documents/upload",files={"file":("class.pdf",pdf)})
            result.raise_for_status()
            doc = result.json()["document_id"]
        with running(port,tmp_path):
            assert client.post("/api/session").json()=={"storage":True,"google":True}
            assert dict(client.cookies)==cookie
            assert client.get(f"/api/documents/{doc}/file").content==pdf

