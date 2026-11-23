FROM python:3.12-slim
WORKDIR /app
COPY mock_api/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY data /data
COPY mock_api /app
ENV DATA_DIR=/data API_KEY=g4-team-key
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
