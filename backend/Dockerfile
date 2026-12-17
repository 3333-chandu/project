# ReadLess AI API
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# eSpeak NG: the free, offline speech engine pyttsx3 uses on Linux (video narration).
# DejaVu fonts: used to draw video slides. FFmpeg comes from the imageio-ffmpeg wheel.
RUN apt-get update \
    && apt-get install -y --no-install-recommends espeak-ng fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

# Natural offline voices (about 215 MB). Copied first so code changes don't repeat the download.
# Build with --build-arg NATURAL_VOICES=false to leave them out.
ARG NATURAL_VOICES=true
ENV READLESS_MODELS_DIR=/opt/readless-models
COPY app/__init__.py app/config.py ./app/
COPY app/voice ./app/voice
RUN if [ "$NATURAL_VOICES" = "true" ]; then python -m app.voice.download; fi

COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app

# Run as an unprivileged user; documents, videos and the SQLite file live in /data.
RUN useradd --create-home --uid 10001 readless \
    && mkdir -p /data && chown readless:readless /data
USER readless
ENV READLESS_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"

# One worker process: video jobs run on an in-process background thread.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", \
     "--proxy-headers", "--forwarded-allow-ips", "*"]
