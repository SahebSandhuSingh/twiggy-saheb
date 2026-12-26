"""Run Next and its loopback API together, forwarding shutdown to both."""

import os
import signal
import socket
import subprocess
import sys
import time

from dotenv import load_dotenv


def main():
    load_dotenv()
    port = int(os.getenv("TWIGGY_API_PORT", "8000"))
    api = [
        sys.executable,
        "-m",
        "uvicorn",
        "backend.app:app",
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "--no-proxy-headers",
    ]
    if sys.argv[1] == "dev":
        api += ["--reload", "--reload-dir", "backend"]
    processes = []
    try:
        processes.append(subprocess.Popen(api))
        for _ in range(200):
            if processes[0].poll() is not None:
                return 1
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("API did not become ready")
        processes.append(subprocess.Popen(["node_modules/.bin/next", *sys.argv[1:]]))
        while True:
            for process in processes:
                if process.poll() is not None:
                    return process.returncode
            time.sleep(0.25)
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
        for process in processes:
            try:
                process.wait(7)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def shutdown(*_):
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, shutdown)
    sys.exit(main())
