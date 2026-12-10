FROM python:3.13
ARG BUILD_STAMP
ENV APP_REGION=eu APP_MODE=prod
EXPOSE 8000
HEALTHCHECK CMD ["curl", "-f", "http://localhost:8000/health"]
WORKDIR /app
COPY backend/api.py /app/
COPY missing.txt /app/
CMD ["uvicorn", "backend.api:app"]
