# The RCA runner image: Python, the runner, your RCA kit and the OpenCode CLI.
#
# Built by runners/rca/build.sh, which copies your private kit into the build
# context (it is not in this public repository) and pins the OpenCode version.
# Every download happens here at build time; the running container needs no
# internet, only qym, the model gateway, Langfuse and (optionally) Dataiku.

ARG PYTHON_IMAGE=python:3.12-slim
ARG NODE_IMAGE=node:22-slim

FROM ${NODE_IMAGE} AS opencode
ARG OPENCODE_VERSION=latest
# OpenCode is one binary; its OpenAI-compatible provider is built in, so
# nothing is fetched at run time (the runner turns OpenCode's start-up
# downloads off, see OPENCODE_OFFLINE in tasks.py).
RUN npm install -g "opencode-ai@${OPENCODE_VERSION}" \
    && cp /usr/local/lib/node_modules/opencode-ai/bin/opencode.exe /opencode \
    && /opencode --version

FROM ${PYTHON_IMAGE}
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    RCA_KIT_DIR=/opt/rca-kit RCA_WORK_DIR=/work \
    XDG_CACHE_HOME=/home/rca/.cache HOME=/home/rca
COPY --from=opencode /opencode /usr/local/bin/opencode
RUN useradd --uid 10001 --create-home --home-dir /home/rca rca \
    && mkdir -p /work && chown -R rca:rca /work /home/rca
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt && rm /tmp/requirements.txt
COPY qym_rca_runner /opt/runner/qym_rca_runner
COPY kit /opt/rca-kit
RUN chmod -R a+rX /opt/runner /opt/rca-kit
USER 10001
WORKDIR /opt/runner
ENTRYPOINT ["python", "-m", "qym_rca_runner"]
