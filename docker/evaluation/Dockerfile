# syntax=docker/dockerfile:1.7
# Use an internal Python 3.12 slim base with the internal CA already trusted.
ARG BASE_IMAGE
FROM ${BASE_IMAGE} AS packages
COPY requirements.txt /build/requirements.txt
RUN --mount=type=secret,id=nexus,required=true \
    set -eu; index="$(cat /run/secrets/nexus)"; \
    case "$index" in https://*) ;; *) exit 1;; esac; \
    env -i PATH="$PATH" HOME=/tmp PIP_CONFIG_FILE=/dev/null \
        python -m pip --disable-pip-version-check --no-cache-dir download \
        --index-url "$index" --only-binary=:all: --no-deps \
        -r /build/requirements.txt -d /wheels; \
    cd /wheels; sha256sum *.whl > /build/wheels.sha256; \
    python -m venv /opt/runtime; \
    /opt/runtime/bin/python -m pip install --no-index --no-cache-dir --no-deps *.whl; \
    /opt/runtime/bin/python -m pip check
FROM ${BASE_IMAGE}
COPY --from=packages /opt/runtime /opt/runtime
COPY --from=packages /build/wheels.sha256 /opt/wheels.sha256
COPY runner.py /opt/runner.py
WORKDIR /tmp
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 10001:10001
ENTRYPOINT ["/opt/runtime/bin/python", "-I", "-B", "/opt/runner.py"]
