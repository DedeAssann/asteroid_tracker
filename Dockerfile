FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node

FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node --version && npm --version

ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    MPLBACKEND=Agg
COPY docker/requirements.lock /tmp/requirements.lock
RUN python -m pip install --no-cache-dir --only-binary=:all: -r /tmp/requirements.lock \
    && python -m pip check \
    && python -m playwright install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* /tmp/requirements.lock

ARG ORBIT_UID=1000
ARG ORBIT_GID=1000
RUN groupadd --gid "$ORBIT_GID" orbit \
    && useradd --uid "$ORBIT_UID" --gid "$ORBIT_GID" --create-home --shell /bin/bash orbit
ENV HOME=/home/orbit
WORKDIR /workspace
# Expose the mounted src layout even when a test replaces PYTHONPATH.
RUN printf '%s\n' /workspace/src > "$(python -c 'import sysconfig; print(sysconfig.get_path("purelib"))')/asteroid-tracker.pth"
COPY --chown=orbit:orbit . .
USER orbit
RUN npm --prefix web ci --no-audit --no-fund
EXPOSE 5173
CMD ["bash"]
