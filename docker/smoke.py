"""Build and preview an isolated demo for the existing Chromium smoke test."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import urlopen


def smoke():
    web = Path(__file__).resolve().parents[1] / "web"
    with tempfile.TemporaryDirectory(prefix="orbit-demo-") as directory:
        demo = Path(directory)
        for name in ("package.json", "package-lock.json", "tsconfig.json", "vite.config.mjs", "index.html"):
            shutil.copy2(web / name, demo)
        shutil.copytree(web / "src", demo / "src")
        (demo / "public").mkdir()
        shutil.copy2(web / "public" / "demo.json", demo / "public")
        (demo / "node_modules").symlink_to(web / "node_modules", target_is_directory=True)
        subprocess.run(["npm", "run", "build"], cwd=demo, check=True)
        url = "http://127.0.0.1:4173/asteroid_tracker/"
        vite = demo / "node_modules" / "vite" / "bin" / "vite.js"
        command = ["node", str(vite), "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"]
        with subprocess.Popen(command, cwd=demo) as preview:
            try:
                for _ in range(50):
                    if preview.poll() is not None:
                        raise RuntimeError(f"Vite preview exited with code {preview.returncode}")
                    try:
                        with urlopen(url, timeout=1) as response:
                            if response.status == 200:
                                break
                    except URLError:
                        time.sleep(0.2)
                else:
                    raise RuntimeError("Vite preview did not start")
                env = {**os.environ, "EXPLORER_URL": url}
                subprocess.run([sys.executable, str(web / "test" / "smoke.py")],
                               cwd=web, env=env, check=True)
            finally:
                preview.terminate()
                try:
                    preview.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    preview.kill()


if __name__ == "__main__":
    smoke()
