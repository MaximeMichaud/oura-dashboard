FROM python:3.15-alpine

# hadolint ignore=DL3017
RUN apk upgrade --no-cache && apk add --no-cache libpq

WORKDIR /app
COPY requirements.txt .
RUN apk add --no-cache --virtual .build-deps gcc musl-dev postgresql-dev \
    && pip install --no-cache-dir -r requirements.txt \
    && apk del .build-deps \
    && rm -rf /usr/local/lib/python3*/site-packages/pip \
              /usr/local/lib/python3*/site-packages/pip-*.dist-info \
              /usr/local/bin/pip /usr/local/bin/pip3 /usr/local/bin/pip3.*

COPY LICENSE .
COPY oura_ingest/ oura_ingest/

# The build context can come from a private checkout. Keep the published
# code readable by the runtime user and writable only by root.
RUN addgroup -g 10001 -S appgroup && adduser -u 10001 -S appuser -G appgroup \
    && chmod -R u=rwX,go=rX /app
USER 10001:10001

CMD ["python", "-m", "oura_ingest.cli"]
