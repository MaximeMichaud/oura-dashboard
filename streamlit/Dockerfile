FROM python:3.15-alpine

# hadolint ignore=DL3017
RUN apk upgrade --no-cache && apk add --no-cache libpq libjpeg-turbo zlib libwebp libwebpdemux libwebpmux freetype

WORKDIR /app
COPY requirements.txt .
RUN apk add --no-cache --virtual .build-deps gcc g++ musl-dev postgresql-dev \
        libjpeg-turbo-dev zlib-dev libwebp-dev freetype-dev \
    && pip install --no-cache-dir -r requirements.txt \
    && pip check \
    && apk del .build-deps \
    && python -c "from PIL import features; assert all(features.check(f) for f in ('jpg', 'zlib', 'webp', 'freetype2'))" \
    && rm -rf /usr/local/lib/python3*/site-packages/pip \
              /usr/local/lib/python3*/site-packages/pip-*.dist-info \
              /usr/local/bin/pip /usr/local/bin/pip3 /usr/local/bin/pip3.*

COPY . .

# The build context can come from a private checkout. Keep the published
# code readable by the runtime user and writable only by root.
RUN addgroup -g 10001 -S appgroup && adduser -u 10001 -S appuser -G appgroup \
    && chmod -R u=rwX,go=rX /app
USER 10001:10001

EXPOSE 8501
HEALTHCHECK CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:8501/_stcore/health')"]
CMD ["streamlit", "run", "app.py", "--server.port=8501", "--server.address=0.0.0.0"]
