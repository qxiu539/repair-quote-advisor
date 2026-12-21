"""Start this project on Windows with an optional browser tab."""
import json
import os
import sys
import webbrowser
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

import uvicorn

ROOT = Path(__file__).resolve().parent
STOP = ROOT / ".venv" / "stop.request"
URL = "http://127.0.0.1:8000"
OPEN_BROWSER = "--no-browser" not in sys.argv


def already_running():
    try:
        with build_opener(ProxyHandler({})).open(URL + "/api/health", timeout=0.5) as response:
            data = json.load(response)
            return isinstance(data, dict) and data.get("status") == "ok" and "demo_mode_default" in data
    except (OSError, ValueError):
        return False


class LocalServer(uvicorn.Server):
    async def on_tick(self, counter):
        if counter == 0 and OPEN_BROWSER:
            webbrowser.open(URL)
        return STOP.exists() or await super().on_tick(counter)


if __name__ == "__main__":
    os.chdir(ROOT)
    if "--stop" in sys.argv:
        STOP.touch()
    elif already_running():
        if OPEN_BROWSER:
            webbrowser.open(URL)
    else:
        STOP.unlink(missing_ok=True)
        config = uvicorn.Config("backend.main:app", host="127.0.0.1", port=8000,
                                access_log=False, use_colors=False)
        LocalServer(config).run()
