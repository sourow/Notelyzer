"""Test-only subprocess entry point. Closing the parent pipe stops this server."""
import sys
import threading
from pathlib import Path
import uvicorn

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    server = uvicorn.Server(uvicorn.Config("app:app", host="127.0.0.1", port=int(sys.argv[1]), access_log=False))
    def stop_on_eof():
        sys.stdin.buffer.read()
        server.should_exit = True
    threading.Thread(target=stop_on_eof, daemon=True).start()
    server.run()

