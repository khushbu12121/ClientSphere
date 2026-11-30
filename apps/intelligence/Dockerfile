FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN useradd --create-home --uid 10001 appuser
COPY requirements.txt .
# Retries + longer timeout: Docker Desktop builds on Windows/VPN networks often drop PyPI connections.
RUN pip install --no-cache-dir --retries 10 --timeout 60 -r requirements.txt
COPY app ./app
USER appuser
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/health').status==200 else 1)"
# uvicorn handles SIGTERM gracefully (finishes in-flight requests)
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--http", "h11", "--loop", "asyncio", "--timeout-graceful-shutdown", "10"]