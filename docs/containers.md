# Asteroid Tracker with Docker

Use the same Linux userspace for Python 3.13, Node.js 24, npm and headless
Chromium. Python packages use the container lock, npm uses package-lock.json,
and Playwright selects the pinned Chromium build. The base images are pinned
by digest. Debian system libraries resolve from the base image's package
repositories at build time.

## Start on a new machine

Use Git, a running Docker engine in Linux-container mode, and Docker Compose
v2. From the repository root run

```sh
docker compose build
docker compose run --rm workspace
```

The second command opens a Bash shell in /workspace as a non-root user.
Python commands use the image interpreter when given --current. There is
no project dependency installation at startup.

```sh
python manage.py test --current -q
python manage.py run --current
python manage.py analyze --current
cd web
npm test
npm run build
```

Run prerequisites for each scientific command as usual. For instance,
download uses the host's forwarded network access and analyze consumes a
local acquisition. Existing offline options remain available.

## Run tests and the app directly

Run these commands from the repository root.

```sh
docker compose run --rm workspace python manage.py test --current -q
docker compose run --rm workspace npm --prefix web test
docker compose run --rm workspace npm --prefix web run build
docker compose run --rm workspace python docker/smoke.py
docker compose run --rm --service-ports workspace npm --prefix web run dev -- --host 0.0.0.0
```

Open <http://localhost:5173/asteroid_tracker/>. Compose publishes the port
on the host loopback interface. Set ORBIT_WEB_PORT to another available host
port if needed. Stop development with Ctrl+C. The smoke command builds and
runs an isolated copy of the bundled demo with the pinned headless Chromium.
An existing local Horizons export or catalogue will still be available in
the normal dev server. The demo smoke does not contact JPL.

## Mounts, persistence and updates

Compose mounts the current checkout at /workspace. Edits to checked-in code
and writes to data/, outputs/, and web/public/ remain in the checkout when
the container exits. For example, export-orbit and catalogue-orbits write
the usual web files. Generated scientific artifacts are excluded from the
image build context.

A fresh anonymous volume at /workspace/web/node_modules starts with the
image's npm dependencies. It masks any host installation, including one
built for Windows. Use the documented --rm commands for a fresh volume.
Rebuild when the lockfiles or base images change. To mount a different
checkout, run the commands from that checkout's root. An image built from
the same checkout also works without a bind mount for fixture-only checks
through its default /workspace working directory.

The defaults are UID and GID 1000. On Linux, if your checkout has a different
owner, rebuild with the current IDs and then run as usual.

```sh
ORBIT_UID="$(id -u)" ORBIT_GID="$(id -g)" docker compose build
```

On Windows use Docker Desktop in Linux-container mode or a Docker engine
accessible from WSL. In WSL, keeping the checkout in the Linux filesystem
usually improves file watching. If source edits on a Windows-mounted path
are missed, set CHOKIDAR_USEPOLLING=true for the dev run with
`docker compose run --rm --service-ports -e CHOKIDAR_USEPOLLING=true workspace npm --prefix web run dev -- --host 0.0.0.0`.
Use the correct mapped drive if Docker Desktop prompts for access. Docker
uses Linux dependencies for both amd64 and arm64 hosts. Image builds and
first-time dependency pulls require network access.

If Docker is unavailable on an ENSMA machine, use a remote machine where an
engine is already available, or rely on GitHub Actions for the container
test run and Colab for the Python workflow. You can also use the existing
local instructions when Python and Node are already available to your
user account. Docker Desktop, WSL integration or an engine setup may
require administrator approval on managed workstations.

## Maintainer checks

The container workflow builds the image on an Ubuntu runner and exercises
the mounted checkout, Python tests, Node tests, the production build,
headless Chromium, and host HTTP access through the mapped port. It can also
be run manually on the selected branch. To refresh the Python lock when
updating dependencies, use the uv command in docker/requirements.lock
with Python 3.13 targeted, then rebuild and retest.
