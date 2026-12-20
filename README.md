# 维修报价核查与物品残值决策（v1 Demo）

> **AI + 生活服务** 黑客松首版 Demo：拍一张维修报价单，逐项核对本地参考价格区间，按使用年限估算设备残值，把维修报价与残值放在一起给出 **建议修 / 先砍价再修 / 建议换新** 的可解释结论，并附带向师傅核实的话术与现场验收清单。

## 核心原则

- **判断逻辑可解释、可复现**：参考价匹配、直线折旧、决策规则（`R1`–`R4`）和沟通话术均由本地固定公式与模板生成，不依赖大模型黑盒判断。
- **AI 职责边界清晰**：多模态模型仅用于从报价单图片中提取结构化 JSON（项目与金额），不编造参考价，不直接下结论；异常或字迹模糊时安全降级为手动录入。
- **演示稳定性保障**：内置「演示模式」开关与三张预置样例报价单，断网环境也可 1 秒内跑通全流程。

## 功能概览

1. **上传页**：
   - 一键体验三组预置样例（空调换新、洗衣机维修、字迹模糊切换手动录入）。
   - 支持拖拽/上传报价单图片（含演示模式 / AI 识别模式切换）或直接手动录入。
   - 展示本地 SQLite 历史评估记录，刷新不丢失，点击即可重新打开。
2. **结果页**（按规格自上而下排列）：
   - **报价项核查表**：所有字段可即时编辑；先精确匹配别名再包含匹配；超出区间高值自动标红并计算预估多花金额；未命中显示「待核实」，绝不编造价格区间。
   - **物品卡与残值估算**：直线折旧 `残值 = 购买价 × max(0.1, 1 - 使用年数 ÷ 预期寿命)`，明示估算性质；任一字段修改后结论立即重算。
   - **结论卡**：四条固定规则按优先级判定（`R1`–`R4`），直观展示报价、残值、占比进度条、预估多花与换新年均成本参考。
   - **话术与验收清单**：模板拼装异常项问法（含真实项目名与参考区间）、结论沟通问题及五类家电现场验收清单。

## 目录结构

```text
repair-quote-advisor/
├── backend/
│   ├── main.py            # FastAPI 入口与静态资源托管
│   ├── config.py          # 品类默认寿命、验收清单、演示样例配置
│   ├── reference_data.py  # 5 大品类 31 条本地参考价格数据（含来源备注与更新日期）
│   ├── database.py        # SQLite 五表结构与历史记录持久化
│   ├── engine.py          # 核价匹配、直线折旧、四规则决策与模板话术引擎
│   ├── ocr.py             # 演示模式 & OpenAI/Gemini 多模态 JSON 提取（含异常降级）
│   └── schemas.py         # Pydantic 数据模型
├── frontend/
│   ├── index.html         # 上传页 + 结果页（原生前端，零构建依赖）
│   ├── styles.css
│   └── app.js
├── samples/               # 三张预置演示报价单图片
│   ├── sample_ac_replace.png
│   ├── sample_washer_repair.png
│   └── sample_blurry_quote.png
├── scripts/
│   └── generate_samples.py
├── tests/
│   └── test_advisor.py    # 覆盖全部 6 个模块与边界条件的自动化测试
├── requirements.txt
├── .env.example
└── run.sh
```

## 快速启动

```bash
# 1. 创建虚拟环境并安装依赖（Python 3.10+）
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 2. 启动本地服务
chmod +x run.sh
./run.sh
```

启动后打开浏览器访问：**http://127.0.0.1:8000**

Windows PowerShell 可使用以下命令：

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

如需关闭演示模式、接入真实多模态视觉识别，复制 `.env.example` 为 `.env` 并填写 `OPENAI_API_KEY` 或 `GEMINI_API_KEY` 即可。

图片上传默认限制为 10 MB 和 20,000,000 像素，可通过 `.env` 中的 `MAX_UPLOAD_BYTES` 与 `MAX_IMAGE_PIXELS` 调整。服务端会按实际图片内容识别 PNG、JPEG 和 WebP 格式，不使用客户端提供的 MIME 类型判断格式。

评估请求中的 `total_amount` 表示报价单填写的总额。未填写时，系统使用报价分项合计。填写时，决策使用该总额，并将其与分项合计比较。差异超过 0.01 元会返回警告并要求人工核对。单个分项同时提供单价、数量和金额时，若单价乘数量与金额相差超过 0.01 元，该分项也会标记为需要核对。

评估历史会保存结果快照，后续参考价格变化不会改写已有快照。首次启动时数据库会幂等增加快照字段，旧记录仍可通过兼容路径查看。

## 主要接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/api/quote/parse` | 上传报价单图片，返回结构化项目数组（支持 `demo_mode` 与 `preset_id`） |
| `POST` | `/api/assess` | 提交报价项与物品信息，返回完整评估结果并保存到 SQLite |
| `GET` | `/api/references?category=` | 查询本地参考价格表（含来源备注与更新时间） |
| `GET` | `/api/records` | 查询历史评估记录列表 |
| `GET` | `/api/records/{id}` | 获取单条历史评估记录完整详情 |
| `GET` | `/api/presets` | 获取演示样例元数据与动态购买日期 |

## 运行测试

```bash
.venv/bin/pytest -v
```
