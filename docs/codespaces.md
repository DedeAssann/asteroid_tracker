# GitHub Codespaces — no local Docker required

This repository supports GitHub Codespaces through `.devcontainer/devcontainer.json`, reusing the `workspace` service from the existing Docker Compose setup. The development environment runs on GitHub's remote infrastructure. **The machine you open the browser on does not need Docker, Python, Node.js or administrator privileges.**

## Open in a browser

1. Visit https://github.com/DedeAssann/asteroid_tracker .
2. Open **Code → Codespaces → Create codespace on ...**, choosing branch `feat/reproducible-container` while this configuration is awaiting merge. After PR #12 is merged, use `main`.
3. Let GitHub build the development container. The initial build downloads base images and installs packages; subsequent starts normally reuse the codespace environment.
4. In the integrated terminal, from `/workspace`, run:
   ```bash
   python --version
   node --version
   npm --version
   python manage.py test --current -q
   npm --prefix web test
   npm --prefix web run build
   ```
5. Launch Orbit Explorer:
   ```bash
   npm --prefix web run dev -- --host 0.0.0.0
   ```
   In the editor's **Ports** tab, open the forwarded port **5173**. GitHub provides a remote URL for the preview; your local browser's `localhost:5173` is *not* the remote container. Keep the port private unless you intentionally share access.

The development image already contains Python 3.13, Node.js 24, npm, Chromium and Python testing dependencies. There is no need to run `docker compose build` inside the codespace. The first container setup verifies the installed runtimes and runs the frontend unit tests.

## Scientific datasets and state

The bundled `web/public/demo.json` is **synthetic**. A new Codespace does **not** contain the original verified JPL Horizons caches, CAD/SBDB acquisition receipts or previous local exports: those are ignored by Git. To inspect genuine asteroid and lunar trajectories, restore the matching verified data, export files and checksum sidecars from your own archive, or rerun the documented acquisition and export workflow. The app must never silently relabel demo data as JPL data.

`data/`, `outputs/`, and `web/public/` are in the remote workspace. Persist important scientific artifacts outside the codespace before deleting it. Commit source changes to a branch and push to GitHub. Do not commit raw acquisition caches or secrets.

## Limitations and alternatives

- Codespaces still uses containers, **remotely**, on GitHub; it does not make Docker installable on restricted ENSMA computers.
- Creation depends on your GitHub account having Codespaces access and available compute/storage quota. Running or retaining a codespace consumes usage; check your GitHub Codespaces billing/settings.
- If an ENSMA network blocks Codespaces, browser access, or the forwarded preview, use an approved network or remote environment; do not bypass school policies.
- The existing Docker workflow remains available on your personal computer or a lab workstation with an authorized working engine. On locked-down machines, use the browser-based Codespace or GitHub Actions for test execution.
- Updating the Dockerfile or dependency lockfiles may require **Rebuild Container** from the Codespaces command palette. `web/node_modules` is container-managed; avoid copying Windows-built native modules into it.
