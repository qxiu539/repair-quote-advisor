#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ -x ".venv/bin/python" ]; then
  PYTHON=".venv/bin/python"
else
  PYTHON="python3"
fi

echo "启动「维修报价核查与物品残值决策」本地服务..."
echo "访问地址: http://127.0.0.1:8000"
exec "$PYTHON" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
