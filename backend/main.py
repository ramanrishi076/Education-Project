from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import List
import shutil
import os
import fitz
import re
import httpx                  # pip install httpx

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

UPLOAD_FOLDER = "uploads"
TEXT_FOLDER   = "text_files"
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
os.makedirs(TEXT_FOLDER,   exist_ok=True)

# ── Put your Anthropic API key here ──────────────────────────────
client = Anthropic(api_key=os.getenv("ANTHROPIC_API_KEY"))
# ─────────────────────────────────────────────────────────────────


# ==============================
# Home
# ==============================
@app.get("/")
def home():
    return {"message": "Study Planner Backend Running 🚀"}


# ==============================
# Extract text from PDF
# ==============================
def extract_text_from_pdf(pdf_path):
    text = ""
    doc  = fitz.open(pdf_path)
    for page in doc:
        text += page.get_text()
    doc.close()
    return text


# ==============================
# Intelligent syllabus → exactly 36 study units
# ==============================
TARGET_PARTS = 36

def clean_topic_split(text):
    lines   = text.split("\n")
    chapters = []
    current  = None

    for raw in lines:
        line = raw.strip()
        if len(line) < 3:
            continue

        is_heading = (
            line.isupper()
            or bool(re.match(r'^(chapter|unit|section|module|part)\b', line, re.I))
            or bool(re.match(r'^(\d+[\.\)]\s+)[A-Z]', line))
        )

        if is_heading:
            current = {"heading": line, "items": []}
            chapters.append(current)
        else:
            if current is None:
                current = {"heading": "General", "items": []}
                chapters.append(current)
            current["items"].append(line)

    if not chapters:
        items    = [l.strip() for l in lines if len(l.strip()) > 3]
        chapters = [{"heading": "Syllabus", "items": items}]

    raw_units = []
    for ch in chapters:
        heading = ch["heading"]
        items   = ch["items"]
        if not items:
            raw_units.append(heading)
        else:
            for item in items:
                raw_units.append(f"{heading} - {item}")

    total       = len(raw_units)
    study_units = []

    if total == 0:
        study_units = [f"Study Session {i + 1}" for i in range(TARGET_PARTS)]

    elif total > TARGET_PARTS:
        bucket_size = total / TARGET_PARTS
        for i in range(TARGET_PARTS):
            start = int(round(i * bucket_size))
            end   = int(round((i + 1) * bucket_size))
            batch = raw_units[start:end]
            if not batch:
                batch = [raw_units[min(start, total - 1)]]
            if len(batch) == 1:
                study_units.append(batch[0])
            else:
                extra  = len(batch) - 1
                plural = "s" if extra > 1 else ""
                study_units.append(f"{batch[0]}  (+{extra} more subtopic{plural})")

    else:
        study_units = list(raw_units)
        gap = TARGET_PARTS - total
        if gap > 0 and total > 0:
            step      = total / (gap + 1)
            positions = sorted(
                [int(round((i + 1) * step)) for i in range(gap)],
                reverse=True
            )
            rev_label = gap
            for pos in positions:
                study_units.insert(
                    min(pos, len(study_units)),
                    f"Revision & Practice - Session {rev_label}"
                )
                rev_label -= 1

    study_units = study_units[:TARGET_PARTS]
    extra = 1
    while len(study_units) < TARGET_PARTS:
        study_units.append(f"Revision & Practice - Extra {extra}")
        extra += 1

    return {"Syllabus": study_units}


# ==============================
# Upload + Process
# ==============================
@app.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    file_path = os.path.join(UPLOAD_FOLDER, file.filename)

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    extracted_text = extract_text_from_pdf(file_path)

    txt_filename = file.filename.replace(".pdf", ".txt")
    txt_path     = os.path.join(TEXT_FOLDER, txt_filename)
    with open(txt_path, "w", encoding="utf-8") as f:
        f.write(extracted_text)

    topics = clean_topic_split(extracted_text)

    return {
        "filename":         file.filename,
        "saved_text_file":  txt_filename,
        "structured_topics": topics
    }


# ==============================
# Chat proxy  →  /chat
# Receives messages from the frontend and forwards them to
# the Anthropic API on the server side, avoiding browser CORS.
# ==============================
class ChatMessage(BaseModel):
    role:    str   # "user" | "assistant"
    content: str

class ChatRequest(BaseModel):
    system:   str
    messages: List[ChatMessage]

@app.post("/chat")
async def chat(req: ChatRequest):
    if not ANTHROPIC_API_KEY or "REPLACE_WITH_YOUR_KEY" in ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=500,
            detail="Anthropic API key not configured. Open main.py and set ANTHROPIC_API_KEY."
        )

    payload = {
        "model":      "claude-opus-4-5",
        "max_tokens": 1000,
        "system":     req.system,
        "messages":   [{"role": m.role, "content": m.content} for m in req.messages],
    }

    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key":         ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type":      "application/json",
            },
            json=payload,
        )

    if response.status_code != 200:
        raise HTTPException(
            status_code=response.status_code,
            detail=f"Anthropic API error: {response.text}"
        )

    data  = response.json()
    reply = "".join(block.get("text", "") for block in data.get("content", []))
    return {"reply": reply}
