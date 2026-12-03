FROM python:3.13-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1
# 홍보 영상 합치기(ffmpeg)와 자막 글꼴 (한국어: Noto Sans CJK, 영어: Inter)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-noto-cjk fonts-inter \
  && rm -rf /var/lib/apt/lists/*
COPY pyproject.toml ./
COPY noriva_worker ./noriva_worker
RUN pip install --no-cache-dir .
USER nobody
ENV HOME=/tmp
CMD ["noriva-worker"]
