FROM python:3.11-slim

WORKDIR /app
COPY . /app

ENV TIKK_HOST=0.0.0.0
ENV TIKK_PORT=8080
ENV TIKK_DB_PATH=/app/data/tikk.db

RUN mkdir -p /app/data/uploads
EXPOSE 8080

CMD ["python3", "-m", "backend.server"]
