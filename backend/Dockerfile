FROM python:3.12-slim
WORKDIR /app
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
RUN useradd --create-home cadran && mkdir -p var/uploads && chown -R cadran:cadran var
EXPOSE 8000
# A mounted disk can belong to root, so ownership is set at start and the server then runs as cadran.
ENTRYPOINT ["sh", "-c", "chown cadran:cadran var/uploads && exec setpriv --reuid=cadran --regid=cadran --init-groups \"$@\"", "start"]
# Keep-alive must outlast the web proxy's idle connections, or reused ones fail.
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-keep-alive 75 --no-access-log"]
